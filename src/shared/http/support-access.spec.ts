import type { Request } from 'restify';

import { IRestaurantOperatorRepository } from '../../modules/restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { IRestaurant } from '../../modules/restaurants/domain/entities/restaurant.entity';
import { BillingBlockedError } from './billing-blocked.error';
import { handleError } from './error.handler';
import { buildRestaurantOperatorMiddleware } from './restaurant-operator.middleware';
import { parseSupportEmails, SUPPORT_OPERATOR_ID, SUPPORT_OPERATOR_NAME, SupportRestaurantRequiredError } from './support-access';

const restaurantX = { id: 'r-x', name: 'Marmitaria Caseira', slug: 'marmitaria-caseira', isActive: true } as IRestaurant;
const blocked = { id: 'r-b', name: 'Bloqueado', slug: 'bloqueado', isActive: true, billing: { status: 'blocked' } } as unknown as IRestaurant;

function setup() {
  const repository: Partial<IRestaurantOperatorRepository> = {
    findActiveOperatorByEmail: jest.fn().mockResolvedValue({ id: 'op-1', restaurantId: 'r-own', email: 'dono@loja.com', name: 'Dono', role: 'dono', isActive: true, createdAt: new Date() }),
    findByEmail: jest.fn().mockResolvedValue(null),
  };
  const restaurants = { findById: jest.fn(async (id: string) => [restaurantX, blocked].find((r) => r.id === id) ?? null) };
  const middleware = buildRestaurantOperatorMiddleware(repository as IRestaurantOperatorRepository, restaurants, {
    emails: parseSupportEmails('suporte@bsdelivery.com.br'),
    restaurantRepository: restaurants,
  });
  return { middleware, repository };
}

function request(email: string, restaurantId?: string): Request {
  return { user: { uid: 'u', email, signInProvider: 'google.com' }, headers: restaurantId ? { 'x-restaurant-id': restaurantId } : {} } as unknown as Request;
}

describe('specs/0254 — acesso do suporte', () => {
  it('AC-1: suporte (maiúsculas não importam) entra no restaurante do cabeçalho como Dono, sem operador cadastrado', async () => {
    const { middleware, repository } = setup();
    const req = request('Suporte@BsDelivery.com.br', 'r-x');

    await middleware(req);

    expect(req.restaurantId).toBe('r-x');
    expect(req.operatorRole).toBe('dono');
    expect(req.operatorId).toBe(SUPPORT_OPERATOR_ID);
    expect(req.operatorName).toBe(SUPPORT_OPERATOR_NAME);
    expect(repository.findActiveOperatorByEmail).not.toHaveBeenCalled();
  });

  it('AC-1: sem cabeçalho ou com restaurante inexistente, 403 com code support_restaurant_required', async () => {
    const { middleware } = setup();
    for (const req of [request('suporte@bsdelivery.com.br'), request('suporte@bsdelivery.com.br', 'nao-existe')]) {
      const error = await middleware(req).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SupportRestaurantRequiredError);
      expect(error).toMatchObject({ statusCode: 403 });
      handleError({ method: 'GET', getPath: () => '/x' } as unknown as Request, {} as never, error as never, jest.fn());
      expect(JSON.parse(JSON.stringify(error))).toMatchObject({ code: 'support_restaurant_required' });
    }
  });

  it('AC-2: e-mail comum que manda o cabeçalho de outro restaurante continua no próprio', async () => {
    const { middleware } = setup();
    const req = request('dono@loja.com', 'r-x');

    await middleware(req);

    expect(req.restaurantId).toBe('r-own');
    expect(req.operatorId).toBe('op-1');
  });

  it('AC-6: suporte entra em restaurante bloqueado por cobrança', async () => {
    const { middleware } = setup();
    const req = request('suporte@bsdelivery.com.br', 'r-b');

    await expect(middleware(req)).resolves.toBeUndefined();
    expect(req.restaurantId).toBe('r-b');

    // O mesmo restaurante bloqueia um operador comum (a fixture está mesmo bloqueada).
    const { middleware: ownerMiddleware, repository } = setup();
    (repository.findActiveOperatorByEmail as jest.Mock).mockResolvedValue({ id: 'op-2', restaurantId: 'r-b', email: 'dono@b.com', role: 'dono', isActive: true, createdAt: new Date() });
    await expect(ownerMiddleware(request('dono@b.com'))).rejects.toBeInstanceOf(BillingBlockedError);
  });
});
