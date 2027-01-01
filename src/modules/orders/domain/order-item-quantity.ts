import { BadRequestError } from 'restify-errors';

import { IProduct } from '../../catalog/domain/entities/product.entity';
import { IOrderItem } from './entities/order.entity';

/** specs/0379 REQ-11 — limites de uma pesagem (prato de self-service). */
export const MIN_WEIGHED_KG = 0.001;
export const MAX_WEIGHED_KG = 50;

function roundKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * specs/0379 REQ-11 — quantidade decimal só para produto vendido por peso. Item por unidade continua inteiro (≥ 1);
 * item por peso vai de 0,001 a 50 kg. `allowWeighed: false` (app do cliente e totem) recusa produto por peso, que
 * nem aparece nesses cardápios (D7). Produto ausente do mapa fica para a conferência de preço, que já o recusa.
 */
export function assertOrderItemQuantities(
  items: IOrderItem[],
  productsById: Map<string, IProduct>,
  options: { allowWeighed: boolean },
): void {
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) continue;
    if (product.soldByWeight) {
      if (!options.allowWeighed) {
        throw new BadRequestError(`${product.name} é vendido por peso e só pode ser vendido no PDV`);
      }
      const weight = item.weighedKg ?? item.quantity;
      if (weight < MIN_WEIGHED_KG || weight > MAX_WEIGHED_KG || item.quantity > MAX_WEIGHED_KG) {
        throw new BadRequestError(`${product.name}: peso deve ser de 0,001 a 50 kg`);
      }
      continue;
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new BadRequestError(`${product.name}: quantidade deve ser um número inteiro`);
    }
  }
}

/**
 * specs/0379 REQ-12/D8 — item como será gravado, no que diz respeito ao peso. Produto por peso: copia
 * `soldByWeight` e `unit: 'KG'`, cobra pelo menos `minimumChargeKg` (o peso real fica em `weighedKg`) e guarda a
 * origem do peso. Produto por unidade: descarta `weighedKg`/`weightSource` que o client tenha mandado.
 */
export function applyOrderItemWeight(item: IOrderItem, product: IProduct): IOrderItem {
  const { weighedKg, weightSource, ...rest } = item;
  delete rest.soldByWeight;
  delete rest.unit;
  if (!product.soldByWeight) return rest;
  const weight = roundKg(weighedKg ?? item.quantity);
  const charged = roundKg(Math.max(weight, product.minimumChargeKg ?? 0));
  return {
    ...rest,
    quantity: charged,
    soldByWeight: true,
    unit: 'KG',
    ...(weight < charged ? { weighedKg: weight } : {}),
    ...(weightSource ? { weightSource } : {}),
  };
}
