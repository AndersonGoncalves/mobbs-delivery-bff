import { IOrder } from './entities/order.entity';
import { buildScheduledProductionSummary } from './scheduled-production-summary';

function order(orderNumber: number, status: IOrder['status'], scheduledFor: string, items: Partial<IOrder['items'][number]>[], customerName?: string) {
  return {
    id: `o-${orderNumber}`,
    orderNumber,
    status,
    orderType: 'delivery',
    scheduledFor,
    items: items.map((item, index) => ({ id: `i-${index}`, productId: 'p', unitPrice: 10, quantity: 1, productName: 'X', ...item })),
    ...(customerName ? { customer: { name: customerName } } : {}),
  } as IOrder & { customer?: { name: string } };
}

describe('buildScheduledProductionSummary (specs/0360 REQ-27, AC-17)', () => {
  it('soma itens dos confirmados, lista por horário e conta os que aguardam confirmação', () => {
    const summary = buildScheduledProductionSummary('2026-12-23', [
      order(12, 'confirmado', '2026-12-23T16:00:00.000Z', [{ productName: 'Marmita de frango', quantity: 2, notes: 'sem cebola' }], 'Ana'),
      order(10, 'confirmado', '2026-12-23T15:00:00.000Z', [
        { productName: 'Marmita de frango', quantity: 3 },
        { productName: 'Refrigerante', quantity: 1, selections: [{ groupName: 'Sabor', optionName: 'Cola', priceDelta: 0 }] },
      ]),
      order(11, 'aguardandoConfirmacao', '2026-12-23T15:00:00.000Z', [{ productName: 'Marmita de frango', quantity: 9 }]),
      order(13, 'cancelado', '2026-12-23T15:00:00.000Z', [{ productName: 'Marmita de frango', quantity: 9 }]),
    ]);

    expect(summary.items).toEqual([
      { name: 'Marmita de frango', additionals: [], quantity: 5, notes: ['sem cebola (#12)'] },
      { name: 'Refrigerante', additionals: ['Sabor: Cola'], quantity: 1, notes: [] },
    ]);
    expect(summary.orders.map((entry) => [entry.orderNumber, entry.time])).toEqual([[10, '12:00'], [12, '13:00']]);
    expect(summary.orders[1].customerName).toBe('Ana');
    expect(summary.awaitingConfirmation).toBe(1);
  });
});
