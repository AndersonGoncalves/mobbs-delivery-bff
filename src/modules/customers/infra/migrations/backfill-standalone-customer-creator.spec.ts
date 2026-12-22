import { OrderModel } from '../../../orders/infra/models/order.mongoose.model';
import { CustomerModel } from '../models/customer.mongoose.model';
import { backfillStandaloneCustomerCreator } from './backfill-standalone-customer-creator';

// specs/0361 REQ-13 — avulso antigo ganha a loja do primeiro pedido como dona do cadastro.
describe('backfillStandaloneCustomerCreator (specs/0361 REQ-13)', () => {
  afterEach(() => jest.restoreAllMocks());

  const lean = <T>(value: T) => ({ lean: () => Promise.resolve(value) }) as never;

  it('preenche createdByRestaurantId com a loja do primeiro pedido, só onde ainda falta', async () => {
    const find = jest.spyOn(CustomerModel, 'find').mockReturnValue(lean([{ _id: 'totem_a' }, { _id: 'totem_b' }]));
    const aggregate = jest.spyOn(OrderModel, 'aggregate').mockResolvedValue([{ _id: 'totem_a', restaurantId: 'r-1' }] as never);
    const bulkWrite = jest.spyOn(CustomerModel, 'bulkWrite').mockResolvedValue({ modifiedCount: 1 } as never);

    await expect(backfillStandaloneCustomerCreator()).resolves.toBe(1);

    expect(find).toHaveBeenCalledWith({ _id: { $regex: /^totem_/ }, createdByRestaurantId: { $exists: false } }, { _id: 1 });
    const pipeline = aggregate.mock.calls[0][0] as unknown as Array<Record<string, unknown>>;
    expect(pipeline[0]).toEqual({ $match: { customerId: { $in: ['totem_a', 'totem_b'] } } });
    expect(pipeline[1]).toEqual({ $sort: { createdAt: 1 } });
    expect(bulkWrite).toHaveBeenCalledWith([
      { updateOne: { filter: { _id: 'totem_a', createdByRestaurantId: { $exists: false } }, update: { $set: { createdByRestaurantId: 'r-1' } } } },
    ]);
  });

  it('sem pendentes não consulta pedidos nem grava nada', async () => {
    jest.spyOn(CustomerModel, 'find').mockReturnValue(lean([]));
    const aggregate = jest.spyOn(OrderModel, 'aggregate');
    const bulkWrite = jest.spyOn(CustomerModel, 'bulkWrite');

    await expect(backfillStandaloneCustomerCreator()).resolves.toBe(0);

    expect(aggregate).not.toHaveBeenCalled();
    expect(bulkWrite).not.toHaveBeenCalled();
  });
});
