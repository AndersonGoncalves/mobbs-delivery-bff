import type { ICustomer } from './entities/customer.entity';
import {
  canSeeCustomerData,
  customerForOrderView,
  hasOrderPlacedByCustomer,
  isOrderPlacedByCustomer,
} from './customer-restaurant-link';

// specs/0361 REQ-13 — só pedido feito pelo próprio cliente (app) libera os dados do cadastro.
describe('customer-restaurant-link (specs/0361 REQ-13)', () => {
  const otherStoreCustomer: ICustomer = {
    id: 'firebase-uid-1',
    name: 'Nome Real',
    email: 'real@cliente.com',
    phone: '5585999990000',
    document: '11144477735',
    createdByRestaurantId: 'r-outra',
    linkedRestaurantNames: { 'r-1': 'Nome digitado' },
  };

  it('pedido do app (sem source, sem operatorId, fora de mesa) é do próprio cliente', () => {
    expect(isOrderPlacedByCustomer({ orderType: 'delivery' })).toBe(true);
    expect(isOrderPlacedByCustomer({ orderType: 'pickup', source: undefined, operatorId: undefined })).toBe(true);
  });

  it.each([
    ['PDV web', { source: 'operador-web' as const, operatorId: 'op-1', orderType: 'delivery' as const }],
    ['extensão', { source: 'operador-extensao' as const, operatorId: 'op-1', orderType: 'pickup' as const }],
    ['mesa aberta pelo garçom/retaguarda (sem source)', { orderType: 'table' as const }],
    ['comanda', { source: 'comanda' as const, orderType: 'table' as const }],
    ['totem', { source: 'totem' as const, orderType: 'pickup' as const }],
    ['iFood', { source: 'ifood' as const, orderType: 'delivery' as const }],
    ['99Food', { source: '99food' as const, orderType: 'delivery' as const }],
    ['Keeta', { source: 'keeta' as const, orderType: 'delivery' as const }],
    ['Rappi', { source: 'rappi' as const, orderType: 'delivery' as const }],
    ['qualquer pedido com operatorId', { operatorId: 'op-1', orderType: 'delivery' as const }],
  ])('%s não conta como pedido do próprio cliente', (_label, order) => {
    expect(isOrderPlacedByCustomer(order)).toBe(false);
  });

  it('venda no PDV com o telefone de cliente de outra loja não libera os dados', () => {
    const pdvSale = { source: 'operador-web' as const, operatorId: 'op-1', orderType: 'delivery' as const };
    expect(canSeeCustomerData(otherStoreCustomer, 'r-1', hasOrderPlacedByCustomer([pdvSale]))).toBe(false);
  });

  it('pedido do próprio cliente pelo app libera os dados', () => {
    expect(canSeeCustomerData(otherStoreCustomer, 'r-1', hasOrderPlacedByCustomer([{ orderType: 'delivery' }]))).toBe(true);
  });

  it('customerForOrderView: na venda lançada pela loja, só o nome digitado, sem CPF/e-mail', () => {
    const view = customerForOrderView(otherStoreCustomer, { restaurantId: 'r-1', source: 'operador-web', operatorId: 'op-1', orderType: 'delivery' });
    expect(view).toMatchObject({ name: 'Nome digitado', document: undefined, email: '' });
    expect(customerForOrderView({ ...otherStoreCustomer, linkedRestaurantNames: undefined }, { restaurantId: 'r-1', source: 'ifood', orderType: 'delivery' }).name).toBe('Cliente vinculado');
  });

  it('customerForOrderView: no pedido feito pelo cliente, ou cadastro da própria loja, o cadastro inteiro', () => {
    expect(customerForOrderView(otherStoreCustomer, { restaurantId: 'r-1', orderType: 'delivery' })).toBe(otherStoreCustomer);
    expect(customerForOrderView(otherStoreCustomer, { restaurantId: 'r-outra', source: 'operador-web', operatorId: 'op-1', orderType: 'delivery' })).toBe(otherStoreCustomer);
  });
});
