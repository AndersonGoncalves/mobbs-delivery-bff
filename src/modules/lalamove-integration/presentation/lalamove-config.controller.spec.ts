import type { Request, Response, Server } from 'restify';

import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { ILalamoveConfig } from '../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import { LalamoveApiError, LalamoveClient } from '../infra/lalamove-client';
import { LalamoveConfigController, findCity } from './lalamove-config.controller';

type RouteHandler = (req: Partial<Request> & { restaurantId?: string }, res: Response) => Promise<void>;

const CITIES = [
  { locode: 'BR SAO', name: 'São Paulo', services: [{ key: 'LALAGO', description: 'Moto' }, { key: 'CAR', description: 'Carro' }] },
];

function savedConfig(overrides: Partial<ILalamoveConfig> = {}): ILalamoveConfig {
  return {
    restaurantId: 'r-1', apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO', environment: 'sandbox',
    pickup: { address: 'Rua X, 1', lat: -23.5, lng: -46.6 }, serviceType: 'LALAGO', city: 'São Paulo', cityServed: true,
    webhookRegistered: true, createdAt: '', updatedAt: '', ...overrides,
  };
}

function setup(options: { enabled?: boolean; existing?: ILalamoveConfig | null; cities?: jest.Mock; allowProduction?: boolean; restaurantCity?: string } = {}) {
  const routes: Record<string, RouteHandler[]> = {};
  const register = (method: string) => (path: string, ...handlers: RouteHandler[]) => { routes[`${method} ${path}`] = handlers; };
  const repository = {
    findByRestaurantId: jest.fn().mockResolvedValue(options.existing ?? null),
    upsert: jest.fn().mockImplementation(async (restaurantId, input) => ({ restaurantId, createdAt: '', updatedAt: '', ...input })),
    delete: jest.fn(),
  };
  const client = { getCities: options.cities ?? jest.fn().mockResolvedValue(CITIES), setWebhook: jest.fn().mockResolvedValue(undefined) };
  const geocoding = { geocode: jest.fn().mockResolvedValue({ lat: -23.55, lng: -46.63 }) };
  new LalamoveConfigController(
    repository as unknown as ILalamoveConfigRepository,
    { findById: jest.fn().mockResolvedValue({ id: 'r-1', address: { street: 'Rua X', number: '1', neighborhood: 'Centro', city: options.restaurantCity ?? 'sao paulo', state: 'SP', zipCode: '01000000' } }) } as unknown as IRestaurantRepository,
    { isLalamoveIntegrationEnabled: jest.fn().mockResolvedValue(options.enabled ?? true) } as unknown as IPlatformConfigRepository,
    geocoding,
    client as unknown as LalamoveClient,
    jest.fn(),
    options.allowProduction ?? true,
  ).initializeRoutes({ get: register('GET'), put: register('PUT'), del: register('DEL') } as unknown as Server);

  async function call(route: string, body: unknown = {}) {
    const json = jest.fn();
    for (const handler of routes[route].slice(3)) await handler({ body, restaurantId: 'r-1' }, { json, send: jest.fn() } as unknown as Response);
    return json;
  }
  return { call, repository, client, geocoding };
}

describe('LalamoveConfigController (specs/0307-integracao-lalamove)', () => {
  it('acha a cidade sem acento e sem caixa', () => {
    expect(findCity(CITIES, 'SAO PAULO')?.locode).toBe('BR SAO');
    expect(findCity(CITIES, 'Campinas')).toBeUndefined();
  });

  // specs/0307 T023 — ao conectar, a moto vem marcada mesmo que a Lalamove liste outro veículo antes.
  it('T023: sem veículo escolhido, conecta com LALAGO mesmo quando a cidade lista CAR primeiro', async () => {
    const cities = jest.fn().mockResolvedValue([{ locode: 'BR FOR', name: 'Fortaleza', services: [{ key: 'CAR' }, { key: 'HATCHBACK' }, { key: 'LALAGO' }] }]);
    const { call, repository } = setup({ cities, restaurantCity: 'Fortaleza' });
    await call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO' });
    expect(repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ serviceType: 'LALAGO', city: 'Fortaleza' }));
  });

  it('T023: cidade sem moto conecta com o 1º veículo da lista', async () => {
    const cities = jest.fn().mockResolvedValue([{ locode: 'BR FOR', name: 'Fortaleza', services: [{ key: 'CAR' }, { key: 'UV_FIORINO' }] }]);
    const { call, repository } = setup({ cities, restaurantCity: 'Fortaleza' });
    await call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO' });
    expect(repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ serviceType: 'CAR' }));
  });

  it('AC-1: credenciais válidas salvam, geocodificam a coleta, escolhem o veículo e registram o webhook', async () => {
    const { call, repository, client } = setup();
    const json = await call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO' });
    expect(client.setWebhook).toHaveBeenCalledWith({ apiKey: 'pk_test_1', apiSecret: 'sk_test_SEGREDO' }, expect.stringMatching(/\/webhooks\/lalamove$/));
    expect(repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ environment: 'sandbox', serviceType: 'LALAGO', city: 'São Paulo', cityServed: true, webhookRegistered: true }));
    const body = json.mock.calls[0][1];
    expect(body).toMatchObject({ connected: true, environment: 'sandbox', cityServed: true });
  });

  it('AC-12: a resposta nunca traz o secret', async () => {
    const { call } = setup({ existing: savedConfig() });
    const json = await call('GET /restaurants/me/lalamove-config');
    expect(JSON.stringify(json.mock.calls[0][1])).not.toContain('SEGREDO');
  });

  it('AC-2: credencial recusada não salva', async () => {
    const { call, repository } = setup({ cities: jest.fn().mockRejectedValue(new LalamoveApiError('x', 401)) });
    await expect(call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 'errado' })).rejects.toMatchObject({ statusCode: 400 });
    expect(repository.upsert).not.toHaveBeenCalled();
  });

  it('AC-2: cidade fora da lista salva com aviso (cityServed false)', async () => {
    const { call, repository } = setup({ restaurantCity: 'Campinas' });
    await call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 's' });
    expect(repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ cityServed: false, city: 'Campinas' }));
  });

  it('AC-13: pk_prod vira "production"; chave sem prefixo e pk_prod em hml são recusadas', async () => {
    const prod = setup();
    await prod.call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_prod_1', apiSecret: 's' });
    expect(prod.repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ environment: 'production' }));
    await expect(setup().call('PUT /restaurants/me/lalamove-config', { apiKey: 'abc', apiSecret: 's' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(setup({ allowProduction: false }).call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_prod_1', apiSecret: 's' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('secret vazio ao editar mantém o salvo; webhook que falha salva com webhookRegistered false', async () => {
    const { call, repository, client } = setup({ existing: savedConfig() });
    client.setWebhook.mockRejectedValue(new Error('falhou'));
    await call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: '', serviceType: 'CAR' });
    expect(repository.upsert).toHaveBeenCalledWith('r-1', expect.objectContaining({ apiSecret: 'sk_test_SEGREDO', serviceType: 'CAR', webhookRegistered: false }));
  });

  it('veículo que a cidade não tem é recusado', async () => {
    await expect(setup().call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 's', serviceType: 'VAN' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('GET services devolve os veículos da cidade', async () => {
    const json = await setup({ existing: savedConfig() }).call('GET /restaurants/me/lalamove-config/services');
    expect(json).toHaveBeenCalledWith(200, { city: 'São Paulo', cityServed: true, services: [{ key: 'LALAGO', description: 'Moto' }, { key: 'CAR', description: 'Carro' }] });
  });

  it('AC-11: switch desligado — leitura devolve "não conectado" e a escrita é recusada', async () => {
    const off = setup({ enabled: false, existing: savedConfig() });
    expect(await off.call('GET /restaurants/me/lalamove-config')).toHaveBeenCalledWith(200, { connected: false });
    await expect(off.call('PUT /restaurants/me/lalamove-config', { apiKey: 'pk_test_1', apiSecret: 's' })).rejects.toMatchObject({ statusCode: 403 });
  });
});
