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
});
