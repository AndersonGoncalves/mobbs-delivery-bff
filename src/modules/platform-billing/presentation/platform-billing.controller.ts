import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { buildPayerSuggestion } from '../domain/payer-suggestion';
import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole, requireOwnerRole } from '../../../shared/http/require-operator-role.middleware';
import { computeBillingTier, monthKeyOf, monthRange, priceCents, sumRevenueCents } from '../../billing/domain/billing';
import type { IBillingSettingsRepository } from '../../billing/domain/repositories/billing-settings.repository.interface';
import { recomputeAccessStatus } from '../domain/recompute-access-status';
import type { IAnnualSubscriptionRepository } from '../domain/repositories/annual-subscription.repository.interface';
import type { IPixAvailabilityExceptionRepository } from '../domain/repositories/pix-availability-exception.repository.interface';
import type { ISubscriptionObligationRepository } from '../domain/repositories/subscription-obligation.repository.interface';
import type { IBillingPayerRepository } from '../domain/repositories/billing-payer.repository.interface';
import type { AnnualSubscriptionService } from '../domain/services/annual-subscription.service';
import { AnnualAdhesionAlreadyActiveError, AnnualRenewalNotReactivatableError } from '../domain/services/annual-subscription.service';
import type { BillingPayerService } from '../domain/services/billing-payer.service';
import type { ReconciliationService } from '../domain/services/reconciliation.service';
import { completeBillingPayerSchema } from './platform-billing.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** Papéis que veem a assinatura (REQ-33). Garçom/Motoboy nunca chegam aqui. specs/0249 S50 — a assinatura
 * (planos, resumo, faturas, Pix) fica só com dono e gerente; o Caixa (`financeiro`) saiu. */
const FINANCIAL_ROLES = ['dono', 'gerente'] as const;

/** specs/0175 REQ-23 (opção C) — fatura estornada (aguardando decisão) ou cancelada nunca expõe o
 * Pix antigo ao restaurante: ele é de uma cobrança encerrada no Asaas. */
function withoutClosedPix<T extends { status: string; pixPayload?: string }>(obligation: T): T {
  return obligation.status === 'refunded' || obligation.status === 'cancelled' ? { ...obligation, pixPayload: undefined } : obligation;
}

/**
 * specs/0175-cobranca-assinatura-asaas REQ-26/REQ-30/REQ-33 — API da retaguarda pro LOJISTA
 * (dono/gerente/financeiro): simulação de planos, resumo/histórico, completar pagador, Pix e
 * verificação de pagamento, contratar/cancelar anual. Usa um `restaurantOperatorMiddleware`
 * **sem** o check de billing-block (injetado sem `restaurantRepository` — ver `main.ts`): REQ-26
 * exige que o lojista BLOQUEADO continue conseguindo acessar exatamente estas rotas pra se
 * regularizar — o middleware padrão (`shared/http/restaurant-operator.middleware.ts`, usado por
 * toda a retaguarda) lançaria `BillingBlockedError` antes de chegar aqui.
 */
export class PlatformBillingController extends BaseRouter {
  constructor(
    private readonly deps: {
      restaurantOperatorMiddlewareWithoutBillingGuard: AsyncHandler;
      billingSettingsRepository: IBillingSettingsRepository;
      billingPayerRepository: IBillingPayerRepository;
      obligationRepository: ISubscriptionObligationRepository;
      annualSubscriptionRepository: IAnnualSubscriptionRepository;
      pixAvailabilityExceptionRepository: IPixAvailabilityExceptionRepository;
      billingPayerService: BillingPayerService;
      annualSubscriptionService: AnnualSubscriptionService;
      reconciliationService: ReconciliationService;
      orderRepository: { findBillableByRestaurantBetween(restaurantId: string, start: Date, end: Date): Promise<{ total: number }[]> };
      /** specs/0175 T056 — emissão imediata do Pix ao contratar (opcional; sem ele fica pro ciclo de 5 min). */
      obligationIssuanceService?: { issuePending(now: Date, restaurantId?: string): Promise<void> };
      /** specs/0175 T060 — pré-preenchimento do pagador a partir do perfil (opcional; sem ele, sugestão vazia). */
      restaurantRepository?: { findById(id: string): Promise<Pick<IRestaurant, 'name' | 'document' | 'phone' | 'address'> | null> };
      /** specs/0175 T062 — recalcula e grava o acesso logo depois de desistir/cancelar (opcional; sem ele, fica pro ciclo de 5 min). */
      platformBillingCycleService?: { recomputeAndPersist(restaurantId: string, now: Date): Promise<void> };
    },
  ) {
    super();
  }

  private async requireOwnObligation(restaurantId: string, obligationId: string) {
    const obligation = await this.deps.obligationRepository.findById(obligationId);
    if (!obligation || obligation.restaurantId !== restaurantId) throw new NotFoundError('Fatura não encontrada');
    return obligation;
  }

  /** A obligation anual "corrente" de uma assinatura ativa — a de `coveragePeriod.start` mais
   * recente entre as não canceladas, usada pra decidir contratar/cancelar/verificar Pix. */
  private async findCurrentAnnualObligation(restaurantId: string) {
    const obligations = await this.deps.obligationRepository.findByRestaurantId(restaurantId);
    const annual = obligations.filter((o) => (o.kind === 'annual-initial' || o.kind === 'annual-renewal') && o.status !== 'cancelled');
    if (annual.length === 0) return null;
    return annual.reduce((latest, o) => (o.coveragePeriod!.start.getTime() > latest.coveragePeriod!.start.getTime() ? o : latest));
  }

  initializeRoutes(application: Server): void {
    const financialAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.deps.restaurantOperatorMiddlewareWithoutBillingGuard,
      requireOperatorRole(...FINANCIAL_ROLES),
    ];
    const ownerAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.deps.restaurantOperatorMiddlewareWithoutBillingGuard,
      requireOwnerRole(),
    ];

    // REQ-28/AC-22 — simulação (planos/valores atuais, nunca congelados: é pra decidir, não uma
    // fatura emitida).
    application.get('/restaurants/me/billing/plans', ...financialAuthenticated, async (req: Request, res: Response) => {
      const settings = await this.deps.billingSettingsRepository.get();
      const now = new Date();
      const month = monthKeyOf(now);
      const { start } = monthRange(month);
      const orders = await this.deps.orderRepository.findBillableByRestaurantBetween(req.restaurantId!, start, now);
      const revenueCents = sumRevenueCents(orders);
      const currentTier = computeBillingTier(revenueCents, settings);

      res.json(200, {
        settings,
        current: { tier: currentTier, revenueCents },
        tiers: [
          { tier: 'free', monthlyPriceCents: 0, annualPriceCents: 0 },
          { tier: 'pro', monthlyPriceCents: settings.proMonthlyPriceCents, annualPriceCents: priceCents('pro', 'annual', settings) },
          { tier: 'premium', monthlyPriceCents: settings.premiumMonthlyPriceCents, annualPriceCents: priceCents('premium', 'annual', settings) },
        ],
      });
    });

    // REQ-29/REQ-30 — resumo pra badge/aviso do menu e pra página de regularização.
    application.get('/restaurants/me/billing/summary', ...financialAuthenticated, async (req: Request, res: Response) => {
      const restaurantId = req.restaurantId!;
      const now = new Date();
      // specs/0175 REQ-37 — assinatura VIGENTE (inclui a renovação cancelada com ano pago em vigor) +
      // fim do ano pago, pra regularização e planos mostrarem o anual em vez de "Gratuito".
      const [payer, openObligations, currentAnnual] = await Promise.all([
        this.deps.billingPayerRepository.findByRestaurantId(restaurantId),
        this.deps.obligationRepository.findOpenByRestaurantId(restaurantId),
        this.deps.annualSubscriptionService.findCurrent(restaurantId, now),
      ]);
      const exceptions = (
        await Promise.all(openObligations.map((o) => this.deps.pixAvailabilityExceptionRepository.findByObligationId(o.id)))
      ).filter((exception): exception is NonNullable<typeof exception> => exception !== null);
      const accessStatus = recomputeAccessStatus(openObligations, exceptions, now);

      // `operatorRole` — a página de regularização (REQ-26) não pode chamar `GET
      // /restaurants/me/operators/me` pra saber o papel (essa rota passa pelo middleware COM o
      // guard de billing, bloquearia de novo); devolve aqui, resolvido pelo mesmo middleware SEM
      // o guard que já autenticou esta rota.
      // specs/0175 T060 — só enquanto o pagador não foi cadastrado: sugestão a partir do perfil.
      const payerSuggestion = payer?.completedAt
        ? null
        : buildPayerSuggestion((await this.deps.restaurantRepository?.findById(restaurantId)) ?? null, req.user?.email);
      res.json(200, {
        payer,
        payerSuggestion,
        openObligations: openObligations.map(withoutClosedPix),
        annualSubscription: currentAnnual?.subscription ?? null,
        annualCoverageEnd: currentAnnual?.coverageEnd ?? null,
        accessStatus,
        operatorRole: req.operatorRole,
      });
    });

    // REQ-32 (histórico completo, não só o em aberto) — mesmo critério financeiro de acesso.
    application.get('/restaurants/me/billing/invoices', ...financialAuthenticated, async (req: Request, res: Response) => {
      const obligations = await this.deps.obligationRepository.findByRestaurantId(req.restaurantId!);
      res.json(200, obligations.map(withoutClosedPix));
    });

    // REQ-3/REQ-4 — só o Dono completa/corrige o cadastro do pagador (REQ-33).
    application.post('/restaurants/me/billing/payer', ...ownerAuthenticated, async (req: Request, res: Response) => {
      const input = parseBody(completeBillingPayerSchema, req.body);
      const payer = await this.deps.billingPayerService.completePayer(req.restaurantId!, input, new Date());
      res.json(200, payer);
    });

    // REQ-18/REQ-30 — dados do Pix de uma fatura específica (nunca por `:id` de outro restaurante).
    application.get('/restaurants/me/billing/invoices/:id/pix', ...financialAuthenticated, async (req: Request, res: Response) => {
      const obligation = withoutClosedPix(await this.requireOwnObligation(req.restaurantId!, req.params.id));
      res.json(200, { pixPayload: obligation.pixPayload, amountCents: obligation.amountCents, dueDate: obligation.dueDate, status: obligation.status });
    });

    // REQ-22 — "verificar pagamento" sob demanda; nunca declara quitação sem confirmar com o Asaas.
    application.post('/restaurants/me/billing/invoices/:id/verify', ...financialAuthenticated, async (req: Request, res: Response) => {
      const obligation = await this.requireOwnObligation(req.restaurantId!, req.params.id);
      await this.deps.reconciliationService.reconcile(new Date(), { obligationId: obligation.id });
      const refreshed = await this.deps.obligationRepository.findById(obligation.id);
      res.json(200, refreshed);
    });

    // REQ-13/AC-7 — só o Dono contrata (REQ-33).
    application.post('/restaurants/me/billing/annual/subscribe', ...ownerAuthenticated, async (req: Request, res: Response) => {
      // specs/0175 REQ-4 / T050 (achado na homologação, 28/11/2026) — sem pagador completo o Asaas não
      // emite o Pix: a adesão criava uma fatura de R$ 799 presa em "Aguardando emissão". Pede os dados antes.
      const payer = await this.deps.billingPayerRepository.findByRestaurantId(req.restaurantId!);
      if (!payer?.completedAt) throw new ConflictError('Complete os dados do pagador antes de contratar o plano anual.');
      try {
        const { obligation } = await this.deps.annualSubscriptionService.subscribe(req.restaurantId!, new Date());
        res.json(201, obligation);
        // specs/0175 T056 (pedido do usuário, 28/11/2026) — tenta emitir o Pix já, sem esperar o ciclo de
        // 5 min. Em segundo plano: o QR do Asaas pode demorar; a tela atualiza a fatura sozinha. Falha fica
        // registrada na fatura e o ciclo tenta de novo, como sempre.
        const restaurantId = req.restaurantId!;
        void this.deps.obligationIssuanceService?.issuePending(new Date(), restaurantId).catch((error: unknown) => {
          console.error(`[platform-billing] emissão imediata após contratar o anual falhou (restaurante ${restaurantId}):`, error);
        });
      } catch (error) {
        if (error instanceof AnnualAdhesionAlreadyActiveError) throw new ConflictError(error.message);
        throw error;
      }
    });

    // specs/0175 REQ-38 — "Reativar renovação" (só o Dono): renovação cancelada + ano pago em vigor.
    application.post('/restaurants/me/billing/annual/reactivate', ...ownerAuthenticated, async (req: Request, res: Response) => {
      try {
        const { subscription, coverageEnd } = await this.deps.annualSubscriptionService.reactivateRenewal(req.restaurantId!, new Date());
        res.json(200, { subscription, accessUntil: coverageEnd });
      } catch (error) {
        if (error instanceof AnnualRenewalNotReactivatableError) throw new ConflictError(error.message);
        throw error;
      }
    });

    // REQ-16/AC-11/AC-12 — um único endpoint de "cancelar": reconcilia primeiro (nunca confirma
    // cancelamento de título já pago, AC-12) e decide sozinho se é "cancelar renovação" (paga,
    // mantém acesso até o fim) ou "desistência" (nunca paga, recompõe mensal) — o Dono só vê
    // "cancelar assinatura anual", sem precisar saber qual caso interno se aplica.
    application.post('/restaurants/me/billing/annual/cancel', ...ownerAuthenticated, async (req: Request, res: Response) => {
      const restaurantId = req.restaurantId!;
      const subscription = await this.deps.annualSubscriptionRepository.findActiveByRestaurantId(restaurantId);
      if (!subscription) throw new NotFoundError('Nenhuma assinatura anual ativa pra este restaurante');
      const currentObligation = await this.findCurrentAnnualObligation(restaurantId);
      if (!currentObligation) throw new NotFoundError('Nenhuma obrigação anual encontrada pra esta assinatura');

      const now = new Date();
      await this.deps.reconciliationService.reconcile(now, { obligationId: currentObligation.id });
      const refreshed = await this.deps.obligationRepository.findById(currentObligation.id);
      const actor = req.user!.email!;

      if (refreshed?.status === 'paid') {
        const updated = await this.deps.annualSubscriptionService.cancelRenewal(subscription, now, actor);
        res.json(200, { kind: 'renewal_cancelled', subscription: updated, accessUntil: refreshed.coveragePeriod?.end });
      } else {
        await this.deps.annualSubscriptionService.withdrawUnpaidAnnual(subscription, refreshed!, now, actor);
        // specs/0175 T062 — desistir de um anual VENCIDO tira a única dívida: libera a retaguarda e o app
        // na hora (antes o bloqueio gravado só caía no próximo ciclo, até 5 min depois).
        await this.deps.platformBillingCycleService?.recomputeAndPersist(restaurantId, now);
        res.json(200, { kind: 'withdrawn' });
      }
    });
  }
}
