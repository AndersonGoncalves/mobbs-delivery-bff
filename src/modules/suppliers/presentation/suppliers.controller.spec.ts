import type { Request, Response, Server } from 'restify';

import { ISupplierRepository } from '../domain/repositories/supplier.repository.interface';
import { SuppliersController } from './suppliers.controller';
import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { restaurantId?: string };
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => {
      routes[`GET ${path}`] = handlers;
    },
    post: (path: string, ...handlers: RouteHandler[]) => {
      routes[`POST ${path}`] = handlers;
    },
    put: (path: string, ...handlers: RouteHandler[]) => {
      routes[`PUT ${path}`] = handlers;
    },
    patch: (path: string, ...handlers: RouteHandler[]) => {
      routes[`PATCH ${path}`] = handlers;
    },
    del: (path: string, ...handlers: RouteHandler[]) => {
      routes[`DELETE ${path}`] = handlers;
    },
  };
  return { application: application as unknown as Server, routes };
}

async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) {
    await handler(req, res);
  }
}

function buildSupplier(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sup-1',
    restaurantId: 'r-1',
    name: 'Distribuidora ABC',
    document: '12.345.678/0001-00',
    phone: '11999990000',
    email: 'contato@abc.com',
    isActive: true,
    ...overrides,
  };
}

describe('SuppliersController (specs/0015-estoque-compras REQ-1)', () => {
  function setup(overrides: { supplierRepository?: Partial<ISupplierRepository> } = {}) {
    const supplierRepository: Partial<ISupplierRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildSupplier()]),
      findById: jest.fn().mockResolvedValue(buildSupplier()),
      create: jest.fn().mockResolvedValue(buildSupplier()),
      update: jest.fn().mockResolvedValue(buildSupplier({ name: 'Distribuidora ABC Ltda' })),
      setActive: jest.fn().mockResolvedValue(buildSupplier({ isActive: false })),
      ...overrides.supplierRepository,
    };
    const restaurantOperatorMiddleware = jest.fn(async () => {});
    const { application, routes } = buildFakeApplication();
    new SuppliersController(supplierRepository as ISupplierRepository, restaurantOperatorMiddleware).initializeRoutes(application);
    return { supplierRepository, routes };
  }

  it('AC-1: GET /restaurants/me/suppliers lista os fornecedores do restaurante do operador', async () => {
    const { supplierRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/suppliers'], { restaurantId: 'r-1' }, { json });

    expect(supplierRepository.listByRestaurant).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'sup-1' })]);
  });

  it('AC-1: POST /restaurants/me/suppliers cria um fornecedor disponível pra selecionar num pedido de compra', async () => {
    const { supplierRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/suppliers'],
      { restaurantId: 'r-1', body: { name: 'Distribuidora ABC', document: '12.345.678/0001-00' } },
      { json },
    );

    expect(supplierRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ name: 'Distribuidora ABC' }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ isActive: true }));
  });

  it('rejeita criação sem nome', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['POST /restaurants/me/suppliers'], { restaurantId: 'r-1', body: {} }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('cria e edita endereço opcional completo, normalizando UF', async () => {
    const { supplierRepository, routes } = setup();
    const address = { zipCode: '60000000', street: 'Rua Central', number: '10', complement: 'Sala 1', neighborhood: 'Centro', city: 'Fortaleza', state: 'ce' };
    await runOperatorChain(routes['POST /restaurants/me/suppliers'], {
      restaurantId: 'r-1', body: { name: 'Fornecedor', address },
    }, { json: jest.fn() });
    expect(supplierRepository.create).toHaveBeenCalledWith('r-1', { name: 'Fornecedor', address: { ...address, state: 'CE' } });
    await runOperatorChain(routes['PUT /restaurants/me/suppliers/:id'], {
      restaurantId: 'r-1', params: { id: 'sup-1' }, body: { name: 'Fornecedor', address: { ...address, complement: '' } },
    }, { json: jest.fn() });
    expect(supplierRepository.update).toHaveBeenCalledWith('sup-1', expect.objectContaining({ address: { ...address, state: 'CE', complement: '' } }));
  });

  it.each([{ zipCode: '123' }, { zipCode: 'ABCDE123' }, { state: 'C' }])('rejeita endereço inválido %p', async (address) => {
    const { supplierRepository, routes } = setup();
    await expect(runOperatorChain(routes['POST /restaurants/me/suppliers'], {
      restaurantId: 'r-1', body: { name: 'Fornecedor', address },
    }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
    expect(supplierRepository.create).not.toHaveBeenCalled();
  });

  it('REQ-1: PUT /restaurants/me/suppliers/:id edita um fornecedor existente', async () => {
    const { supplierRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/suppliers/:id'],
      { restaurantId: 'r-1', params: { id: 'sup-1' }, body: { name: 'Distribuidora ABC Ltda' } },
      { json },
    );

    expect(supplierRepository.update).toHaveBeenCalledWith('sup-1', expect.objectContaining({ name: 'Distribuidora ABC Ltda' }));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Distribuidora ABC Ltda' }));
  });

  it('REQ-1: PATCH .../active desativa um fornecedor', async () => {
    const { supplierRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/suppliers/:id/active'],
      { restaurantId: 'r-1', params: { id: 'sup-1' }, body: { isActive: false } },
      { json },
    );

    expect(supplierRepository.setActive).toHaveBeenCalledWith('sup-1', false);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isActive: false }));
  });

  it('lança 404 ao operar sobre um fornecedor de outro restaurante', async () => {
    const { routes } = setup({
      supplierRepository: { findById: jest.fn().mockResolvedValue(buildSupplier({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['PUT /restaurants/me/suppliers/:id'],
        { restaurantId: 'r-1', params: { id: 'sup-1' }, body: { name: 'X' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0242 — excluir fornecedor só sem pedido de compra nem conta a pagar ligados.
  describe('specs/0242: excluir fornecedor', () => {
    afterEach(() => configureAuditRecorder(null));

    function setupWithUsage(inUse: boolean) {
      const supplierRepository: Partial<ISupplierRepository> = {
        findById: jest.fn().mockResolvedValue(buildSupplier()),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const usage = { existsBySupplier: jest.fn().mockResolvedValue(inUse) };
      const { application, routes } = buildFakeApplication();
      new SuppliersController(supplierRepository as ISupplierRepository, jest.fn(async () => {}), [usage]).initializeRoutes(application);
      return { supplierRepository, usage, routes };
    }

    it('AC-3: fornecedor com pedido de compra ou conta ligada não é excluído (409, orienta desativar)', async () => {
      const { supplierRepository, routes } = setupWithUsage(true);
      await expect(
        runOperatorChain(routes['DELETE /restaurants/me/suppliers/:id'], { restaurantId: 'r-1', params: { id: 's-1' } } as FakeRequest, { json: jest.fn(), send: jest.fn() } as unknown as FakeResponse),
      ).rejects.toMatchObject({ statusCode: 409, message: 'Este fornecedor tem pedidos de compra ou contas a pagar. Desative-o em vez de excluir.' });
      expect(supplierRepository.delete).not.toHaveBeenCalled();
    });

    it('AC-4: fornecedor sem vínculos é excluído e fica no registro de atividades', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const { supplierRepository, usage, routes } = setupWithUsage(false);
      const send = jest.fn();

      await runOperatorChain(
        routes['DELETE /restaurants/me/suppliers/:id'],
        { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'dono', params: { id: 's-1' } } as FakeRequest,
        { json: jest.fn(), send } as unknown as FakeResponse,
      );

      expect(usage.existsBySupplier).toHaveBeenCalledWith('r-1', expect.any(String));
      expect(supplierRepository.delete).toHaveBeenCalled();
      expect(send).toHaveBeenCalledWith(204);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ action: 'supplier.deleted', area: 'financeiro' }));
    });
  });
  // specs/0322 REQ-6/AC-6 — fornecedor (cadastrar, editar, desativar) aparece na Auditoria.
  describe('specs/0322 AC-6: Auditoria', () => {
    afterEach(() => configureAuditRecorder(null));
    const operator = { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'dono' };

    function setupAudit() {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const supplierRepository: Partial<ISupplierRepository> = {
        findById: jest.fn().mockResolvedValue(buildSupplier()),
        create: jest.fn().mockResolvedValue(buildSupplier()),
        update: jest.fn().mockResolvedValue(buildSupplier({ phone: '11888887777' })),
        setActive: jest.fn().mockResolvedValue(buildSupplier({ isActive: false })),
      };
      const { application, routes } = buildFakeApplication();
      new SuppliersController(supplierRepository as ISupplierRepository, jest.fn(async () => {})).initializeRoutes(application);
      return { create, routes };
    }

    it('cadastrar registra "Cadastrou o fornecedor"', async () => {
      const { create, routes } = setupAudit();
      await runOperatorChain(routes['POST /restaurants/me/suppliers'], { ...operator, body: { name: 'Distribuidora ABC' } } as FakeRequest, { json: jest.fn() });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ area: 'financeiro', action: 'supplier.created', description: expect.stringContaining('Cadastrou o fornecedor "Distribuidora ABC"') }));
    });

    it('editar registra só o campo alterado', async () => {
      const { create, routes } = setupAudit();
      const body = { name: 'Distribuidora ABC', document: '12.345.678/0001-00', phone: '11888887777', email: 'contato@abc.com' };
      await runOperatorChain(routes['PUT /restaurants/me/suppliers/:id'], { ...operator, params: { id: 'sup-1' }, body } as FakeRequest, { json: jest.fn() });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        action: 'supplier.updated',
        changes: [expect.objectContaining({ label: 'Telefone', from: '11999990000', to: '11888887777' })],
      }));
    });

    it('desativar registra "Desativou o fornecedor"', async () => {
      const { create, routes } = setupAudit();
      await runOperatorChain(routes['PATCH /restaurants/me/suppliers/:id/active'], { ...operator, params: { id: 'sup-1' }, body: { isActive: false } } as FakeRequest, { json: jest.fn() });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ action: 'supplier.deactivated' }));
    });
  });
});
