import { IntegrationHealthWorker, IntegrationHealthChecks } from './integration-health-worker';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { MercadoPagoApiError } from '../../payments-mercadopago/infra/mercado-pago-client';
import { NinetyNineFoodApiError, NinetyNineFoodHttpError } from '../../ninety-nine-food-integration/infra/ninety-nine-food-client';
import { KeetaApiError } from '../../keeta-integration/infra/keeta-client';
import { RappiAuthError } from '../../rappi-integration/infra/rappi-client';

const NOW = new Date('2026-12-20T23:00:00.000Z');

function restaurant(overrides: Partial<IRestaurant> = {}): IRestaurant {
  return { id: 'r-1', name: 'Loja', slug: 'loja', isActive: true, businessHours: [], minimumOrderValue: 0, ...overrides } as IRestaurant;
}

function build(restaurants: IRestaurant[], checks: IntegrationHealthChecks) {
  const repository = {
    listAll: jest.fn().mockResolvedValue(restaurants),
    updateIntegrationHealth: jest.fn().mockResolvedValue(undefined),
    saveKeetaBinding: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<Pick<IRestaurantRepository, 'listAll' | 'updateIntegrationHealth' | 'saveKeetaBinding'>>;
  const worker = new IntegrationHealthWorker(repository, checks, () => NOW);
  return { worker, repository };
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

const at = NOW.toISOString();
const mp = { mercadoPagoAccessToken: 'tok', mercadoPagoTokenExpiresAt: '2027-06-01T00:00:00.000Z' };

describe('IntegrationHealthWorker (specs/0350 AC-1)', () => {
  it('Mercado Pago: sucesso = ok; 401 = sem permissão; 500 = erro só com o status; token vencido nem consulta', async () => {
    const getMe = jest.fn()
      .mockResolvedValueOnce({ id: 1 })
      .mockRejectedValueOnce(new MercadoPagoApiError('respondeu 401: corpo', 401))
      .mockRejectedValueOnce(new MercadoPagoApiError('respondeu 500: corpo', 500));
    const { worker, repository } = build([
      restaurant({ id: 'a', ...mp }),
      restaurant({ id: 'b', ...mp }),
      restaurant({ id: 'c', ...mp }),
      restaurant({ id: 'd', mercadoPagoAccessToken: 'tok', mercadoPagoTokenExpiresAt: '2026-12-01T00:00:00.000Z' }),
    ], { mercadoPago: { getMe } });

    await worker.run();

    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'mercadoPago', { status: 'ok', at });
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'mercadoPago', { status: 'sem-permissao', at });
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('c', 'mercadoPago', { status: 'erro', at, error: 'O Mercado Pago respondeu 500.' });
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('d', 'mercadoPago', { status: 'sem-permissao', at });
    expect(getMe).toHaveBeenCalledTimes(3);
  });

  it('99Food: erro de negócio = sem permissão; HTTP 502 = erro', async () => {
    const getAuthtokenForNewBinding = jest.fn()
      .mockRejectedValueOnce(new NinetyNineFoodApiError('errno 1001', 1001, '/v1/auth/authtoken/get'))
      .mockRejectedValueOnce(new NinetyNineFoodHttpError('HTTP 502', 502));
    const bound = { ninetyNineFoodAppShopId: 'shop', ninetyNineFoodAuthToken: 'tok' };
    const { worker, repository } = build([restaurant({ id: 'a', ...bound }), restaurant({ id: 'b', ...bound })], { ninetyNineFood: { getAuthtokenForNewBinding } });

    await worker.run();

    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'ninetyNineFood', { status: 'sem-permissao', at });
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'ninetyNineFood', { status: 'erro', at, error: 'A 99Food respondeu 502.' });
  });

  it('Keeta: loja fora da lista = sem permissão; erro de negócio na renovação = sem permissão', async () => {
    const keeta = {
      ensureFreshAccessToken: jest.fn()
        .mockResolvedValueOnce({ accessToken: 'tok' })
        .mockRejectedValueOnce(new KeetaApiError('code 401002', undefined, 401002)),
      getAuthorizedShops: jest.fn().mockResolvedValue({ shops: [{ id: 'outra' }] }),
    };
    const bound = { keetaShopId: 'shop-1', keetaAccessToken: 'a', keetaRefreshToken: 'r' };
    const { worker, repository } = build([restaurant({ id: 'a', ...bound }), restaurant({ id: 'b', ...bound })], { keeta });

    await worker.run();

    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'keeta', { status: 'sem-permissao', at });
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'keeta', { status: 'sem-permissao', at });
  });

  it('Rappi: loja na lista = ok, fora = sem permissão; switch desligado não verifica; falha da credencial = erro em todas', async () => {
    const stores = jest.fn().mockResolvedValue([{ rappiId: '111' }]);
    const r1 = restaurant({ id: 'a', rappiStoreId: '111' });
    const r2 = restaurant({ id: 'b', rappiStoreId: '222' });
    const first = build([r1, r2], { rappi: { isEnabled: async () => true, listStores: stores } });
    await first.worker.run();
    expect(first.repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'rappi', { status: 'ok', at });
    expect(first.repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'rappi', { status: 'sem-permissao', at });

    const off = build([r1], { rappi: { isEnabled: async () => false, listStores: stores } });
    await off.worker.run();
    expect(off.repository.updateIntegrationHealth).not.toHaveBeenCalled();

    const failing = build([r1, r2], { rappi: { isEnabled: async () => true, listStores: jest.fn().mockRejectedValue(new RappiAuthError(401, 'x')) } });
    await failing.worker.run();
    expect(failing.repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'rappi', { status: 'erro', at, error: 'A Rappi respondeu 401.' });
    expect(failing.repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'rappi', { status: 'erro', at, error: 'A Rappi respondeu 401.' });
  });

  it('situação igual à gravada não grava; integração não configurada não é verificada', async () => {
    const getMe = jest.fn().mockResolvedValue({ id: 1 });
    const { worker, repository } = build([
      restaurant({ id: 'a', ...mp, integrationHealth: { mercadoPago: { status: 'ok', at: '2026-12-20T20:00:00.000Z' } }, ninetyNineFoodAppShopId: 's', ninetyNineFoodAuthToken: 't' }),
    ], { mercadoPago: { getMe } });

    await worker.run();

    expect(getMe).toHaveBeenCalled();
    expect(repository.updateIntegrationHealth).not.toHaveBeenCalled();
  });

  it('falha ao gravar uma loja não impede as outras', async () => {
    const getMe = jest.fn().mockResolvedValue({ id: 1 });
    const { worker, repository } = build([restaurant({ id: 'a', ...mp }), restaurant({ id: 'b', ...mp })], { mercadoPago: { getMe } });
    repository.updateIntegrationHealth.mockRejectedValueOnce(new Error('mongo fora'));

    await worker.run();

    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('b', 'mercadoPago', { status: 'ok', at });
  });
});

describe('IntegrationHealthWorker — Keeta renovada (specs/0350 AC-2)', () => {
  it('persiste o par novo e grava a situação mesmo sem mudança', async () => {
    const refreshed = { accessToken: 'novo', refreshToken: 'r2', tokenExpiresAt: '2027-03-01T00:00:00.000Z' };
    const keeta = {
      ensureFreshAccessToken: jest.fn().mockResolvedValue({ accessToken: 'novo', refreshed }),
      getAuthorizedShops: jest.fn().mockResolvedValue({ shops: [{ id: 'shop-1' }] }),
    };
    const { worker, repository } = build([
      restaurant({ id: 'a', keetaShopId: 'shop-1', keetaBrandId: 'b-1', keetaAccessToken: 'velho', keetaRefreshToken: 'r1', integrationHealth: { keeta: { status: 'ok', at: 'x' } } }),
    ], { keeta });

    await worker.run();

    expect(repository.saveKeetaBinding).toHaveBeenCalledWith('a', { shopId: 'shop-1', brandId: 'b-1', ...refreshed });
    expect(keeta.getAuthorizedShops).toHaveBeenCalledWith('novo');
    expect(repository.updateIntegrationHealth).toHaveBeenCalledWith('a', 'keeta', { status: 'ok', at });
  });
});
