import type { Request, Response, Server } from 'restify';

import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { RappiBindingError, RappiStoreBindingService } from '../domain/rappi-store-binding.service';
import { RappiOnboardingController } from './rappi-onboarding.controller';

type RouteHandler = (req: Partial<Request> & { restaurantId?: string }, res: Response) => Promise<void>;

function setup(overrides: { enabled?: boolean; bind?: jest.Mock } = {}) {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    put: (path: string, ...handlers: RouteHandler[]) => { routes[`PUT ${path}`] = handlers; },
    del: (path: string, ...handlers: RouteHandler[]) => { routes[`DEL ${path}`] = handlers; },
  } as unknown as Server;
  const bindingService = {
    bind: overrides.bind ?? jest.fn().mockResolvedValue({ id: 'r-1', rappiStoreId: '900', rappiStoreName: 'Loja', rappiConnectedAt: '2026-12-14T12:00:00.000Z' }),
    unbind: jest.fn().mockResolvedValue(undefined),
  };
  new RappiOnboardingController(
    bindingService as unknown as RappiStoreBindingService,
    { isRappiIntegrationEnabled: jest.fn().mockResolvedValue(overrides.enabled ?? true) } as unknown as IPlatformConfigRepository,
    jest.fn(),
  ).initializeRoutes(application);

  async function call(key: string, body?: unknown) {
    const json = jest.fn();
    const send = jest.fn();
    for (const handler of routes[key].slice(3)) await handler({ restaurantId: 'r-1', body } as never, { json, send } as unknown as Response);
    return { json, send };
  }
  return { call, bindingService };
}

describe('RappiOnboardingController (specs/0308-integracao-rappi REQ-2/REQ-3/REQ-13)', () => {
  it('AC-2: vincula o Store ID e devolve "conectado"', async () => {
    const { call, bindingService } = setup();
    const { json } = await call('PUT /restaurants/me/rappi/store', { storeId: '900' });
    expect(bindingService.bind).toHaveBeenCalledWith('r-1', '900');
    expect(json).toHaveBeenCalledWith(200, { connected: true, rappiStoreId: '900', rappiStoreName: 'Loja', rappiConnectedAt: '2026-12-14T12:00:00.000Z' });
  });

  it('AC-2: erro de vínculo vira 400/409 com a mensagem em português', async () => {
    const notFound = setup({ bind: jest.fn().mockRejectedValue(new RappiBindingError('store-not-found', 'Esse Store ID não está associado')) });
    await expect(notFound.call('PUT /restaurants/me/rappi/store', { storeId: '1' })).rejects.toMatchObject({ statusCode: 400, message: 'Esse Store ID não está associado' });

    const taken = setup({ bind: jest.fn().mockRejectedValue(new RappiBindingError('store-taken', 'já vinculado')) });
    await expect(taken.call('PUT /restaurants/me/rappi/store', { storeId: '1' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('AC-11: switch desligado recusa vincular (403); desvincular continua', async () => {
    const { call, bindingService } = setup({ enabled: false });
    await expect(call('PUT /restaurants/me/rappi/store', { storeId: '900' })).rejects.toMatchObject({ statusCode: 403 });
    expect(bindingService.bind).not.toHaveBeenCalled();

    const { send } = await call('DEL /restaurants/me/rappi/store');
    expect(bindingService.unbind).toHaveBeenCalledWith('r-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  it('Store ID vazio é recusado na validação', async () => {
    const { call, bindingService } = setup();
    await expect(call('PUT /restaurants/me/rappi/store', { storeId: '  ' })).rejects.toBeDefined();
    expect(bindingService.bind).not.toHaveBeenCalled();
  });
});
