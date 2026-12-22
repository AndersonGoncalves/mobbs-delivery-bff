import type { Request, Response, Server } from 'restify';

import { PlatformSimilarSignupsController } from './platform-similar-signups.controller';

type RouteHandler = (req: Request, res: Response) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; } };
  return { application: application as unknown as Server, routes };
}

const NOW = new Date('2026-12-22T15:00:00Z');

describe('PlatformSimilarSignupsController (specs/0361 REQ-9)', () => {
  function setup() {
    const restaurantRepository = {
      listSignupsSince: jest.fn().mockResolvedValue([
        { id: 'r-1', name: 'Loja A', slug: 'loja-a', signupIp: '200.1.2.3', createdAt: new Date('2026-12-22T10:00:00Z') },
        { id: 'r-2', name: 'Loja B', slug: 'loja-b', signupIp: '200.1.2.3', createdAt: new Date('2026-12-22T11:00:00Z') },
        { id: 'r-3', name: 'Loja C', slug: 'loja-c', signupIp: '10.0.0.1', createdAt: new Date('2026-12-22T12:00:00Z') },
      ]),
    };
    const operatorRepository = {
      listOwnersByRestaurantIds: jest.fn().mockResolvedValue([
        { restaurantId: 'r-1', email: 'a@gmail.com', createdAt: new Date('2026-12-22T10:00:00Z') },
        { restaurantId: 'r-3', email: 'c@empresa.com', createdAt: new Date('2026-12-22T12:00:00Z') },
      ]),
    };
    const adminMiddleware = jest.fn();
    const { application, routes } = buildFakeApplication();
    new PlatformSimilarSignupsController(restaurantRepository, operatorRepository, adminMiddleware, () => NOW).initializeRoutes(application);
    return { routes, restaurantRepository, operatorRepository, adminMiddleware };
  }

  it('só admin: a rota passa pelo middleware da plataforma', () => {
    const { routes, adminMiddleware } = setup();
    expect(routes['GET /platform/similar-signups'][1]).toBe(adminMiddleware);
  });

  it('AC-17: lista as duas lojas criadas do mesmo IP nas últimas 24 h', async () => {
    const { routes, restaurantRepository, operatorRepository } = setup();
    const json = jest.fn();

    await routes['GET /platform/similar-signups'][2]({} as Request, { json } as unknown as Response);

    expect(restaurantRepository.listSignupsSince).toHaveBeenCalledWith(new Date('2026-12-21T15:00:00Z'));
    expect(operatorRepository.listOwnersByRestaurantIds).toHaveBeenCalledWith(['r-1', 'r-2', 'r-3']);
    expect(json).toHaveBeenCalledWith(200, {
      windowHours: 24,
      groups: [{
        reason: 'ip',
        value: '200.1.2.3',
        restaurants: [
          { id: 'r-1', name: 'Loja A', slug: 'loja-a', createdAt: '2026-12-22T10:00:00.000Z' },
          { id: 'r-2', name: 'Loja B', slug: 'loja-b', createdAt: '2026-12-22T11:00:00.000Z' },
        ],
      }],
    });
  });
});
