import type { OrderStatus } from '../../orders/domain/entities/order.entity';

/**
 * specs/0308-integracao-rappi REQ-7/REQ-9 — eventos da Rappi → status local, e os motivos de recusa
 * (`cancel_type`) aceitos pela Rappi com rótulo em português.
 */
export const RAPPI_CANCELLED_REASON = 'Cancelado na Rappi';

/** `ORDER_OTHER_EVENT.event` que mudam o status local; os demais só ficam no log. */
const OTHER_EVENT_STATUS: Record<string, OrderStatus> = {
  hand_to_domiciliary: 'saiuParaEntrega',
  close_order: 'entregue',
};

export type RappiStatusTarget = { status: OrderStatus; reason?: string } | null;

export function mapRappiWebhookEventToStatus(webhookEvent: string, event: string | undefined): RappiStatusTarget {
  if (webhookEvent === 'ORDER_EVENT_CANCEL') {
    return { status: 'cancelado', reason: event ? `${RAPPI_CANCELLED_REASON} (${event})` : RAPPI_CANCELLED_REASON };
  }
  if (webhookEvent === 'ORDER_OTHER_EVENT' && event && OTHER_EVENT_STATUS[event]) {
    return { status: OTHER_EVENT_STATUS[event] };
  }
  return null;
}

/** Eventos da lista `GET orders/{id}/events` (polling) que indicam cancelamento. */
export function isRappiCancelEvent(event: string | undefined): boolean {
  return Boolean(event && (event.startsWith('cancel') || event.startsWith('canceled')));
}

export const RAPPI_REJECT_TYPES = {
  ITEM_WRONG_PRICE: 'Preço de item errado',
  ITEM_NOT_FOUND: 'Item não encontrado',
  ITEM_OUT_OF_STOCK: 'Item em falta',
  ORDER_MISSING_INFORMATION: 'Faltam informações no pedido',
  ORDER_MISSING_ADDRESS_INFORMATION: 'Faltam informações do endereço',
  ORDER_TOTAL_INCORRECT: 'Total do pedido incorreto',
} as const;

export type RappiRejectType = keyof typeof RAPPI_REJECT_TYPES;

export const RAPPI_REJECT_TYPE_KEYS = Object.keys(RAPPI_REJECT_TYPES) as [RappiRejectType, ...RappiRejectType[]];
