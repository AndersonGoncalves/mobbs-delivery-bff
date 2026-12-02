import type { Request, Response, Server } from 'restify';

import { IAuditEventRepository } from '../domain/repositories/audit-event.repository.interface';
import { AuditLogController } from './audit-log.controller';

type FakeRequest = Partial<Request> & Record<string, unknown>;
type RouteHandler = (req: FakeRequest, res: Pick<Response, 'json'>) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; },
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
    put: (path: string, ...handlers: RouteHandler[]) => { routes[`PUT ${path}`] = handlers; },
    patch: (path: string, ...handlers: RouteHandler[]) => { routes[`PATCH ${path}`] = handlers; },
    del: (path: string, ...handlers: RouteHandler[]) => { routes[`DELETE ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// specs/0241 REQ-7/REQ-9/AC-7/AC-8.
describe('AuditLogController (specs/0241)', () => {
  function setup(items: unknown[] = []) {
    const repository: IAuditEventRepository = { create: jest.fn(), list: jest.fn().mockResolvedValue(items) };
    const { application, routes } = buildApp();
    new AuditLogController(repository, jest.fn()).initializeRoutes(application);
    return { repository, routes };
  }

  it('AC-8: só existe a rota de leitura (nenhuma de alteração ou exclusão)', () => {
    const { routes } = setup();
    expect(Object.keys(routes)).toEqual(['GET /restaurants/me/audit-events']);
  });

  it('AC-7: gerente sem acesso total recebe 403; dono e gerente com acesso total passam', async () => {
    const { routes } = setup();
    const guard = routes['GET /restaurants/me/audit-events'][2];
    await expect(guard({ operatorRole: 'gerente' }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 403 });
    await expect(guard({ operatorRole: 'financeiro' }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 403 });
    await expect(guard({ operatorRole: 'dono' }, { json: jest.fn() })).resolves.toBeUndefined();
    await expect(guard({ operatorRole: 'gerente', hasFullAccess: true }, { json: jest.fn() })).resolves.toBeUndefined();
  });

  it('REQ-7: repassa filtros e devolve nextBefore quando a página vem cheia', async () => {
    const occurredAt = new Date('2026-12-02T10:00:00.000Z');
    const { repository, routes } = setup([{ id: 'e-1', occurredAt }, { id: 'e-2', occurredAt }]);
    const json = jest.fn();
    await routes['GET /restaurants/me/audit-events'][3](
      { restaurantId: 'r-1', query: { from: '2026-11-25T00:00:00.000Z', operatorId: 'op-1', area: 'pedidos', limit: '2' } },
      { json },
    );
    expect(repository.list).toHaveBeenCalledWith(expect.objectContaining({
      restaurantId: 'r-1', operatorId: 'op-1', area: 'pedidos', limit: 2, from: new Date('2026-11-25T00:00:00.000Z'),
    }));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ nextBefore: occurredAt.toISOString() }));
  });

  it('rejeita área desconhecida (400)', async () => {
    const { routes } = setup();
    await expect(
      routes['GET /restaurants/me/audit-events'][3]({ restaurantId: 'r-1', query: { area: 'hacker' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
