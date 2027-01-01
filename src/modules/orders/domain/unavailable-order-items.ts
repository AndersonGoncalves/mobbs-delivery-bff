import { ConflictError } from 'restify-errors';

import { IProduct } from '../../catalog/domain/entities/product.entity';
import { isProductOnSaleAt } from '../../catalog/domain/product-on-sale-at';
import { DayOfWeek } from '../../../shared/utils/day-of-week';
import { IOrderItem } from './entities/order.entity';

/**
 * specs/0005 REQ-10 (QA B13) — o produto pode ter sido desligado ("Disponível" na retaguarda) depois de
 * entrar na sacola. Só para pedido feito pelo próprio cliente (app e totem); `productsById` tem só
 * produtos do restaurante do pedido (ausente do mapa é tratado pela conferência de preço).
 */
export function assertOrderItemsAvailable(items: IOrderItem[], productsById: Map<string, IProduct>, channel?: 'delivery' | 'salao'): void {
  const names = new Set<string>();
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) continue;
    // specs/0287 REQ-7 — app (delivery/retirada) respeita "Cardápio de delivery"; totem respeita "Cardápio do salão".
    const hiddenInChannel =
      (channel === 'delivery' && product.showInDeliveryMenu === false) || (channel === 'salao' && product.showInTableMenu === false) ||
      // specs/0379 D7 — produto vendido por peso nunca é pedido pelo app nem pelo totem.
      (channel !== undefined && product.soldByWeight === true);
    if (product.isAvailable === false || hiddenInChannel) names.add(product.name);
  }
  if (names.size === 0) return;
  const list = [...names].join(', ');
  throw new ConflictError(
    names.size === 1
      ? `${list} não está mais disponível. Remova do pedido para continuar.`
      : `Estes produtos não estão mais disponíveis: ${list}. Remova do pedido para continuar.`,
  );
}

/**
 * specs/0365 REQ-8 — cada produto precisa estar à venda no horário do pedido: o agendado (`scheduledFor`) ou, sem
 * agendamento, agora. Antes só o app escondia o produto fora do dia; quem chamasse a API direto comprava.
 */
export function assertOrderItemsOnSaleAt(
  items: IOrderItem[],
  productsById: Map<string, IProduct>,
  categoryActiveDaysById: Map<string, DayOfWeek[] | undefined>,
  instant: Date,
): void {
  const names = new Set<string>();
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) continue;
    if (!isProductOnSaleAt(product, categoryActiveDaysById.get(product.menuCategoryId), instant)) names.add(product.name);
  }
  if (names.size === 0) return;
  const list = [...names].join(', ');
  throw new ConflictError(
    names.size === 1
      ? `${list} não é vendido nesse dia/horário. Remova do pedido para continuar.`
      : `Estes produtos não são vendidos nesse dia/horário: ${list}. Remova do pedido para continuar.`,
  );
}
