import { IProduct } from '../../catalog/domain/entities/product.entity';
import { IOrderItem } from './entities/order.entity';
import { assertOrderItemsAvailable } from './unavailable-order-items';

const item = (productId: string) => ({ id: `i-${productId}`, productId, productName: productId, quantity: 1, unitPrice: 10 }) as IOrderItem;
const products = (...list: Array<[string, boolean]>) =>
  new Map(list.map(([id, isAvailable]) => [id, { id, name: `Produto ${id}`, isAvailable } as IProduct]));

describe('assertOrderItemsAvailable (QA B13)', () => {
  it('aceita quando todos estão disponíveis', () => {
    expect(() => assertOrderItemsAvailable([item('a')], products(['a', true]))).not.toThrow();
  });

  it('recusa dizendo qual produto, sem repetir o mesmo produto', () => {
    expect(() => assertOrderItemsAvailable([item('a'), item('a')], products(['a', false]))).toThrow(
      'Produto a não está mais disponível. Remova do pedido para continuar.',
    );
  });

  it('lista todos os indisponíveis', () => {
    expect(() => assertOrderItemsAvailable([item('a'), item('b'), item('c')], products(['a', false], ['b', true], ['c', false]))).toThrow(
      'Estes produtos não estão mais disponíveis: Produto a, Produto c. Remova do pedido para continuar.',
    );
  });

  // specs/0287 AC-6 — app respeita "Cardápio de delivery"; totem respeita "Cardápio do salão".
  it('specs/0287 AC-6: recusa no canal em que o produto está escondido, e só nele', () => {
    const hidden = new Map([
      ['d', { id: 'd', name: 'Só salão', isAvailable: true, showInDeliveryMenu: false, showInTableMenu: true } as IProduct],
      ['s', { id: 's', name: 'Só delivery', isAvailable: true, showInDeliveryMenu: true, showInTableMenu: false } as IProduct],
    ]);
    expect(() => assertOrderItemsAvailable([item('d')], hidden, 'delivery')).toThrow('Só salão não está mais disponível. Remova do pedido para continuar.');
    expect(() => assertOrderItemsAvailable([item('d')], hidden, 'salao')).not.toThrow();
    expect(() => assertOrderItemsAvailable([item('s')], hidden, 'salao')).toThrow('Só delivery não está mais disponível. Remova do pedido para continuar.');
    expect(() => assertOrderItemsAvailable([item('s')], hidden, 'delivery')).not.toThrow();
  });
});
