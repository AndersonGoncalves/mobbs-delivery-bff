import type { IOrder } from '../../orders/domain/entities/order.entity';
import { isOrderPlacedByCustomer } from '../../customers/domain/customer-restaurant-link';

/**
 * specs/0361 REQ-17 (ajuste de 22/12/2026) — pedido que conta para os "10 pedidos entregues" da indicação: feito pelo
 * PRÓPRIO cliente logado (app/cardápio web, `POST /orders` com o uid dele). Reusa o critério de REQ-13
 * (`isOrderPlacedByCustomer`: sem `source` e sem `operatorId`) e ainda tira a mesa: o pedido de mesa aberto pelo garçom
 * também nasce sem `source`/`operatorId` (só a comanda grava `source: 'comanda'`). Não contam PDV, retaguarda,
 * extensão, mesa/comanda/garçom, totem nem marketplace (iFood, 99Food, Keeta, Rappi). Quem indicou também não conta
 * (filtrado à parte, por `customerId`).
 */
export function countsForReferralQualification(order: Pick<IOrder, 'source' | 'operatorId' | 'orderType'>): boolean {
  return isOrderPlacedByCustomer(order) && order.orderType !== 'table';
}

/** Filtro Mongo equivalente a `countsForReferralQualification` (`null` casa campo ausente ou nulo). */
export const REFERRAL_COUNTABLE_ORDER_FILTER = {
  source: null,
  operatorId: null,
  orderType: { $ne: 'table' },
} as const;
