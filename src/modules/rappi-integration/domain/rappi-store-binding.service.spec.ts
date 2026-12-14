import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiAuthService } from '../infra/rappi-auth.service';
import type { RappiClient } from '../infra/rappi-client';
import { RappiBindingError, RappiStoreBindingService } from './rappi-store-binding.service';

function setup(overrides: { configured?: boolean; owner?: unknown; current?: unknown; stores?: unknown[] } = {}) {
  const restaurantRepository = {
    findByRappiStoreId: jest.fn().mockResolvedValue(overrides.owner ?? null),
    findById: jest.fn().mockResolvedValue(overrides.current ?? { id: 'r-1' }),
    saveRappiBinding: jest.fn().mockResolvedValue({ id: 'r-1', rappiStoreId: '900', rappiStoreName: 'Loja Centro' }),
    disconnectRappi: jest.fn().mockResolvedValue({ id: 'r-1' }),
  };
  const client = {
    listStores: jest.fn().mockResolvedValue(overrides.stores ?? [{ integrationId: '11', rappiId: '900', name: 'Loja Centro' }]),
    addStoresToWebhook: jest.fn().mockResolvedValue(undefined),
    removeStoresFromWebhook: jest.fn().mockResolvedValue(undefined),
  };
  const authService = {
    isConfigured: jest.fn().mockReturnValue(overrides.configured ?? true),
    withToken: jest.fn((call: (token: string) => unknown) => call('tok')),
  };
  const service = new RappiStoreBindingService(
    restaurantRepository as unknown as IRestaurantRepository,
    authService as unknown as RappiAuthService,
    client as unknown as RappiClient,
  );
  return { service, restaurantRepository, client };
}

describe('RappiStoreBindingService (specs/0308-integracao-rappi REQ-2/REQ-3)', () => {
  it('AC-2: Store ID da integração grava o vínculo com o nome da loja e entra nos 4 webhooks', async () => {
    const { service, restaurantRepository, client } = setup();
    await service.bind('r-1', ' 900 ');
    expect(restaurantRepository.saveRappiBinding).toHaveBeenCalledWith('r-1', { storeId: '900', storeName: 'Loja Centro' });
    expect(client.addStoresToWebhook).toHaveBeenCalledTimes(4);
    expect(client.addStoresToWebhook).toHaveBeenCalledWith('tok', 'NEW_ORDER', ['900']);
  });

  it('aceita também o integrationId (Q-4)', async () => {
    const { service, restaurantRepository } = setup();
    await service.bind('r-1', '11');
    expect(restaurantRepository.saveRappiBinding).toHaveBeenCalledWith('r-1', { storeId: '11', storeName: 'Loja Centro' });
  });

  it('AC-2: sem credencial ou com Store ID de fora, nada é gravado', async () => {
    const missing = setup({ configured: false });
    await expect(missing.service.bind('r-1', '900')).rejects.toMatchObject({ kind: 'not-configured' });
    expect(missing.restaurantRepository.saveRappiBinding).not.toHaveBeenCalled();

    const outside = setup();
    await expect(outside.service.bind('r-1', '123')).rejects.toBeInstanceOf(RappiBindingError);
    expect(outside.restaurantRepository.saveRappiBinding).not.toHaveBeenCalled();
  });

  it('Store ID já vinculado a outro restaurante é recusado', async () => {
    const { service, restaurantRepository } = setup({ owner: { id: 'r-2' } });
    await expect(service.bind('r-1', '900')).rejects.toMatchObject({ kind: 'store-taken' });
    expect(restaurantRepository.saveRappiBinding).not.toHaveBeenCalled();
  });

  it('desvincular tira a loja dos webhooks e apaga o vínculo; falha no webhook só loga', async () => {
    const { service, restaurantRepository, client } = setup({ current: { id: 'r-1', rappiStoreId: '900' } });
    client.removeStoresFromWebhook.mockRejectedValueOnce(new Error('fora do ar'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await service.unbind('r-1');
    expect(client.removeStoresFromWebhook).toHaveBeenCalledTimes(4);
    expect(restaurantRepository.disconnectRappi).toHaveBeenCalledWith('r-1');
  });
});
