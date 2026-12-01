import type { Request, Response, Server } from 'restify';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IFoodOnboardingController } from './ifood-onboarding.controller';
import { environment } from '../../../shared/config/environment';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { restaurantId?: string };
type FakeResponse = Pick<Response, 'json' | 'send'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
    del: (path: string, ...handlers: RouteHandler[]) => { routes[`DEL ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// [firebaseAuthMiddleware, restaurantOperatorMiddleware, requireOperatorRole, handler].
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse) {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

describe('IFoodOnboardingController (specs/0090-integracao-ifood REQ-9)', () => {
  function setup(overrides: { restaurantRepository?: Partial<IRestaurantRepository> } = {}) {
    const restaurantRepository: Partial<IRestaurantRepository> = {
      saveIFoodCredentials: jest.fn().mockResolvedValue({ id: 'r-1', ifoodMerchantId: 'merchant-1' }),
      disconnectIFood: jest.fn().mockResolvedValue({ id: 'r-1' }),
      ...overrides.restaurantRepository,
    };
    const { application, routes } = buildApp();
    new IFoodOnboardingController(restaurantRepository as IRestaurantRepository, jest.fn()).initializeRoutes(application);
    return { restaurantRepository, routes };
  }

  const original = { ...environment.ifood };
  beforeEach(() => Object.assign(environment.ifood, { clientId: 'platform-id', clientSecret: 'platform-secret' }));
  afterEach(() => Object.assign(environment.ifood, original));

  it('specs/0236 AC-3: dono informa só o Merchant ID (credenciais enviadas são ignoradas) e recebe conectado', async () => {
    const { restaurantRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/ifood/credentials'],
      { restaurantId: 'r-1', body: { ifoodMerchantId: ' merchant-1 ', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' } },
      { json, send: jest.fn() },
    );

    expect(restaurantRepository.saveIFoodCredentials).toHaveBeenCalledWith('r-1', { ifoodMerchantId: 'merchant-1' });
    expect(json).toHaveBeenCalledWith(200, { ifoodMerchantId: 'merchant-1', connected: true });
  });

  it('specs/0236 AC-4: sem o app da plataforma no ambiente, recusa com mensagem e não grava', async () => {
    Object.assign(environment.ifood, { clientId: undefined, clientSecret: undefined });
    const { restaurantRepository, routes } = setup();

    await expect(
      runOperatorChain(routes['POST /restaurants/me/ifood/credentials'], { restaurantId: 'r-1', body: { ifoodMerchantId: 'merchant-1' } }, { json: jest.fn(), send: jest.fn() }),
    ).rejects.toThrow('ainda não está disponível');
    expect(restaurantRepository.saveIFoodCredentials).not.toHaveBeenCalled();
  });

  it('rejeita corpo sem Merchant ID', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['POST /restaurants/me/ifood/credentials'], { restaurantId: 'r-1', body: { ifoodMerchantId: '  ' } }, { json: jest.fn(), send: jest.fn() }),
    ).rejects.toThrow();
  });

  it('desvincula a integração', async () => {
    const { restaurantRepository, routes } = setup();
    const send = jest.fn();

    await runOperatorChain(routes['DEL /restaurants/me/ifood/credentials'], { restaurantId: 'r-1' }, { json: jest.fn(), send });

    expect(restaurantRepository.disconnectIFood).toHaveBeenCalledWith('r-1');
    expect(send).toHaveBeenCalledWith(204);
  });
});
