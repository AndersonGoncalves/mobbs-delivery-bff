import { RestaurantModel } from '../models/restaurant.mongoose.model';
import { RestaurantMongooseRepository } from './restaurant.mongoose.repository';

describe('RestaurantMongooseRepository — situação das integrações (specs/0350)', () => {
  afterEach(() => jest.restoreAllMocks());

  function mockUpdate() {
    jest.spyOn(RestaurantModel, 'findById').mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1' }) } as never);
    return jest
      .spyOn(RestaurantModel, 'findByIdAndUpdate')
      .mockReturnValue({ lean: () => Promise.resolve({ _id: 'r-1', slug: 's', name: 'Loja', isActive: true, businessHours: [] }) } as never);
  }

  it('AC-3: vincular, renovar e desvincular apagam a situação da integração', async () => {
    const spy = mockUpdate();
    const repository = new RestaurantMongooseRepository();

    await repository.saveMercadoPagoTokens('r-1', { mercadoPagoAccessToken: 'a', mercadoPagoRefreshToken: 'r', mercadoPagoUserId: 'u', mercadoPagoTokenExpiresAt: 'x' });
    await repository.disconnectMercadoPago('r-1');
    await repository.saveNinetyNineFoodBinding('r-1', { appShopId: 's', authToken: 't', tokenExpiresAt: 'x' });
    await repository.disconnectNinetyNineFood('r-1');
    await repository.saveKeetaBinding('r-1', { shopId: 's', accessToken: 'a', refreshToken: 'r', tokenExpiresAt: 'x' });
    await repository.disconnectKeeta('r-1');
    await repository.saveRappiBinding('r-1', { storeId: '1', storeName: 'Loja' });
    await repository.disconnectRappi('r-1');

    const keys = ['mercadoPago', 'mercadoPago', 'ninetyNineFood', 'ninetyNineFood', 'keeta', 'keeta', 'rappi', 'rappi'];
    keys.forEach((key, index) => expect(spy.mock.calls[index][1]).toMatchObject({ $unset: { [`integrationHealth.${key}`]: 1 } }));
  });

  it('grava a situação de uma integração sem mexer nas outras', async () => {
    const spy = jest.spyOn(RestaurantModel, 'updateOne').mockResolvedValue({} as never) as unknown as jest.Mock;

    await new RestaurantMongooseRepository().updateIntegrationHealth('r-1', 'keeta', { status: 'sem-permissao', at: 'x' });

    expect(spy.mock.calls[0][1]).toEqual({ $set: { 'integrationHealth.keeta': { status: 'sem-permissao', at: 'x' } } });
  });
});
