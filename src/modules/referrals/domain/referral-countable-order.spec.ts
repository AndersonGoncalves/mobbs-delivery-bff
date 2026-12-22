import { countsForReferralQualification, REFERRAL_COUNTABLE_ORDER_FILTER } from './referral-countable-order';
import { OrderModel } from '../../orders/infra/models/order.mongoose.model';
import { countDeliveredOrdersFromOtherCustomers } from '../infra/services/referred-restaurant-activity.source';

describe('countsForReferralQualification (specs/0361 REQ-17, AC-14)', () => {
  it('pedido do app/cardápio feito pelo cliente logado conta (entrega e retirada)', () => {
    expect(countsForReferralQualification({ orderType: 'delivery' })).toBe(true);
    expect(countsForReferralQualification({ orderType: 'pickup' })).toBe(true);
  });

  it.each([
    ['PDV / retaguarda (operador)', { orderType: 'delivery', operatorId: 'op-1' }],
    ['lançado pela retaguarda web', { orderType: 'pickup', source: 'operador-web' }],
    ['extensão do PDV', { orderType: 'delivery', source: 'operador-extensao' }],
    ['comanda', { orderType: 'table', source: 'comanda' }],
    ['mesa aberta pelo garçom (sem source)', { orderType: 'table' }],
    ['totem', { orderType: 'pickup', source: 'totem' }],
    ['iFood', { orderType: 'delivery', source: 'ifood' }],
    ['99Food', { orderType: 'delivery', source: '99food' }],
    ['Keeta', { orderType: 'delivery', source: 'keeta' }],
    ['Rappi', { orderType: 'delivery', source: 'rappi' }],
  ] as const)('%s não conta', (_label, order) => {
    expect(countsForReferralQualification(order)).toBe(false);
  });

  it('a contagem no banco usa o mesmo critério e exclui quem indicou', async () => {
    const aggregate = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ orders: 3, customers: 2 }] as never);

    await expect(countDeliveredOrdersFromOtherCustomers('r-1', 'cu-indicador')).resolves.toEqual({ orders: 3, customers: 2 });

    const [pipeline] = aggregate.mock.calls[0] as unknown as [Array<{ $match?: Record<string, unknown> }>];
    expect(pipeline[0].$match).toEqual({
      restaurantId: 'r-1', status: 'entregue', customerId: { $ne: 'cu-indicador' }, source: null, operatorId: null, orderType: { $ne: 'table' },
    });
    expect(REFERRAL_COUNTABLE_ORDER_FILTER).toEqual({ source: null, operatorId: null, orderType: { $ne: 'table' } });
    aggregate.mockRestore();
  });
});
