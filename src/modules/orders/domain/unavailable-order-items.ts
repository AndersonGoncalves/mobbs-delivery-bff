import { ConflictError } from 'restify-errors';

import { IProduct } from '../../catalog/domain/entities/product.entity';
import { IOrderItem } from './entities/order.entity';

/**
 * specs/0005 REQ-10 (QA B13) — o produto pode ter sido desligado ("Disponível" na retaguarda) depois de
 * entrar na sacola. Só para pedido feito pelo próprio cliente (app e totem); `productsById` tem só
 * produtos do restaurante do pedido (ausente do mapa é tratado pela conferência de preço).
 */
export function assertOrderItemsAvailable(items: IOrderItem[], productsById: Map<string, IProduct>): void {
  const names = new Set<string>();
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (product?.isAvailable === false) names.add(product.name);
  }
  if (names.size === 0) return;
  const list = [...names].join(', ');
  throw new ConflictError(
    names.size === 1
      ? `${list} não está mais disponível. Remova do pedido para continuar.`
      : `Estes produtos não estão mais disponíveis: ${list}. Remova do pedido para continuar.`,
  );
}
