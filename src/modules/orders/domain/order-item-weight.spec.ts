import { IProduct } from '../../catalog/domain/entities/product.entity';
import { computeOrderPricing } from './compute-order-pricing';
import { IOrderItem } from './entities/order.entity';
import { countOrderItems, formatKg, orderItemQuantityPrefix, weighedItemDetailLines } from './format-order-item-quantity';
import { orderItemLineTotal } from './line-total';
import { applyOrderItemWeight, assertOrderItemQuantities } from './order-item-quantity';
import { findOrderItemPriceMismatches } from './validate-order-item-price';
import { resolveOrderItemFromCatalog } from './resolve-order-item-linked-products';

function product(overrides: Partial<IProduct> = {}): IProduct {
  return {
    id: 'kg-1',
    restaurantId: 'r-1',
    menuCategoryId: 'cat-1',
    name: 'Refeição por quilo',
    price: 59.9,
    isAvailable: true,
    additionalGroups: [],
    isFeatured: false,
    featuredOrder: 0,
    availableAsAdditional: false,
    unit: 'KG',
    soldByWeight: true,
    ...overrides,
  } as IProduct;
}

function item(overrides: Partial<IOrderItem> = {}): IOrderItem {
  return { id: 'i-1', productId: 'kg-1', productName: 'Refeição por quilo', quantity: 0.452, unitPrice: 59.9, ...overrides };
}

describe('specs/0379 — venda por peso no pedido', () => {
  it('AC-2/REQ-7: 0,452 kg × R$ 59,90 = R$ 27,07 (linha arredondada em centavos)', () => {
    expect(orderItemLineTotal(item())).toBe(27.07);
    expect(computeOrderPricing({ items: [item(), item({ id: 'i-2', quantity: 0.3 })], deliveryFee: 0, discount: 0, cashbackUsed: 0 }).subtotal).toBe(45.04);
  });

  it('REQ-7: item por unidade continua com o mesmo valor de antes', () => {
    expect(orderItemLineTotal({ unitPrice: 10.9, quantity: 3 })).toBe(32.7);
    expect(computeOrderPricing({ items: [{ unitPrice: 0.1, quantity: 1 }, { unitPrice: 0.2, quantity: 1 }], deliveryFee: 0, discount: 0, cashbackUsed: 0 }).subtotal).toBe(0.3);
  });

  it('AC-6/REQ-11: produto comum com 1,5 é recusado; produto por peso com 0,452 passa', () => {
    const common = product({ id: 'p-1', soldByWeight: undefined, unit: 'UN', name: 'Refrigerante' });
    const map = new Map([['p-1', common], ['kg-1', product()]]);
    expect(() => assertOrderItemQuantities([item({ productId: 'p-1', quantity: 1.5 })], map, { allowWeighed: true })).toThrow('quantidade deve ser um número inteiro');
    expect(() => assertOrderItemQuantities([item(), item({ productId: 'p-1', quantity: 2 })], map, { allowWeighed: true })).not.toThrow();
  });

  it('REQ-11: peso fora de 0,001 a 50 kg é recusado', () => {
    const map = new Map([['kg-1', product()]]);
    expect(() => assertOrderItemQuantities([item({ quantity: 50.5 })], map, { allowWeighed: true })).toThrow('0,001 a 50 kg');
  });

  it('D7/REQ-11: app e totem (allowWeighed false) recusam produto por peso', () => {
    expect(() => assertOrderItemQuantities([item()], new Map([['kg-1', product()]]), { allowWeighed: false })).toThrow('vendido por peso');
  });

  it('AC-7/REQ-11: preço do quilo diferente do cadastro é recusado pela conferência de preço', () => {
    expect(findOrderItemPriceMismatches([item({ unitPrice: 39.9 })], new Map([['kg-1', product()]]))).toHaveLength(1);
    expect(findOrderItemPriceMismatches([item()], new Map([['kg-1', product()]]))).toHaveLength(0);
  });

  it('REQ-12: item gravado copia soldByWeight e unit KG e guarda a origem do peso', () => {
    const resolved = resolveOrderItemFromCatalog(item({ weightSource: 'manual' }), product());
    expect(resolved).toMatchObject({ quantity: 0.452, soldByWeight: true, unit: 'KG', weightSource: 'manual' });
    expect(resolved.weighedKg).toBeUndefined();
  });

  it('REQ-12: item de produto por unidade descarta campos de peso mandados pelo client', () => {
    const resolved = applyOrderItemWeight(item({ productId: 'p-1', quantity: 2, weightSource: 'manual', weighedKg: 1, soldByWeight: true }), product({ soldByWeight: undefined, unit: 'UN' }));
    expect(resolved).toEqual({ id: 'i-1', productId: 'p-1', productName: 'Refeição por quilo', quantity: 2, unitPrice: 59.9 });
  });

  it('D8: pesagem menor que a cobrança mínima é cobrada pelo mínimo e guarda o peso real', () => {
    const resolved = applyOrderItemWeight(item({ quantity: 0.25 }), product({ minimumChargeKg: 0.3 }));
    expect(resolved).toMatchObject({ quantity: 0.3, weighedKg: 0.25 });
    expect(orderItemLineTotal(resolved)).toBe(17.97);
    expect(weighedItemDetailLines(resolved)).toEqual(['0,300 kg x R$59,90/kg', 'Peso 0,250 kg - cobrado minimo 0,300 kg']);
  });

  it('REQ-8: textos e contagem de itens', () => {
    expect(formatKg(0.452)).toBe('0,452');
    expect(orderItemQuantityPrefix({ quantity: 0.452, unitPrice: 59.9, soldByWeight: true })).toBe('0,452 kg');
    expect(orderItemQuantityPrefix({ quantity: 2, unitPrice: 5 })).toBe('2x');
    expect(countOrderItems([{ quantity: 0.452, unitPrice: 59.9, soldByWeight: true }, { quantity: 2, unitPrice: 5 }])).toBe(3);
  });
});
