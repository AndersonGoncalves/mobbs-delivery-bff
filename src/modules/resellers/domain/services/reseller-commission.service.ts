import type { ISubscriptionObligation } from '../../../platform-billing/domain/entities/subscription-obligation.entity';
import type { IResellerClientRepository } from '../repositories/reseller-client.repository.interface';
import type { IResellerRepository } from '../repositories/reseller.repository.interface';
import type { IResellerCommissionRepository } from '../repositories/reseller-commission.repository.interface';
import type { IResellerSupportAgreementRepository } from '../repositories/reseller-support-agreement.repository.interface';
import {
  SALE_ANNUAL_RATE_BPS,
  SALE_MONTHLY_RATE_BPS,
  type IResellerCommission,
  type ResellerCommissionObligationKind,
} from '../entities/reseller-commission.entity';

const MONTHLY_KINDS: ResellerCommissionObligationKind[] = ['monthly', 'monthly-prorated'];
const ANNUAL_KINDS: ResellerCommissionObligationKind[] = ['annual-initial', 'annual-renewal'];
const MAX_MONTHLY_COMMISSIONS = 3;

/**
 * specs/0309 Q3 — último instante do mês de referência (`YYYY-MM`) em São Paulo (UTC-3, sem horário de verão desde
 * 2019): é o momento em que a competência "fecha" (mesma convenção de `close-monthly-billing.service.ts`). Sem
 * `referenceMonth` (não deveria acontecer em mensalidade), usa `fallback`.
 */
export function endOfReferenceMonth(referenceMonth: string | undefined, fallback: Date): Date {
  const match = /^(\d{4})-(\d{2})$/.exec(referenceMonth ?? '');
  if (!match) return fallback;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return new Date(new Date(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01T00:00:00.000-03:00`).getTime() - 1);
}

function applyRate(baseCents: number, rateBps: number): number {
  return Math.round((baseCents * rateBps) / 10000);
}

/** Valor da comissão para uma base, pela regra gravada na comissão (venda anual continua `/3`, não 33,33%). */
function commissionFor(commission: Pick<IResellerCommission, 'rule' | 'rateBps'>, baseCents: number): number {
  if (commission.rule === 'venda_anual') return Math.round(baseCents / 3);
  return applyRate(baseCents, commission.rateBps);
}

/**
 * specs/0205-comissao-revendedor + specs/0309 — calcula e gera a comissão do revendedor quando uma
 * `SubscriptionObligation` (`platform-billing`) é paga, e desfaz (sem cobrar de volta) quando é estornada.
 * Regras (specs/0309):
 * - mensalidade cuja competência estava coberta por um vínculo de suporte → `suporte_mensal`, % do vínculo (Q1, Q3);
 * - sem vínculo → `venda_mensal`, 100%, só enquanto o cliente tiver menos de 3 comissões mensais ativas (de qualquer
 *   regra — cada uma das 3 primeiras mensalidades pagas sempre gera comissão, então a contagem é a posição);
 * - anual com vínculo ativo no pagamento → `suporte_anual`, % do vínculo (Q2); sem vínculo → `venda_anual`, 1/3.
 */
export class ResellerCommissionService {
  constructor(
    private readonly deps: {
      commissionRepository: IResellerCommissionRepository;
      resellerClientRepository: IResellerClientRepository;
      resellerRepository: IResellerRepository;
      supportAgreementRepository: IResellerSupportAgreementRepository;
      now?: () => Date;
    },
  ) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  async onObligationPaid(obligation: ISubscriptionObligation): Promise<void> {
    const existing = await this.deps.commissionRepository.findByObligationId(obligation.id);
    if (existing) {
      // specs/0309 REQ-16 — "Cobrar de novo" pagou de novo uma fatura estornada: a mesma comissão volta a pendente.
      if (existing.status === 'cancelada') await this.deps.commissionRepository.reactivate(existing.id, this.now());
      return; // specs/0205 REQ-7 — nunca uma segunda comissão para a mesma fatura.
    }

    // specs/0309 REQ-14/AC-9 — fatura isenta (faixa Gratuita, valor zero) nunca gera comissão, nem ocupa vaga de venda.
    if (obligation.amountCents <= 0 || obligation.status === 'exempt') return;

    const client = await this.deps.resellerClientRepository.findByRestaurantId(obligation.restaurantId);
    if (!client) return;
    const reseller = await this.deps.resellerRepository.findById(client.resellerId);
    if (!reseller || !reseller.isActive) return;

    const kind = obligation.kind as ResellerCommissionObligationKind;
    const baseCents = obligation.amountCents; // REQ-13 — descontos futuros sobre a mensalidade entram aqui.
    const common = {
      resellerId: reseller.id,
      restaurantId: obligation.restaurantId,
      subscriptionObligationId: obligation.id,
      obligationKind: kind,
      obligationAmountCents: obligation.amountCents,
      baseCents,
      referenceMonth: obligation.referenceMonth,
    };

    if (MONTHLY_KINDS.includes(kind)) {
      const coverageDate = endOfReferenceMonth(obligation.referenceMonth, this.now());
      const agreement = await this.deps.supportAgreementRepository.findCoveringDate(obligation.restaurantId, coverageDate);
      if (agreement && agreement.resellerId === reseller.id) {
        await this.deps.commissionRepository.create({
          ...common,
          rule: 'suporte_mensal',
          rateBps: agreement.rateBps,
          commissionCents: applyRate(baseCents, agreement.rateBps),
          supportAgreementId: agreement.id,
        });
        return;
      }
      const activeCount = await this.deps.commissionRepository.countActiveByRestaurantAndKinds(obligation.restaurantId, MONTHLY_KINDS);
      if (activeCount >= MAX_MONTHLY_COMMISSIONS) return; // REQ-12 — sem vínculo, da 4ª em diante nada.
      await this.deps.commissionRepository.create({ ...common, rule: 'venda_mensal', rateBps: SALE_MONTHLY_RATE_BPS, commissionCents: baseCents });
      return;
    }

    if (ANNUAL_KINDS.includes(kind)) {
      const agreement = await this.deps.supportAgreementRepository.findCoveringDate(obligation.restaurantId, this.now()); // REQ-11
      if (agreement && agreement.resellerId === reseller.id) {
        await this.deps.commissionRepository.create({
          ...common,
          rule: 'suporte_anual',
          rateBps: agreement.rateBps,
          commissionCents: applyRate(baseCents, agreement.rateBps),
          supportAgreementId: agreement.id,
        });
        return;
      }
      await this.deps.commissionRepository.create({ ...common, rule: 'venda_anual', rateBps: SALE_ANNUAL_RATE_BPS, commissionCents: Math.round(baseCents / 3) });
    }
    // Qualquer outro `kind` (addon de totem, `refund-difference`) não gera comissão (specs/0206 REQ-10, Q6).
  }

  /** specs/0205 REQ-8/REQ-9 — estorno total. */
  async onObligationRefunded(obligation: ISubscriptionObligation): Promise<void> {
    const commission = await this.deps.commissionRepository.findByObligationId(obligation.id);
    if (!commission) return;
    if (commission.status === 'pendente') {
      await this.deps.commissionRepository.markCancelled(commission.id, this.now());
      return;
    }
    if (commission.status === 'pago') {
      await this.deps.commissionRepository.markObligationRefunded(commission.id, this.now()); // nunca cobra de volta.
    }
  }

  /** specs/0309 REQ-15(b) — estorno parcial: pendente é recalculada sobre o que ficou pago; paga só registra a data. */
  async onObligationPartiallyRefunded(obligation: ISubscriptionObligation, refundedCents: number): Promise<void> {
    const commission = await this.deps.commissionRepository.findByObligationId(obligation.id);
    if (!commission) return;
    if (commission.status === 'pendente') {
      const baseCents = Math.max(0, obligation.amountCents - refundedCents);
      await this.deps.commissionRepository.recalculate(commission.id, {
        baseCents,
        commissionCents: commissionFor(commission, baseCents),
        recalculatedAt: this.now(),
      });
      return;
    }
    if (commission.status === 'pago') {
      await this.deps.commissionRepository.markObligationRefunded(commission.id, this.now());
    }
  }
}
