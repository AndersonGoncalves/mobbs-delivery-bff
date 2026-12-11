import type { Server } from 'restify';

import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { CustomerBalanceService } from '../domain/services/customer-balance.service';
import { CustomerBalanceController } from './customer-balance.controller';

type Handler = (req: unknown, res: { json: jest.Mock }) => Promise<void>;

function setup(restaurant: Record<string, unknown>) {
  const routes: Record<string, Handler[]> = {};
  const application = { get: (path: string, ...handlers: Handler[]) => (routes[`GET ${path}`] = handlers) } as unknown as Server;
  const controller = new CustomerBalanceController(
    { getOrCreate: jest.fn().mockResolvedValue({ balance: 7, loyaltyStampCount: 2 }) } as unknown as CustomerBalanceService,
    { findById: jest.fn().mockResolvedValue({ id: 'r-1', ...restaurant }) } as unknown as IRestaurantRepository,
    {
      findManyByIds: jest.fn().mockResolvedValue([
        { id: 'p-pudim', restaurantId: 'r-1', name: 'Pudim' },
        { id: 'p-outro', restaurantId: 'r-2', name: 'De outra loja' },
      ]),
    } as unknown as IProductRepository,
    {
      findById: jest.fn(async (id: string) => (id === 'cat-bolos' ? { id, restaurantId: 'r-1', name: 'Bolos' } : null)),
    } as unknown as IMenuCategoryRepository,
  );
  controller.initializeRoutes(application);
  return async () => {
    const json = jest.fn();
    // Pula o firebaseAuthMiddleware (spec própria).
    for (const handler of routes['GET /restaurants/:id/customer-balance'].slice(1)) {
      await handler({ params: { id: 'r-1' }, user: { uid: 'c-1' } }, { json });
    }
    return json.mock.calls[0][1];
  };
}

describe('CustomerBalanceController — specs/0290 REQ-7', () => {
  it('sem escolha, as listas de participantes vêm vazias (app não mostra aviso)', async () => {
    const body = await setup({ cashbackPercent: 5, loyaltyGoalOrders: 10 })();
    expect(body).toMatchObject({ balance: 7, cashbackParticipants: [], loyaltyParticipants: [] });
  });

  it('com escolha, devolve categorias e depois produtos; excluídos e de outra loja ficam de fora', async () => {
    const body = await setup({
      cashbackPercent: 5,
      cashbackCategoryIds: ['cat-bolos', 'cat-excluida'],
      cashbackProductIds: ['p-pudim', 'p-outro'],
      loyaltyGoalOrders: 10,
      loyaltyProductIds: ['p-pudim'],
    })();
    expect(body.cashbackParticipants).toEqual(['Bolos', 'Pudim']);
    expect(body.loyaltyParticipants).toEqual(['Pudim']);
  });

  it('benefício desligado não devolve participantes, mesmo com escolha salva', async () => {
    const body = await setup({ cashbackPercent: 0, cashbackCategoryIds: ['cat-bolos'] })();
    expect(body.cashbackParticipants).toEqual([]);
  });
});
