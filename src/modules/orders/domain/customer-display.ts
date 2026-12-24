import { IOrder } from './entities/order.entity';
import { isMarketplaceOrder } from './marketplace-order';

/**
 * specs/0238-painel-de-senhas (mobbs-delivery-app) — vista redigida para o Painel de senhas
 * (`mobbs-delivery-cds`, TV virada para o cliente). Só pedidos de retirada que não vieram de
 * marketplace (REQ-2, decisão 5), identificados pelo primeiro nome do cliente (REQ-9). Nunca
 * leva total, itens, telefone ou endereço: a tela é pública.
 */
export interface CustomerDisplayOrder {
  id: string;
  orderNumber: number;
  /** Primeiro nome; ausente quando o pedido não tem nome (o painel mostra a senha). */
  displayName?: string;
  column: 'preparing' | 'ready';
  confirmedAt?: string;
  readyAt?: string;
}

/** Nome gravado pelo PDV no atendimento de balcão sem cliente (`operator-drafts.controller.ts`). */
export const ANONYMOUS_COUNTER_CUSTOMER_NAME = 'Cliente balcão';

/** Em preparo há mais que isso = pedido esquecido de outro dia (REQ-2 "do dia"). */
export const CUSTOMER_DISPLAY_PREPARING_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** Teto do servidor para prontos; o corte configurável (10 min, REQ-8) é do aparelho. */
export const CUSTOMER_DISPLAY_READY_MAX_AGE_MS = 60 * 60 * 1000;

export function customerDisplayFirstName(name: string | undefined): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed || trimmed.toLocaleLowerCase('pt-BR') === ANONYMOUS_COUNTER_CUSTOMER_NAME.toLocaleLowerCase('pt-BR')) return undefined;
  const [first] = trimmed.split(/\s+/);
  return first.charAt(0).toLocaleUpperCase('pt-BR') + first.slice(1).toLocaleLowerCase('pt-BR');
}

function lastChangeTo(order: Pick<IOrder, 'statusHistory'>, status: IOrder['status']): string | undefined {
  const entries = order.statusHistory.filter((history) => history.status === status);
  return entries.length ? entries[entries.length - 1].changedAt : undefined;
}

function isWithin(iso: string | undefined, maxAgeMs: number, now: Date): boolean {
  if (!iso) return false;
  return now.getTime() - new Date(iso).getTime() <= maxAgeMs;
}

export function toCustomerDisplayOrders(
  orders: IOrder[],
  customerNameById: Map<string, string | undefined>,
  now: Date,
): CustomerDisplayOrder[] {
  const eligible = orders.filter((order) => order.orderType === 'pickup' && !isMarketplaceOrder(order));

  const preparing: CustomerDisplayOrder[] = [];
  const ready: CustomerDisplayOrder[] = [];

  for (const order of eligible) {
    const confirmedAt = lastChangeTo(order, 'confirmado');
    const displayName = customerDisplayFirstName(customerNameById.get(order.customerId));
    const base = {
      id: order.id,
      orderNumber: order.orderNumber,
      ...(displayName ? { displayName } : {}),
      confirmedAt,
    };
    if (order.status === 'confirmado' || order.status === 'emPreparo') {
      // specs/0360 REQ-23 — agendado entra no painel junto com a cozinha (liberação gravada na confirmação).
      if (order.kitchenReleaseAt && new Date(order.kitchenReleaseAt).getTime() > now.getTime()) continue;
      const since = order.kitchenReleaseAt ?? confirmedAt ?? order.createdAt;
      if (isWithin(since, CUSTOMER_DISPLAY_PREPARING_MAX_AGE_MS, now)) preparing.push({ ...base, column: 'preparing' });
    } else if (order.status === 'saiuParaEntrega') {
      const readyAt = lastChangeTo(order, 'saiuParaEntrega');
      if (isWithin(readyAt, CUSTOMER_DISPLAY_READY_MAX_AGE_MS, now)) ready.push({ ...base, column: 'ready', readyAt });
    }
  }

  const time = (iso: string | undefined) => (iso ? new Date(iso).getTime() : 0);
  preparing.sort((a, b) => time(a.confirmedAt) - time(b.confirmedAt));
  ready.sort((a, b) => time(b.readyAt) - time(a.readyAt));

  return [...preparing, ...ready];
}
