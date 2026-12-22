import type { Request, Response, Server } from 'restify';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IBlockedCustomerRepository } from '../domain/repositories/blocked-customer.repository.interface';
import { CustomerBlockingController } from './customer-blocking.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { restaurantId?: string };
type FakeResponse = Pick<Response, 'json' | 'send'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; },
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
    del: (path: string, ...handlers: RouteHandler[]) => { routes[`DELETE ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// A controller monta [firebaseAuthMiddleware, restaurantOperatorMiddleware, requireOperatorRole, handler] —
// os 3 primeiros são middlewares de verdade (não precisam rodar no teste), só o handler importa.
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse) {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

function buildBlocked(overrides: Record<string, unknown> = {}) {
  return { id: 'b-1', restaurantId: 'r-1', phone: '5585984224877', createdAt: '2026-10-13T12:00:00.000Z', ...overrides };
}

describe('CustomerBlockingController', () => {
  function setup(overrides: {
    blockedCustomerRepository?: Partial<IBlockedCustomerRepository>;
    customerRepository?: Partial<ICustomerRepository>;
    orderRepository?: Partial<IOrderRepository>;
  } = {}) {
    const blockedCustomerRepository: Partial<IBlockedCustomerRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildBlocked()]),
      block: jest.fn().mockResolvedValue(buildBlocked()),
      unblock: jest.fn().mockResolvedValue(true),
      ...overrides.blockedCustomerRepository,
    };
    const customerRepository: Partial<ICustomerRepository> = {
      findByPhone: jest.fn().mockResolvedValue(null),
      ...overrides.customerRepository,
    };
    const orderRepository: Partial<IOrderRepository> = {
      findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]),
      ...overrides.orderRepository,
    };
    const { application, routes } = buildApp();
    new CustomerBlockingController(
      blockedCustomerRepository as IBlockedCustomerRepository,
      customerRepository as ICustomerRepository,
      orderRepository as IOrderRepository,
      jest.fn(),
    ).initializeRoutes(application);
    return { blockedCustomerRepository, customerRepository, orderRepository, routes };
  }

  it('GET /restaurants/me/blocked-customers lista os bloqueados do restaurante', async () => {
    const { blockedCustomerRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/blocked-customers'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

    expect(blockedCustomerRepository.listByRestaurant).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [buildBlocked()]);
  });

  it('POST /restaurants/me/blocked-customers resolve o nome do cliente já cadastrado por este restaurante', async () => {
    const { blockedCustomerRepository, customerRepository, routes } = setup({
      customerRepository: {
        findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Michelle', email: 'm@x.com', phone: '5585984224877', createdByRestaurantId: 'r-1' }),
      },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/blocked-customers'],
      { restaurantId: 'r-1', body: { phone: '(85) 98422-4877' } },
      { json, send: jest.fn() },
    );

    expect(customerRepository.findByPhone).toHaveBeenCalledWith('5585984224877');
    expect(blockedCustomerRepository.block).toHaveBeenCalledWith('r-1', '5585984224877', 'Michelle');
    expect(json).toHaveBeenCalledWith(201, buildBlocked());
  });

  it('POST /restaurants/me/blocked-customers resolve o nome do cliente que já pediu neste restaurante', async () => {
    const { blockedCustomerRepository, routes } = setup({
      customerRepository: {
        findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Michelle', email: 'm@x.com', phone: '5585984224877' }),
      },
      orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([{ id: 'o-1' }]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/blocked-customers'],
      { restaurantId: 'r-1', body: { phone: '85984224877' } },
      { json, send: jest.fn() },
    );

    expect(blockedCustomerRepository.block).toHaveBeenCalledWith('r-1', '5585984224877', 'Michelle');
  });

  it('POST /restaurants/me/blocked-customers funciona sem cliente cadastrado com esse telefone (nome fica undefined)', async () => {
    const { blockedCustomerRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/blocked-customers'],
      { restaurantId: 'r-1', body: { phone: '85984224877' } },
      { json, send: jest.fn() },
    );

    expect(blockedCustomerRepository.block).toHaveBeenCalledWith('r-1', '5585984224877', undefined);
  });

  // Achado crítico de auditoria (31/10/2026) — "findByPhone global permite correlação de PII
  // entre restaurantes": cliente existe globalmente (outro restaurante/app), mas nunca teve
  // nenhuma relação com ESTE restaurante — nunca devolve o nome real.
  it('POST /restaurants/me/blocked-customers nunca revela o nome de um cliente sem relação com este restaurante', async () => {
    const { blockedCustomerRepository, routes } = setup({
      customerRepository: {
        findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Michelle', email: 'm@x.com', phone: '5585984224877', createdByRestaurantId: 'outro-restaurante' }),
      },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/blocked-customers'],
      { restaurantId: 'r-1', body: { phone: '85984224877' } },
      { json, send: jest.fn() },
    );

    expect(blockedCustomerRepository.block).toHaveBeenCalledWith('r-1', '5585984224877', undefined);
  });

  // specs/0361 REQ-13 — só vinculado: o nome que esta loja digitou, nunca o do cadastro.
  it('POST /restaurants/me/blocked-customers com cliente só vinculado guarda o nome digitado pela loja', async () => {
    const { blockedCustomerRepository, routes } = setup({
      customerRepository: {
        findByPhone: jest.fn().mockResolvedValue({
          id: 'c-1', name: 'Michelle', email: 'm@x.com', phone: '5585984224877', linkedRestaurantIds: ['r-1'], linkedRestaurantNames: { 'r-1': 'Mi' },
        }),
      },
    });

    await runOperatorChain(
      routes['POST /restaurants/me/blocked-customers'],
      { restaurantId: 'r-1', body: { phone: '85984224877' } },
      { json: jest.fn(), send: jest.fn() },
    );

    expect(blockedCustomerRepository.block).toHaveBeenCalledWith('r-1', '5585984224877', 'Mi');
  });

  it('DELETE /restaurants/me/blocked-customers/:id remove o bloqueio', async () => {
    const { blockedCustomerRepository, routes } = setup();
    const send = jest.fn();

    await runOperatorChain(
      routes['DELETE /restaurants/me/blocked-customers/:id'],
      { restaurantId: 'r-1', params: { id: 'b-1' } },
      { json: jest.fn(), send },
    );

    expect(blockedCustomerRepository.unblock).toHaveBeenCalledWith('b-1', 'r-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  it('DELETE em bloqueio inexistente (ou de outro restaurante) devolve 404', async () => {
    const { routes } = setup({ blockedCustomerRepository: { unblock: jest.fn().mockResolvedValue(false) } });

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/blocked-customers/:id'],
        { restaurantId: 'r-1', params: { id: 'b-404' } },
        { json: jest.fn(), send: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
