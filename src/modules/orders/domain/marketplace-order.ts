import { IOrder, PaymentStatus } from './entities/order.entity';

/** Pedidos que chegam de marketplace (iFood, 99Food, Keeta, Rappi — specs/0308). */
const MARKETPLACE_SOURCES: ReadonlySet<NonNullable<IOrder['source']>> = new Set(['ifood', '99food', 'keeta', 'rappi']);

export function isMarketplaceOrder(order: Pick<IOrder, 'source'>): boolean {
  return order.source !== undefined && MARKETPLACE_SOURCES.has(order.source);
}

/**
 * specs/0090 T016 (achado de homologação 30/11/2026, pedido #19 da pizzaria) — situação inicial do
 * `Payment` criado junto com o pedido. Pedido de marketplace já chega pago pela própria plataforma
 * (nunca cobrado por nós): nasce `aprovado`. Antes nascia `pendente` como o cartão online do app, e a
 * retaguarda escondia "Confirmar" ("Cartão online — aguardando pagamento", specs/0226 REQ-A10).
 * Sem efeito em estorno: os fluxos de estorno só atuam com `provider` (Mercado Pago/Asaas), que o
 * pagamento de marketplace não tem.
 */
export function initialPaymentStatus(order: Pick<IOrder, 'source'>): PaymentStatus {
  return isMarketplaceOrder(order) ? 'aprovado' : 'pendente';
}
