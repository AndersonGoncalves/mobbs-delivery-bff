import type { Request, Response, Server } from 'restify';

import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';
import { IAccountReceivableRepository } from '../domain/repositories/account-receivable.repository.interface';
import { ICashRegisterRepository } from '../domain/repositories/cash-register.repository.interface';
import { AccountsReceivableController } from './accounts-receivable.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & { restaurantId?: string; operatorId?: string; operatorRole?: string; operatorName?: string };
type FakeResponse = Pick<Response, 'json'> & Partial<Pick<Response, 'header'>>;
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

function buildAccount(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ar-1',
    restaurantId: 'r-1',
    description: 'Fiado - Empresa X',
    issueDate: '2026-09-01T00:00:00.000Z',
    dueDate: '2026-09-10T00:00:00.000Z',
    value: 300,
    status: 'aberto',
    ...overrides,
  };
}

describe('AccountsReceivableController', () => {
  function setup(
    overrides: {
      accountReceivableRepository?: Partial<IAccountReceivableRepository>;
      cashRegisterRepository?: Partial<ICashRegisterRepository>;
    } = {},
  ) {
    const accountReceivableRepository: Partial<IAccountReceivableRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildAccount()]),
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildAccount()], total: 1 }),
      findById: jest.fn().mockResolvedValue(buildAccount()),
      create: jest.fn().mockResolvedValue(buildAccount()),
      update: jest.fn().mockResolvedValue(buildAccount({ description: 'Fiado - Empresa Y' })),
      markAsReceived: jest
        .fn()
        .mockResolvedValue(buildAccount({ status: 'pago', receivedValue: 300, receivedAt: '2026-09-09T00:00:00.000Z' })),
      ...overrides.accountReceivableRepository,
    };
    const cashRegisterRepository: Partial<ICashRegisterRepository> = {
      findOpenSessionByRestaurant: jest.fn().mockResolvedValue({ id: 'cr-1', restaurantId: 'r-1', status: 'aberto' }),
      addMovement: jest.fn().mockResolvedValue({ id: 'mv-1' }),
      ...overrides.cashRegisterRepository,
    };
    const restaurantOperatorMiddleware = jest.fn(async () => {});
    const { application, routes } = buildFakeApplication();
    new AccountsReceivableController(
      accountReceivableRepository as IAccountReceivableRepository,
      cashRegisterRepository as ICashRegisterRepository,
      restaurantOperatorMiddleware,
    ).initializeRoutes(application);
    return { accountReceivableRepository, cashRegisterRepository, routes };
  }

  it('AC-3: GET /restaurants/me/accounts-receivable lista os títulos a receber do restaurante do operador', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-receivable'], { restaurantId: 'r-1' }, { json });

    expect(accountReceivableRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { from: undefined, to: undefined });
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ar-1' })]);
  });

  // Achado de performance da auditoria pré-produção (31/10/2026) — "listas de contas a pagar/
  // receber sem paginação nem filtro de período obrigatório".
  it('achado de auditoria (2026-10-31): GET aceita from/to opcionais e repassa como Date pro repositório', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-receivable'],
      { restaurantId: 'r-1', query: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T23:59:59.000Z' } },
      { json },
    );

    expect(accountReceivableRepository.listByRestaurant).toHaveBeenCalledWith('r-1', {
      from: new Date('2026-01-01T00:00:00.000Z'),
      to: new Date('2026-01-31T23:59:59.000Z'),
    });
  });

  it('achado de auditoria (2026-10-31): GET rejeita (400) from/to com data inválida', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['GET /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', query: { from: 'não-é-uma-data' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
  // clientes e estoque", mesmo padrão de `AccountsPayableController`.
  it('achado de auditoria (2026-10-31): sem page/pageSize, GET continua devolvendo a lista inteira (sem header de total)', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', query: {} }, { json, header });

    expect(accountReceivableRepository.listByRestaurant).toHaveBeenCalledTimes(1);
    expect(accountReceivableRepository.listByRestaurantPage).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  it('achado de auditoria (2026-10-31): com page/pageSize, pagina no servidor e manda o total real no header X-Total-Count', async () => {
    const { accountReceivableRepository, routes } = setup({
      accountReceivableRepository: { listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildAccount()], total: 48 }) },
    });
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-receivable'],
      { restaurantId: 'r-1', query: { page: '2', pageSize: '10' } },
      { json, header },
    );

    expect(accountReceivableRepository.listByRestaurant).not.toHaveBeenCalled();
    expect(accountReceivableRepository.listByRestaurantPage).toHaveBeenCalledWith('r-1', { skip: 10, limit: 10 }, { from: undefined, to: undefined });
    expect(header).toHaveBeenCalledWith('X-Total-Count', '48');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ar-1' })]);
  });

  // specs/0231-filtro-datas-contas-pedidos-compra (AC-1/AC-4).
  it('specs/0231 AC-1: GET repassa status + período (to em data pura vira o fim do dia) pro repositório paginado', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-receivable'],
      { restaurantId: 'r-1', query: { from: '2026-11-01', to: '2026-11-30', status: 'aberto', page: '1', pageSize: '25' } },
      { json, header },
    );

    expect(accountReceivableRepository.listByRestaurantPage).toHaveBeenCalledWith('r-1', { skip: 0, limit: 25 }, {
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-11-30T23:59:59.999Z'),
      status: 'aberto',
    });
  });

  it('specs/0231 AC-4: GET rejeita (400) "de" depois de "até", sem consultar o repositório', async () => {
    const { accountReceivableRepository, routes } = setup();

    await expect(
      runOperatorChain(
        routes['GET /restaurants/me/accounts-receivable'],
        { restaurantId: 'r-1', query: { from: '2026-12-01', to: '2026-11-30' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(accountReceivableRepository.listByRestaurant).not.toHaveBeenCalled();
  });

  it('specs/0231: GET rejeita (400) status desconhecido', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['GET /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', query: { status: 'vencido' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('AC-3: POST /restaurants/me/accounts-receivable cria um título a receber em aberto', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/accounts-receivable'],
      {
        restaurantId: 'r-1',
        body: { description: 'Fiado - Empresa X', issueDate: '2026-09-01', dueDate: '2026-09-10', value: 300 },
      },
      { json },
    );

    expect(accountReceivableRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ description: 'Fiado - Empresa X', value: 300 }),
    );
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'aberto' }));
  });

  it('REQ-3: PUT /restaurants/me/accounts-receivable/:id edita um título existente', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/accounts-receivable/:id'],
      {
        restaurantId: 'r-1',
        params: { id: 'ar-1' },
        body: { description: 'Fiado - Empresa Y', issueDate: '2026-10-01', dueDate: '2026-10-10', value: 300 },
      },
      { json },
    );

    expect(accountReceivableRepository.update).toHaveBeenCalledWith('ar-1', expect.objectContaining({ description: 'Fiado - Empresa Y' }));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ description: 'Fiado - Empresa Y' }));
  });

  it('REQ-3: PATCH .../receive marca o título como recebido com data/valor recebidos', async () => {
    const { accountReceivableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300, receivedAt: '2026-09-09T00:00:00.000Z' } },
      { json },
    );

    expect(accountReceivableRepository.markAsReceived).toHaveBeenCalledWith('ar-1', 300, new Date('2026-09-09T00:00:00.000Z'));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pago' }));
  });

  // Pedido explícito do usuário — liquidar um título a receber pode opcionalmente lançar uma
  // entrada no Movimento de Caixa, quando há sessão aberta. Default (campo omitido) é `true`.
  it('REQ-3: PATCH .../receive sem affectsCashRegister (default true) lança uma entrada no caixa aberto', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300 } },
      { json },
    );

    expect(cashRegisterRepository.findOpenSessionByRestaurant).toHaveBeenCalledWith('r-1');
    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith(
      'cr-1',
      expect.objectContaining({ type: 'entrada', amount: 300, description: expect.stringContaining('Fiado - Empresa X'), paymentMethod: 'cash' }),
    );
  });

  // Pedido explícito do usuário (11/11/2026, achado real) — o lançamento ia sempre como Dinheiro,
  // mesmo quando o título era recebido via Pix/cartão.
  it('REQ-3: PATCH .../receive com paymentMethod explícito lança o movimento com essa forma, não Dinheiro', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300, paymentMethod: 'pix' } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith('cr-1', expect.objectContaining({ paymentMethod: 'pix' }));
  });

  it('specs/0387 AC-1: a baixa da conta a receber grava quem recebeu no movimento do caixa', async () => {
    const { cashRegisterRepository, routes } = setup();
    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', operatorId: 'op-carla', operatorName: 'Carla', params: { id: 'ar-1' }, body: { receivedValue: 300 } },
      { json: jest.fn() },
    );
    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith('cr-1', expect.objectContaining({ type: 'entrada', operator: { id: 'op-carla', name: 'Carla' } }));
  });

  it('REQ-3: PATCH .../receive com affectsCashRegister: false não lança nada no caixa', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300, affectsCashRegister: false } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).not.toHaveBeenCalled();
  });

  it('REQ-3: PATCH .../receive com affectsCashRegister: true mas sem sessão de caixa aberta não lança nada (não força abertura)', async () => {
    const { cashRegisterRepository, routes } = setup({
      cashRegisterRepository: { findOpenSessionByRestaurant: jest.fn().mockResolvedValue(null) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
      { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300, affectsCashRegister: true } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).not.toHaveBeenCalled();
  });

  it('lança 404 ao operar sobre um título de outro restaurante', async () => {
    const { routes } = setup({
      accountReceivableRepository: { findById: jest.fn().mockResolvedValue(buildAccount({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
        { restaurantId: 'r-1', params: { id: 'ar-1' }, body: { receivedValue: 300 } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0241 REQ-1 — registro de atividades das contas a receber.
  describe('specs/0241: registro de atividades', () => {
    const create = jest.fn().mockResolvedValue(undefined);
    beforeEach(() => {
      create.mockClear();
      configureAuditRecorder({ create, list: jest.fn() });
    });
    afterEach(() => configureAuditRecorder(null));
    const operator = { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Gerente Teste' } as const;

    it('receber a conta registra quem recebeu, a conta e o valor', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PATCH /restaurants/me/accounts-receivable/:id/receive'],
        { ...operator, params: { id: 'ar-1' }, body: { receivedValue: 250, affectsCashRegister: false } },
        { json: jest.fn() },
      );
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        area: 'financeiro',
        action: 'accounts_receivable.received',
        actor: expect.objectContaining({ operatorId: 'op-1', role: 'gerente' }),
        description: expect.stringMatching(/^Recebeu a conta "Fiado - Empresa X" \(R\$\s250,00\)$/),
      }));
    });
  });

  // specs/0242 — excluir só conta em aberto, com registro em "Atividades".
  describe('specs/0242: excluir conta a receber', () => {
    afterEach(() => configureAuditRecorder(null));

    it('AC-1: conta em aberto é excluída e fica no registro de atividades', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const { accountReceivableRepository, routes } = setup({ accountReceivableRepository: { deleteIfOpen: jest.fn().mockResolvedValue(true) } });
      const send = jest.fn();

      await runOperatorChain(
        routes['DELETE /restaurants/me/accounts-receivable/:id'],
        { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Bia', params: { id: 'ap-1' } } as FakeRequest,
        { json: jest.fn(), send } as unknown as FakeResponse,
      );

      expect(accountReceivableRepository.deleteIfOpen).toHaveBeenCalled();
      expect(send).toHaveBeenCalledWith(204);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        area: 'financeiro',
        action: 'accounts_receivable.deleted',
        description: expect.stringMatching(/^Excluiu a conta a receber ".+" \(R\$\u00a0[\d.,]+, venc\. \d{2}\/\d{2}\/\d{4}\)$/),
      }));
    });

    it('AC-2: conta já liquidada não é excluída (409)', async () => {
      const { accountReceivableRepository, routes } = setup({
        accountReceivableRepository: { findById: jest.fn().mockResolvedValue(buildAccount({ status: 'pago' })), deleteIfOpen: jest.fn() },
      });

      await expect(
        runOperatorChain(
          routes['DELETE /restaurants/me/accounts-receivable/:id'],
          { restaurantId: 'r-1', params: { id: 'ap-1' } } as FakeRequest,
          { json: jest.fn(), send: jest.fn() } as unknown as FakeResponse,
        ),
      ).rejects.toMatchObject({ statusCode: 409, message: 'Só é possível excluir conta em aberto' });
      expect(accountReceivableRepository.deleteIfOpen).not.toHaveBeenCalled();
    });
  });
});

// specs/0273 REQ-3/REQ-4 — cliente opcional no título a receber e o nome dele na lista (relatório).
describe('AccountsReceivableController — specs/0273 cliente', () => {
  function setupWithCustomers(accounts: Array<Record<string, unknown>>, customer: Record<string, unknown> | null = { id: 'c-1', name: 'Maria Souza' }) {
    const accountReceivableRepository = {
      listByRestaurant: jest.fn().mockResolvedValue(accounts),
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: accounts, total: accounts.length }),
      create: jest.fn().mockResolvedValue(buildAccount({ customerId: 'c-1' })),
    };
    const customerRepository = {
      findManyByIds: jest.fn().mockResolvedValue(customer ? [customer] : []),
      findById: jest.fn().mockResolvedValue(customer),
    };
    const { application, routes } = buildFakeApplication();
    new AccountsReceivableController(
      accountReceivableRepository as unknown as IAccountReceivableRepository,
      {} as ICashRegisterRepository,
      jest.fn(async () => {}),
      customerRepository as never,
    ).initializeRoutes(application);
    return { accountReceivableRepository, customerRepository, routes };
  }

  it('specs/0273 AC-4: a lista traz customerName nos títulos com cliente (e nada nos sem)', async () => {
    const { routes, customerRepository } = setupWithCustomers([buildAccount({ customerId: 'c-1' }), buildAccount({ id: 'ar-2' })]);
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', query: { page: '1', pageSize: '20' } }, { json, header: jest.fn() });

    expect(customerRepository.findManyByIds).toHaveBeenCalledWith(['c-1']);
    const [, body] = json.mock.calls[0];
    expect(body[0]).toEqual(expect.objectContaining({ id: 'ar-1', customerName: 'Maria Souza' }));
    expect(body[1].customerName).toBeUndefined();
  });

  it('specs/0273 AC-3: cria com cliente; cliente inexistente é recusado', async () => {
    const { accountReceivableRepository, routes } = setupWithCustomers([]);
    const body = { description: 'Fiado', customerId: 'c-1', issueDate: '2026-12-01', dueDate: '2026-12-10', value: 50 };
    await runOperatorChain(routes['POST /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', body }, { json: jest.fn() });
    expect(accountReceivableRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ customerId: 'c-1' }));

    const missing = setupWithCustomers([], null);
    await expect(
      runOperatorChain(missing.routes['POST /restaurants/me/accounts-receivable'], { restaurantId: 'r-1', body: { ...body, customerId: 'c-x' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Cliente não encontrado' });
    expect(missing.accountReceivableRepository.create).not.toHaveBeenCalled();
  });
});
