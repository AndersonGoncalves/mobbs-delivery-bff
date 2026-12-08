import { EncomendaCounterModel, EncomendaModel } from '../models/encomenda.mongoose.model';
import { EncomendaMongooseRepository } from './encomenda.mongoose.repository';

const item = { id: 'i-1', productId: 'p-1', productName: 'Bolo', quantity: 1, unitPrice: 80, selections: [] };
const input = { customerId: 'c-1', customerName: 'Maria', customerPhone: '5585999990000', pickupAt: '2026-12-12T18:00:00.000Z', items: [item] };
const doc = {
  _id: 'enc-1', restaurantId: 'r-1', number: 1, ...input, pickupAt: new Date(input.pickupAt), status: 'pendente',
  createdAt: new Date('2026-12-07T12:00:00Z'), updatedAt: new Date('2026-12-07T12:00:00Z'),
};

describe('EncomendaMongooseRepository (specs/0250-encomendas)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('AC-11: número vem do contador atômico do restaurante', async () => {
    const counter = jest.spyOn(EncomendaCounterModel, 'findByIdAndUpdate').mockResolvedValue({ seq: 2 } as never);
    const create = jest.spyOn(EncomendaModel, 'create').mockImplementation(async (data: unknown) => ({ toObject: () => ({ ...doc, ...(data as object), _id: 'enc-2' }) }) as never);

    const created = await new EncomendaMongooseRepository().create('r-1', input, 'op-1');

    expect(counter).toHaveBeenCalledWith('r-1', { $inc: { seq: 1 } }, { upsert: true, new: true });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 'r-1', number: 2, status: 'pendente', createdByOperatorId: 'op-1' }));
    expect(created).toMatchObject({ id: 'enc-2', number: 2, pickupAt: '2026-12-12T18:00:00.000Z' });
  });

  it('AC-4: lista ordenada pela retirada, filtrando a situação quando informada', async () => {
    const query = EncomendaModel.find({});
    jest.spyOn(query, 'lean').mockResolvedValue([doc]);
    const sort = jest.spyOn(query, 'sort');
    const find = jest.spyOn(EncomendaModel, 'find').mockReturnValue(query);

    await expect(new EncomendaMongooseRepository().listByRestaurant('r-1', 'pendente')).resolves.toEqual([expect.objectContaining({ id: 'enc-1' })]);
    expect(find).toHaveBeenCalledWith({ restaurantId: 'r-1', status: 'pendente' });
    expect(sort).toHaveBeenCalledWith({ pickupAt: 1 });
  });

  it('AC-6: alterar e cancelar só agem sobre encomenda pendente; alterar sem observação apaga a antiga', async () => {
    const query = EncomendaModel.findOneAndUpdate({}, {});
    jest.spyOn(query, 'lean').mockResolvedValue(null);
    const update = jest.spyOn(EncomendaModel, 'findOneAndUpdate').mockReturnValue(query);
    const repository = new EncomendaMongooseRepository();

    await expect(repository.updatePending('enc-1', input)).resolves.toBeNull();
    expect(update).toHaveBeenLastCalledWith(
      { _id: 'enc-1', status: 'pendente' },
      expect.objectContaining({ $unset: { notes: 1 } }),
      { new: true },
    );
    await expect(repository.cancelPending('enc-1')).resolves.toBeNull();
    expect(update).toHaveBeenLastCalledWith(
      { _id: 'enc-1', status: 'pendente' },
      { $set: { status: 'cancelada', cancelledAt: expect.any(Date) } },
      { new: true },
    );
  });

  it('AC-8: converter só muda encomenda pendente do mesmo restaurante e guarda o pedido', async () => {
    const updateOne = jest.spyOn(EncomendaModel, 'updateOne').mockResolvedValue({} as never);
    await new EncomendaMongooseRepository().markConverted('r-1', 'enc-1', { orderId: 'o-1', orderNumber: 42 });
    expect(updateOne).toHaveBeenCalledWith(
      { _id: 'enc-1', restaurantId: 'r-1', status: 'pendente' },
      { $set: { status: 'convertida', orderId: 'o-1', orderNumber: 42, convertedAt: expect.any(Date) } },
    );
  });
});
