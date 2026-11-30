import { monthKeyOf, monthRange, priceCents, tierRank } from '../../../billing/domain/billing';
import { addCalendarYear, addDaysCorridos, localMidnight, previousMonthKey } from '../billing-calendar';
import type { IAnnualSubscription } from '../entities/annual-subscription.entity';
import type { ISubscriptionObligation } from '../entities/subscription-obligation.entity';
import type { IAnnualSubscriptionRepository } from '../repositories/annual-subscription.repository.interface';
import type { ISubscriptionObligationRepository } from '../repositories/subscription-obligation.repository.interface';
import { CloseMonthlyBillingService } from './close-monthly-billing.service';

export class AnnualAdhesionAlreadyActiveError extends Error {
  constructor() {
    super('Este restaurante já tem uma assinatura anual ativa.');
    this.name = 'AnnualAdhesionAlreadyActiveError';
  }
}

/** specs/0175 REQ-38 — "Reativar renovação" só vale com a renovação cancelada e o ano pago em vigor. */
export class AnnualRenewalNotReactivatableError extends Error {
  constructor() {
    super('Não há renovação cancelada com ano pago em vigor para reativar.');
    this.name = 'AnnualRenewalNotReactivatableError';
  }
}

/**
 * specs/0175-cobranca-assinatura-asaas REQ-13..REQ-17 — adesão/renovação/cancelamento do ciclo
 * anual. Nunca chama o Asaas diretamente (emissão real do Pix é sempre
 * `ObligationIssuanceService`, igual às obligations mensais) — aqui só decide/congela o que vai
 * ser cobrado.
 */
/** specs/0175 T061 — só o que a desistência precisa do `AsaasClient` (conta MÃE da plataforma). */
export interface PlatformAsaasChargeRemover {
  listPaymentsByExternalReference(externalReference: string): Promise<{ id: string; status: string }[]>;
  deletePayment(chargeId: string): Promise<void>;
}

/** Cobranças do Asaas que ainda podem ser pagas — as únicas a apagar na desistência. */
const PAYABLE_ASAAS_STATUSES = new Set(['PENDING', 'OVERDUE']);

export class AnnualSubscriptionService {
  constructor(
    private readonly deps: {
      annualSubscriptionRepository: IAnnualSubscriptionRepository;
      obligationRepository: ISubscriptionObligationRepository;
      closeMonthlyBillingService: CloseMonthlyBillingService;
      /** specs/0175 T061 — apaga no Asaas a cobrança do anual desistido (opcional nos testes antigos). */
      asaasClient?: PlatformAsaasChargeRemover;
    },
  ) {}

  /** REQ-13/AC-7 — adesão: piso Pro (decisão 3), faixa do mês CORRENTE (até agora, não o mês
   * fechado), preço fixo até a véspera do aniversário seguinte. Fecha também o trecho mensal
   * restante do mês de adesão (REQ-17/AC-13) — dias 1 até a véspera da adesão, sob mensal. */
  async subscribe(restaurantId: string, now: Date): Promise<{ subscription: IAnnualSubscription; obligation: ISubscriptionObligation }> {
    const existing = await this.deps.annualSubscriptionRepository.findActiveByRestaurantId(restaurantId);
    if (existing) throw new AnnualAdhesionAlreadyActiveError();
    // specs/0175 REQ-37 — renovação cancelada, mas o ano já pago ainda vale: aderir de novo cobraria
    // outra vez o mesmo período (achado na homologação, 28/11/2026). O caminho é "Reativar renovação".
    if (await this.paidCoverageEnd(restaurantId, now)) throw new AnnualAdhesionAlreadyActiveError();

    const joinedAt = localMidnight(now);
    const month = monthKeyOf(now);
    const { start: monthStart } = monthRange(month);
    const { tier: currentTier, settingsVersion } = await this.deps.closeMonthlyBillingService.evaluateRevenueTier(restaurantId, monthStart, joinedAt, now);
    // Decisão 3 — piso Pro pra adesão anual voluntária vinda do Gratuito.
    const tier = tierRank(currentTier) < tierRank('pro') ? 'pro' : currentTier;
    const amountCents = priceCents(tier, 'annual', settingsVersion);

    const subscription = await this.deps.annualSubscriptionRepository.create(restaurantId, joinedAt);
    const obligation = await this.deps.obligationRepository.upsertAnnual({
      restaurantId,
      kind: 'annual-initial',
      coveragePeriod: { start: joinedAt, end: addCalendarYear(joinedAt) },
      tier,
      settingsVersionId: settingsVersion.id,
      amountCents,
      // Ajuste explícito do usuário (02/11/2026) — vencimento do Pix da adesão anual era 10 dias
      // corridos após a adesão; passou a ser 5.
      dueDate: addDaysCorridos(joinedAt, 5),
    });

    // REQ-17/AC-13 — trecho mensal de 01 até a véspera da adesão (0 dias se aderir no dia 1).
    if (joinedAt.getTime() > monthStart.getTime()) {
      await this.deps.closeMonthlyBillingService.closeProratedMonthlySegment(restaurantId, month, monthStart, joinedAt);
    }

    return { subscription, obligation };
  }

  /** REQ-15/AC-9/AC-10 — renovação no aniversário: faixa do ÚLTIMO MÊS COMPLETO anterior ao
   * aniversário (nunca o mês corrente, ainda em curso), com piso Pro também (é a MESMA assinatura
   * anual continuando, nunca um valor abaixo de Pro). Idempotente (`upsertAnnual`) — chamar de
   * novo pro mesmo aniversário nunca duplica nem estende a cobertura pela data do pagamento. */
  async issueRenewalIfDue(subscription: IAnnualSubscription, now: Date): Promise<ISubscriptionObligation | null> {
    if (!subscription.renewalActive) return null;

    const obligations = await this.deps.obligationRepository.findByRestaurantId(subscription.restaurantId);
    // `status !== 'cancelled'` — uma obligation cancelada (ex.: desistência anterior) não pode
    // determinar o próximo aniversário real da cobertura (mesmo achado de produção que motivou o
    // fix de `upsertAnnual`, specs/0175).
    const annualObligations = obligations.filter(
      (obligation) => (obligation.kind === 'annual-initial' || obligation.kind === 'annual-renewal') && obligation.status !== 'cancelled',
    );
    const latestCoverageEnd = annualObligations.reduce<Date | null>((latest, obligation) => {
      const end = obligation.coveragePeriod?.end;
      if (!end) return latest;
      return !latest || end.getTime() > latest.getTime() ? end : latest;
    }, null);
    if (!latestCoverageEnd) return null; // nunca deveria faltar — a adesão sempre cria o primeiro.

    const nextAnniversary = latestCoverageEnd;
    if (now.getTime() < nextAnniversary.getTime()) return null; // ainda não chegou o aniversário.

    const referenceMonth = previousMonthKey(monthKeyOf(nextAnniversary));
    const { start, end } = monthRange(referenceMonth);
    const { tier: revenueTier, settingsVersion } = await this.deps.closeMonthlyBillingService.evaluateRevenueTier(subscription.restaurantId, start, end, nextAnniversary);
    const tier = tierRank(revenueTier) < tierRank('pro') ? 'pro' : revenueTier;
    const amountCents = priceCents(tier, 'annual', settingsVersion);

    return this.deps.obligationRepository.upsertAnnual({
      restaurantId: subscription.restaurantId,
      kind: 'annual-renewal',
      coveragePeriod: { start: nextAnniversary, end: addCalendarYear(nextAnniversary) },
      tier,
      settingsVersionId: settingsVersion.id,
      amountCents,
      // Ajuste explícito do usuário (02/11/2026) — mesmo prazo de 5 dias da adesão, também na
      // renovação.
      dueDate: addDaysCorridos(nextAnniversary, 5),
    });
  }

  /** REQ-16/AC-11 — cancela só a RENOVAÇÃO: a cobertura já paga (`coveragePeriod` congelado na
   * obligation) continua valendo até o fim, sem estorno automático. A volta ao mensal, a partir
   * do fim da cobertura, é tratada pelo fechamento mensal de rotina (que volta a fechar
   * normalmente qualquer mês fora de uma cobertura anual ativa) — nenhuma ação adicional aqui. */
  /** specs/0175 REQ-37 — fim do ano anual PAGO ainda em vigor (o mais distante), ou `null`. */
  async paidCoverageEnd(restaurantId: string, now: Date): Promise<Date | null> {
    const obligations = await this.deps.obligationRepository.findByRestaurantId(restaurantId);
    let latest: Date | null = null;
    for (const obligation of obligations) {
      if (obligation.kind !== 'annual-initial' && obligation.kind !== 'annual-renewal') continue;
      // specs/0175 T058 — estorno parcial mantém o ano pago.
      if ((obligation.status !== 'paid' && obligation.status !== 'partially_refunded') || !obligation.coveragePeriod) continue;
      const end = new Date(obligation.coveragePeriod.end);
      if (end.getTime() <= now.getTime()) continue;
      if (!latest || end.getTime() > latest.getTime()) latest = end;
    }
    return latest;
  }

  /**
   * specs/0175 REQ-37 — assinatura anual VIGENTE do restaurante: a com renovação ativa ou, se a
   * renovação foi cancelada, a mais recente enquanto o ano pago ainda vale. Antes só a ativa contava,
   * e cancelar a renovação fazia as telas tratarem o restaurante como Gratuito.
   */
  async findCurrent(restaurantId: string, now: Date): Promise<{ subscription: IAnnualSubscription; coverageEnd: Date | null } | null> {
    const [active, coverageEnd] = await Promise.all([
      this.deps.annualSubscriptionRepository.findActiveByRestaurantId(restaurantId),
      this.paidCoverageEnd(restaurantId, now),
    ]);
    if (active) return { subscription: active, coverageEnd };
    if (!coverageEnd) return null;
    const [latest] = await this.deps.annualSubscriptionRepository.findByRestaurantId(restaurantId);
    return latest ? { subscription: latest, coverageEnd } : null;
  }

  /** specs/0175 REQ-38 — religa a renovação cancelada enquanto o ano pago vale; nenhuma cobrança agora
   * (a renovação continua sendo emitida no aniversário, `issueRenewalIfDue`). */
  async reactivateRenewal(restaurantId: string, now: Date): Promise<{ subscription: IAnnualSubscription; coverageEnd: Date }> {
    const current = await this.findCurrent(restaurantId, now);
    if (!current || current.subscription.renewalActive || !current.coverageEnd) throw new AnnualRenewalNotReactivatableError();
    const subscription = await this.deps.annualSubscriptionRepository.reactivateRenewal(current.subscription.id);
    return { subscription, coverageEnd: current.coverageEnd };
  }

  async cancelRenewal(subscription: IAnnualSubscription, now: Date, cancelledBy: string): Promise<IAnnualSubscription> {
    return this.deps.annualSubscriptionRepository.cancelRenewal(subscription.id, now, cancelledBy);
  }

  /**
   * REQ-16/AC-12 — desistência de um anual AINDA NÃO PAGO: cancela a obligation localmente
   * (quem chama já cuidou de cancelar/confirmar a cobrança no Asaas antes — ver
   * `PlatformBillingController`, que reconcilia primeiro pra nunca confirmar desistência de um
   * título já pago) e desliga a renovação. "Recompor mensal desde a adesão" fica a cargo do
   * próximo fechamento mensal de rotina: sem obligation anual ativa cobrindo o período, o mês
   * corrente volta a fechar normalmente (cenário real: desistência sempre ocorre no MESMO mês,
   * ainda em curso, da própria adesão — nunca depois do mês já ter fechado).
   */
  async withdrawUnpaidAnnual(subscription: IAnnualSubscription, obligation: ISubscriptionObligation, now: Date, actor: string): Promise<void> {
    // specs/0175 T061 — achado na homologação (30/11/2026, hamburgueria): a desistência cancelava a fatura
    // só aqui e o Pix continuava valendo no Asaas (pago depois, o dinheiro caía numa fatura cancelada).
    // Apaga ANTES as cobranças ainda pagáveis desta fatura (busca pela referência externa = id da fatura,
    // cobre também uma cobrança criada sem o id gravado aqui); se o Asaas recusar, nada é cancelado.
    if (this.deps.asaasClient) {
      const charges = await this.deps.asaasClient.listPaymentsByExternalReference(obligation.id);
      for (const charge of charges) {
        if (PAYABLE_ASAAS_STATUSES.has(charge.status)) await this.deps.asaasClient.deletePayment(charge.id);
      }
    }
    await this.deps.obligationRepository.markCancelled(obligation.id);
    await this.deps.annualSubscriptionRepository.cancelRenewal(subscription.id, now, actor);
  }
}
