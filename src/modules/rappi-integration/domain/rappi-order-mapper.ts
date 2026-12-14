import type { IOrderItem, IOrderItemSelection } from '../../orders/domain/entities/order.entity';
import type { NewOrderInput } from '../../orders/domain/repositories/order.repository.interface';

/**
 * specs/0308-integracao-rappi — payload do pedido (`NEW_ORDER` e `GET orders`), formato de
 * https://dev-portal.rappi.com/pt/api-reference/orders/. A doc tem inconsistências (`totals` como
 * objeto ou array, `type` em caixa variada, `customer` opcional) — tudo é opcional aqui e o mapper
 * nunca lança. Conferir com payload real do Simulador (Q-8/Q-9).
 */
export interface RappiOrderItem {
  sku?: string;
  id?: string | number;
  name?: string;
  type?: string;
  comments?: string;
  price?: number | string;
  quantity?: number | string;
  subitems?: RappiOrderItem[];
}

export interface RappiOrderPayload {
  order_detail?: {
    order_id?: string | number;
    cooking_time?: number;
    created_at?: string;
    delivery_method?: string;
    payment_method?: string;
    delivery_information?: {
      complete_address?: string;
      street_name?: string;
      street_number?: string;
      neighborhood?: string;
      complement?: string;
      postal_code?: string;
      city?: string;
    };
    totals?: Record<string, unknown> | Record<string, unknown>[];
    items?: RappiOrderItem[];
    instructions?: string;
  };
  customer?: { first_name?: string; last_name?: string; phone_number?: string };
  store?: { internal_id?: string | number; external_id?: string | number; name?: string };
}

/**
 * Q-8 — a doc não deixa claro se os valores vêm em reais ou centavos. Assumido: reais (decimal),
 * como nos exemplos. Único lugar a mudar se o payload real mostrar centavos.
 */
export function rappiAmount(value: unknown): number {
  const amount = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function toQuantity(value: unknown): number {
  const quantity = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

/** `totals` vem como objeto nos exemplos e como array na tabela — junta os dois formatos. */
function flattenTotals(totals: unknown): Record<string, unknown> {
  if (!totals || typeof totals !== 'object') return {};
  if (Array.isArray(totals)) return Object.assign({}, ...totals.filter((entry) => entry && typeof entry === 'object'));
  return totals as Record<string, unknown>;
}

function nested(source: Record<string, unknown>, key: string, child: string): unknown {
  const value = source[key];
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[child] : undefined;
}

function toSelections(subitems: RappiOrderItem[] | undefined): IOrderItemSelection[] | undefined {
  if (!subitems?.length) return undefined;
  return subitems.map((subitem) => {
    const quantity = toQuantity(subitem.quantity);
    const name = subitem.name || 'Complemento';
    return {
      groupName: 'Complementos',
      optionName: quantity > 1 ? `${quantity}x ${name}` : name,
      priceDelta: rappiAmount(subitem.price) * quantity,
      ...(subitem.subitems?.length ? { nestedSelections: toSelections(subitem.subitems) } : {}),
    };
  });
}

export function buildRappiDeliveryAddress(info: NonNullable<RappiOrderPayload['order_detail']>['delivery_information']): string | undefined {
  if (!info) return undefined;
  if (info.complete_address) {
    return [info.complete_address, info.complement].filter(Boolean).join(' - ');
  }
  const street = [info.street_name, info.street_number].filter(Boolean).join(', ');
  const parts = [street, info.complement, info.neighborhood, info.city, info.postal_code].filter(Boolean);
  return parts.length ? parts.join(' - ') : undefined;
}

export function rappiCustomerName(payload: RappiOrderPayload): string {
  const name = [payload.customer?.first_name, payload.customer?.last_name].filter(Boolean).join(' ').trim();
  return name || 'Cliente Rappi';
}

/**
 * specs/0308-integracao-rappi REQ-5 — `order_detail` → `NewOrderInput`. **Sempre** grava
 * `rappiOrderId` (string) e `rappiStoreId`, nunca usa `order.id` nas chamadas à Rappi.
 */
export function mapRappiOrderToNewOrderInput(
  payload: RappiOrderPayload,
  restaurantId: string,
  customerId: string,
): NewOrderInput {
  const detail = payload.order_detail ?? {};
  const items: IOrderItem[] = (detail.items ?? []).map((item, index) => {
    const externalId = String(item.sku || item.id || `rappi-item-${index}`);
    const selections = toSelections(item.subitems);
    return {
      id: externalId,
      productId: externalId,
      productName: item.name || 'Item sem nome',
      quantity: toQuantity(item.quantity),
      unitPrice: rappiAmount(item.price),
      ...(item.comments ? { notes: item.comments } : {}),
      ...(selections ? { selections } : {}),
    };
  });

  const totals = flattenTotals(detail.totals);
  const itemsSum = items.reduce(
    (sum, item) => sum + (item.unitPrice + (item.selections ?? []).reduce((acc, selection) => acc + selection.priceDelta, 0)) * item.quantity,
    0,
  );
  const subtotal = rappiAmount(totals.total_products) || Math.round(itemsSum * 100) / 100;
  const deliveryFee = rappiAmount(nested(totals, 'charges', 'shipping') ?? totals.shipping);
  const discount = rappiAmount(totals.total_discounts);
  const total = rappiAmount(totals.total_order) || Math.max(0, Math.round((subtotal + deliveryFee - discount) * 100) / 100);

  if (!detail.order_id) console.warn('[rappi-integration] pedido sem order_id no payload.');

  return {
    customerId,
    restaurantId,
    items,
    orderType: detail.delivery_method === 'pickup' ? 'pickup' : 'delivery',
    source: 'rappi',
    rappiOrderId: String(detail.order_id ?? ''),
    rappiStoreId: payload.store?.internal_id !== undefined ? String(payload.store.internal_id) : undefined,
    deliveryAddress: detail.delivery_method === 'pickup' ? undefined : buildRappiDeliveryAddress(detail.delivery_information),
    notes: detail.instructions,
    subtotal,
    deliveryFee,
    discount,
    total,
    // Pago pela Rappi antes de repassar (Q-9 pode mudar isso para `marketplace` com pagamento na entrega).
    paymentMethod: 'creditCardOnline',
  };
}
