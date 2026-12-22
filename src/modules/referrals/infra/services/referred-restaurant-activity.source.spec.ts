import { ReferredRestaurantActivitySource } from './referred-restaurant-activity.source';

function obligation(overrides: Record<string, unknown>) {
  return { id: 'o', restaurantId: 'r-1', kind: 'monthly', status: 'paid', amountCents: 9900, updatedAt: new Date('2026-12-01'), ...overrides };
}

describe('ReferredRestaurantActivitySource (specs/0361 REQ-17)', () => {
  it('só conta mensalidade/anuidade paga com valor; pega a 1ª; donos viram os e-mails de contato', async () => {
    const counter = jest.fn().mockResolvedValue({ orders: 7, customers: 5 });
    const source = new ReferredRestaurantActivitySource(
      { findById: jest.fn().mockResolvedValue({ id: 'r-1', phone: '11999999999', manualBlock: null, billing: { status: 'ok' } }) } as never,
      {
        findByRestaurantId: jest.fn().mockResolvedValue([
          obligation({ status: 'exempt', amountCents: 0 }),
          obligation({ kind: 'refund-difference', paidAt: new Date('2026-11-05') }),
          obligation({ status: 'pending' }),
          obligation({ paidAt: new Date('2026-12-10') }),
          obligation({ kind: 'annual-initial', paidAt: new Date('2026-11-20') }),
        ]),
      } as never,
      {
        listByRestaurant: jest.fn().mockResolvedValue([
          { role: 'dono', email: 'dono@x.com' },
          { role: 'gerente', email: 'gerente@x.com' },
        ]),
      } as never,
      counter,
    );

    const result = await source.get('r-1', 'cu-1');

    expect(counter).toHaveBeenCalledWith('r-1', 'cu-1');
    expect(result).toEqual({
      exists: true,
      active: true,
      firstPaidFeeAt: new Date('2026-11-20'),
      deliveredOrders: 7,
      distinctCustomers: 5,
      contact: { phone: '11999999999', emails: ['dono@x.com'] },
    });
  });

  it('loja com bloqueio manual não está ativa; loja inexistente devolve exists=false', async () => {
    const restaurantRepository = { findById: jest.fn().mockResolvedValueOnce({ id: 'r-1', manualBlock: { blockedAt: new Date(), blockedBy: 'a' } }).mockResolvedValueOnce(null) };
    const source = new ReferredRestaurantActivitySource(
      restaurantRepository as never,
      { findByRestaurantId: jest.fn().mockResolvedValue([]) } as never,
      { listByRestaurant: jest.fn().mockResolvedValue([]) } as never,
      jest.fn().mockResolvedValue({ orders: 0, customers: 0 }),
    );

    expect((await source.get('r-1', 'cu-1')).active).toBe(false);
    expect((await source.get('r-2', 'cu-1')).exists).toBe(false);
  });
});
