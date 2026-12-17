import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { ResellerCommissionRule, ResellerCommissionStatus } from '../domain/entities/reseller-commission.entity';
import { IResellerCommissionRepository } from '../domain/repositories/reseller-commission.repository.interface';

/** specs/0309 REQ-23 — filtros do extrato (`?rule=&status=&restaurantId=&from=&to=`, datas `YYYY-MM-DD` em São Paulo). */
export interface CommissionsFilter {
  rule?: ResellerCommissionRule;
  status?: ResellerCommissionStatus;
  restaurantId?: string;
  from?: string;
  to?: string;
}

const RULES: ResellerCommissionRule[] = ['venda_mensal', 'venda_anual', 'suporte_mensal', 'suporte_anual'];
const STATUSES: ResellerCommissionStatus[] = ['pendente', 'pago', 'cancelada'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Lê os filtros da query string, ignorando valores inválidos (filtro ausente = todos). */
export function parseCommissionsFilter(query: Record<string, unknown> | undefined): CommissionsFilter {
  const text = (key: string) => (typeof query?.[key] === 'string' ? (query[key] as string).trim() : '');
  const rule = text('rule');
  const status = text('status');
  return {
    rule: RULES.includes(rule as ResellerCommissionRule) ? (rule as ResellerCommissionRule) : undefined,
    status: STATUSES.includes(status as ResellerCommissionStatus) ? (status as ResellerCommissionStatus) : undefined,
    restaurantId: text('restaurantId') || undefined,
    from: DATE.test(text('from')) ? text('from') : undefined,
    to: DATE.test(text('to')) ? text('to') : undefined,
  };
}

/**
 * specs/0205-comissao-revendedor REQ-12/REQ-13 + specs/0309 REQ-23 — mesma forma de resposta para o painel do
 * revendedor (`GET /reseller/me/commissions`) e o detalhe administrativo (`GET /platform/resellers/:id/commissions`).
 * Os totais (pendente/recebido) são calculados sobre as linhas filtradas. O período filtra pela data em que a
 * comissão nasceu (pagamento da fatura).
 */
export async function buildCommissionsSummary(
  resellerId: string,
  commissionRepository: IResellerCommissionRepository,
  restaurantRepository: IRestaurantRepository,
  filter: CommissionsFilter = {},
) {
  const fromTime = filter.from ? new Date(`${filter.from}T00:00:00.000-03:00`).getTime() : undefined;
  const toTime = filter.to ? new Date(`${filter.to}T23:59:59.999-03:00`).getTime() : undefined;
  const commissions = (await commissionRepository.listByReseller(resellerId)).filter((commission) => {
    const createdAt = new Date(commission.createdAt).getTime();
    return (!filter.rule || commission.rule === filter.rule)
      && (!filter.status || commission.status === filter.status)
      && (!filter.restaurantId || commission.restaurantId === filter.restaurantId)
      && (fromTime === undefined || createdAt >= fromTime)
      && (toTime === undefined || createdAt <= toTime);
  });
  const restaurantIds = [...new Set(commissions.map((commission) => commission.restaurantId))];
  const restaurants = await Promise.all(restaurantIds.map((id) => restaurantRepository.findById(id)));
  const nameById = new Map(restaurantIds.map((id, index) => [id, restaurants[index]?.name ?? null]));

  const pendingCents = commissions.filter((c) => c.status === 'pendente').reduce((sum, c) => sum + c.commissionCents, 0);
  const paidCents = commissions.filter((c) => c.status === 'pago').reduce((sum, c) => sum + c.commissionCents, 0);

  return {
    commissions: commissions.map((commission) => ({
      id: commission.id,
      restaurantId: commission.restaurantId,
      restaurantName: nameById.get(commission.restaurantId) ?? null,
      obligationKind: commission.obligationKind,
      obligationAmountCents: commission.obligationAmountCents,
      commissionCents: commission.commissionCents,
      status: commission.status,
      createdAt: commission.createdAt,
      paidAt: commission.paidAt ?? null,
      obligationRefundedAt: commission.obligationRefundedAt ?? null,
      rule: commission.rule,
      rateBps: commission.rateBps,
      baseCents: commission.baseCents,
      referenceMonth: commission.referenceMonth ?? null,
      recalculatedAt: commission.recalculatedAt ?? null,
      reactivatedAt: commission.reactivatedAt ?? null,
    })),
    pendingCents,
    paidCents,
  };
}
