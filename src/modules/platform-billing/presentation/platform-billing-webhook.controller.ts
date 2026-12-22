import type { Request, Response, Server } from 'restify';
import { UnauthorizedError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { isValidWebhookToken } from '../../../shared/crypto/webhook-token';
import { webhookRateLimitMiddleware } from '../../../shared/http/rate-limits';
import type { ISubscriptionEventRepository } from '../domain/repositories/subscription-event.repository.interface';
import type { ISubscriptionObligationRepository } from '../domain/repositories/subscription-obligation.repository.interface';
import type { PlatformBillingCycleService } from '../domain/services/platform-billing-cycle.service';
import type { IObligationPaymentObserver } from '../domain/services/i-obligation-payment-observer.interface';
import type { PlatformAsaasPaymentClient } from '../domain/services/reconciliation.service';
import type { ISubscriptionObligation } from '../domain/entities/subscription-obligation.entity';

// Mesmos eventos reais do Asaas verificados em docs.asaas.com (2026-10-27) — ver tasks.md
// "Achados de leitura de código".
const PAID_EVENTS = new Set(['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED']);
const REFUNDED_EVENTS = new Set(['PAYMENT_REFUNDED']);
const OVERDUE_EVENTS = new Set(['PAYMENT_OVERDUE']);
/** specs/0175 T058 — estorno parcial: a cobrança continua "RECEIVED"; o valor devolvido vem da reconciliação. */
const PARTIALLY_REFUNDED_EVENTS = new Set(['PAYMENT_PARTIALLY_REFUNDED']);

/**
 * specs/0361 REQ-16 — status que o Asaas precisa mostrar em `GET /payments/{id}` para cada aviso que
 * muda a fatura (mesmos valores de `ReconciliationService`, docs.asaas.com). Sem isso, quem tivesse o
 * token do webhook marcava qualquer fatura como paga só com o corpo do aviso.
 */
const EXPECTED_ASAAS_STATUSES: Array<[Set<string>, Set<string>]> = [
  [PAID_EVENTS, new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'])],
  [REFUNDED_EVENTS, new Set(['REFUNDED'])],
  [OVERDUE_EVENTS, new Set(['OVERDUE'])],
];

interface AsaasPaymentWebhookBody {
  id?: string;
  event?: string;
  payment?: { id?: string; externalReference?: string };
}

/**
 * specs/0175-cobranca-assinatura-asaas REQ-19/REQ-20/REQ-21 — webhook da ASSINATURA DA
 * PLATAFORMA (`POST /webhooks/platform-billing`), credencial/endpoint PRÓPRIOS — nunca o mesmo
 * token/rota por-restaurante de `specs/0101`/`specs/0170` (essas são pagamento de PEDIDO, não
 * assinatura). `externalReference` é o id da OBLIGATION (não de pedido, ver `plan.md`).
 *
 * Idempotência por `(obligationId, asaasEventId)` — índice único de `SubscriptionEvent`
 * (REQ-20/AC-15): reenvio do MESMO evento nunca reaplica a baixa. Referência desconhecida ou
 * token inválido nunca libera acesso (REQ-19) — responde 200 pra evento reconhecido mas
 * irrelevante, igual ao padrão já usado em `AsaasWebhookController`.
 */
export class PlatformBillingWebhookController extends BaseRouter {
  constructor(
    private readonly deps: {
      obligationRepository: ISubscriptionObligationRepository;
      subscriptionEventRepository: ISubscriptionEventRepository;
      platformBillingCycleService: PlatformBillingCycleService;
      webhookToken: string;
      // specs/0205-comissao-revendedor plan.md — notificados depois de markPaid/markRefunded;
      // `platform-billing` não conhece quem os implementa (hoje, `resellers`).
      observers: IObligationPaymentObserver[];
      /** specs/0361 REQ-16 — `GET /payments/{id}` no Asaas da plataforma antes de marcar paga/estornada/vencida. */
      asaasClient: PlatformAsaasPaymentClient;
      /** specs/0175 T058 — consulta o Asaas pra saber quanto foi devolvido num estorno parcial. */
      reconciliationService?: { reconcile(now: Date, filter?: { obligationId?: string }): Promise<void> };
    },
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // Achado de auditoria (06/11/2026) — sem Firebase por trás, rate limit por IP antes da
    // validação do token.
    application.post('/webhooks/platform-billing', webhookRateLimitMiddleware, async (req: Request, res: Response) => {
      const token = req.header('asaas-access-token');
      if (!isValidWebhookToken(token, this.deps.webhookToken)) {
        throw new UnauthorizedError('Token de webhook inválido');
      }

      const body = req.body as AsaasPaymentWebhookBody;
      const obligationId = body.payment?.externalReference;
      if (!body.event || !obligationId) {
        res.send(200);
        return;
      }

      const obligation = await this.deps.obligationRepository.findById(obligationId);
      if (!obligation) {
        // Referência desconhecida — nunca libera nada, só ignora (REQ-19).
        res.send(200);
        return;
      }

      const { wasAlreadyRecorded } = await this.deps.subscriptionEventRepository.append({
        obligationId: obligation.id,
        type: 'webhook_received',
        payload: body as unknown as Record<string, unknown>,
        asaasEventId: body.id,
        actor: 'system',
      });
      if (wasAlreadyRecorded) {
        res.json(200, { obligationId: obligation.id, status: obligation.status });
        return;
      }

      // specs/0175 REQ-23 (opção C) — aviso de uma cobrança que não é a atual desta fatura (a
      // estornada que "Cobrar de novo" substituiu, ou outra qualquer): fica registrado acima, mas
      // nunca muda a fatura (ex. um PAYMENT_REFUNDED atrasado da cobrança antiga não pode estornar
      // de novo a fatura reaberta).
      // specs/0361 REQ-16 — sem `payment.id` não há o que conferir no Asaas: nunca muda a fatura.
      const paymentId = body.payment?.id;
      if (!paymentId) {
        console.warn(`[platform-billing] aviso ${body.event} sem payment.id para a obrigação ${obligation.id} ignorado`);
        res.json(200, { obligationId: obligation.id, status: obligation.status, ignored: true });
        return;
      }
      const isCurrentCharge = !(obligation.refundedChargeIds ?? []).includes(paymentId) && (!obligation.asaasChargeId || obligation.asaasChargeId === paymentId);
      if (!isCurrentCharge) {
        console.warn(`[platform-billing] aviso ${body.event} da cobrança ${paymentId} ignorado: não é a cobrança atual da obrigação ${obligation.id}`);
        res.json(200, { obligationId: obligation.id, status: obligation.status, ignored: true });
        return;
      }

      if (!(await this.isConfirmedByAsaas(body.event, paymentId, obligation))) {
        res.json(200, { obligationId: obligation.id, status: obligation.status, ignored: true });
        return;
      }

      const now = new Date();
      if (PAID_EVENTS.has(body.event) && obligation.status !== 'paid') {
        await this.deps.obligationRepository.markPaid(obligation.id, now);
        for (const observer of this.deps.observers) await observer.onObligationPaid(obligation);
      } else if (REFUNDED_EVENTS.has(body.event) && obligation.status !== 'refunded') {
        // Achado de auditoria (06/11/2026) — diferente dos outros dois branches, este não checava
        // o status atual antes de agir: um reenvio do evento (com asaasEventId diferente, passando
        // pela dedup acima) chamava onObligationRefunded de novo numa obrigação já estornada,
        // dependendo inteiramente de cada observer (ex. comissão de revendedor) ser idempotente
        // por conta própria.
        await this.deps.obligationRepository.markRefunded(obligation.id);
        for (const observer of this.deps.observers) await observer.onObligationRefunded(obligation);
      } else if (PARTIALLY_REFUNDED_EVENTS.has(body.event)) {
        await this.deps.reconciliationService?.reconcile(now, { obligationId: obligation.id });
      } else if (OVERDUE_EVENTS.has(body.event) && obligation.status !== 'overdue' && obligation.status !== 'paid' && obligation.status !== 'partially_refunded') {
        // Achado de auditoria (06/11/2026, confirmado 09/11/2026) — o Asaas não garante ordem de
        // entrega de webhook: um PAYMENT_OVERDUE chegando DEPOIS de um PAYMENT_CONFIRMED/RECEIVED
        // já processado não pode rebaixar quem já pagou (bloquearia um cliente recém-pago na hora,
        // via recomputeAndPersist síncrono logo abaixo).
        await this.deps.obligationRepository.markOverdue(obligation.id);
      }

      // REQ-21 — recalcula e libera o acesso NA HORA, sem esperar o próximo ciclo.
      await this.deps.platformBillingCycleService.recomputeAndPersist(obligation.restaurantId, now);

      const refreshed = await this.deps.obligationRepository.findById(obligation.id);
      res.json(200, { obligationId: refreshed!.id, status: refreshed!.status });
    });
  }

  /**
   * specs/0361 REQ-16 — antes de marcar como paga, estornada ou vencida, pergunta ao Asaas: o pagamento
   * existe, está no status do aviso, é desta obrigação (`externalReference`) e cobre o valor dela. Se não
   * bater (ou o Asaas não responder), registra no log e ignora: a reconciliação do ciclo de cobrança
   * consulta o Asaas de novo e aplica o que for verdade. Outros eventos não mudam a fatura aqui.
   */
  private async isConfirmedByAsaas(event: string, paymentId: string, obligation: ISubscriptionObligation): Promise<boolean> {
    const expected = EXPECTED_ASAAS_STATUSES.find(([events]) => events.has(event))?.[1];
    if (!expected) return true;
    let payment: Awaited<ReturnType<PlatformAsaasPaymentClient['getPayment']>>;
    try {
      payment = await this.deps.asaasClient.getPayment(paymentId);
    } catch (error) {
      console.error(`[platform-billing] não foi possível conferir no Asaas o pagamento ${paymentId} (aviso ${event}, obrigação ${obligation.id}); fica para a reconciliação:`, error);
      return false;
    }
    const valueCents = payment.value === undefined ? undefined : Math.round(payment.value * 100);
    const problems = [
      payment.id !== paymentId && `id ${payment.id}`,
      !expected.has(payment.status) && `status ${payment.status}`,
      payment.externalReference !== obligation.id && `externalReference ${payment.externalReference ?? '(vazio)'}`,
      // Multa/juros podem aumentar o valor; menor que a fatura nunca quita.
      (valueCents === undefined || valueCents < obligation.amountCents) && `valor ${valueCents ?? '(vazio)'} < ${obligation.amountCents} centavos`,
    ].filter(Boolean);
    if (problems.length > 0) {
      console.warn(`[platform-billing] aviso ${event} do pagamento ${paymentId} ignorado: o Asaas não confirma (${problems.join(', ')}) — obrigação ${obligation.id}`);
      return false;
    }
    return true;
  }
}
