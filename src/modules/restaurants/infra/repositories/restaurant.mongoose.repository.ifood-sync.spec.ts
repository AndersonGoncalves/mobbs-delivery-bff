import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

const SYNC_FIELDS = { ifoodSyncStatus: 1, ifoodSyncStatusAt: 1, ifoodSyncError: 1 };

describe('RestaurantMongooseRepository — situação da conexão com o iFood (specs/0349)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockFindByIdAndUpdate() {
    return jest
      .spyOn(RestaurantModel, 'findByIdAndUpdate')
      .mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', slug: 's', name: 'Loja', isActive: true, businessHours: [] }) } as never);
  }

  it('AC-2: salvar o Merchant ID apaga a situação anterior (com e sem credenciais próprias)', async () => {
    const spy = mockFindByIdAndUpdate();
    const repository = new RestaurantMongooseRepository();

    await repository.saveIFoodCredentials('r-1', { ifoodMerchantId: 'm-1' });
    await repository.saveIFoodCredentials('r-1', { ifoodMerchantId: 'm-1', ifoodClientId: 'c', ifoodClientSecret: 's' });

    expect(spy.mock.calls[0][1]).toMatchObject({ $unset: SYNC_FIELDS });
    expect(spy.mock.calls[1][1]).toMatchObject({ $unset: SYNC_FIELDS });
  });

  it('AC-2: desvincular apaga a situação', async () => {
    const spy = mockFindByIdAndUpdate();

    await new RestaurantMongooseRepository().disconnectIFood('r-1');

    expect(spy.mock.calls[0][1]).toMatchObject({ $unset: SYNC_FIELDS });
  });

  it('AC-1: grava a situação; sem mensagem, remove a de erro anterior', async () => {
    const spy = jest.spyOn(RestaurantModel, 'updateOne').mockResolvedValue({} as never) as unknown as jest.Mock;
    const repository = new RestaurantMongooseRepository();

    await repository.updateIFoodSyncStatus('r-1', 'erro', 'O iFood respondeu 500.');
    await repository.updateIFoodSyncStatus('r-1', 'ok');

    expect(spy.mock.calls[0][1]).toMatchObject({ $set: { ifoodSyncStatus: 'erro', ifoodSyncError: 'O iFood respondeu 500.' } });
    expect(spy.mock.calls[1][1]).toMatchObject({ $set: { ifoodSyncStatus: 'ok' }, $unset: { ifoodSyncError: 1 } });
  });
});
