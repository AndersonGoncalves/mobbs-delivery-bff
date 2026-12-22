import { IProduct } from '../../catalog/domain/entities/product.entity';
import { IOrderItem } from './entities/order.entity';
import { assertOrderItemsOnSaleAt } from './unavailable-order-items';

const tuesdayLunch = new Date('2026-12-22T15:00:00.000Z'); // terça, 12:00 em Brasília

function product(id: string, name: string, overrides: Partial<IProduct> = {}): IProduct {
  return { id, name, menuCategoryId: 'c-1', ...overrides } as IProduct;
}

function item(productId: string): IOrderItem {
  return { id: `i-${productId}`, productId, productName: productId, quantity: 1, unitPrice: 20, selections: [] } as unknown as IOrderItem;
}

describe('assertOrderItemsOnSaleAt (specs/0365 REQ-8/AC-5)', () => {
  const products = new Map([
    ['frango', product('frango', 'Frango grelhado', { activeDays: ['monday'] })],
    ['peixe', product('peixe', 'Peixe assado', { activeDays: ['tuesday'] })],
    ['carne', product('carne', 'Carne de panela', { activeDays: ['wednesday'] })],
  ]);

  it('produto do dia passa', () => {
    expect(() => assertOrderItemsOnSaleAt([item('peixe')], products, new Map(), tuesdayLunch)).not.toThrow();
  });

  it('AC-5: produto fora do dia → 409 com o nome do produto', () => {
    expect(() => assertOrderItemsOnSaleAt([item('peixe'), item('frango')], products, new Map(), tuesdayLunch)).toThrow(
      expect.objectContaining({ statusCode: 409, message: 'Frango grelhado não é vendido nesse dia/horário. Remova do pedido para continuar.' }),
    );
  });

  it('vários fora do dia → lista todos', () => {
    expect(() => assertOrderItemsOnSaleAt([item('frango'), item('carne')], products, new Map(), tuesdayLunch)).toThrow(
      'Estes produtos não são vendidos nesse dia/horário: Frango grelhado, Carne de panela. Remova do pedido para continuar.',
    );
  });

  it('categoria fora do dia também recusa', () => {
    expect(() => assertOrderItemsOnSaleAt([item('peixe')], products, new Map([['c-1', ['monday' as const]]]), tuesdayLunch)).toThrow(/Peixe assado/);
  });
});
