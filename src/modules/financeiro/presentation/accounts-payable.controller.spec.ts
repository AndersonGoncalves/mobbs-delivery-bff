import type { Request, Response, Server } from 'restify';

import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';
import { IAccountPayableRepository } from '../domain/repositories/account-payable.repository.interface';
import { ICashRegisterRepository } from '../domain/repositories/cash-register.repository.interface';
import { AccountsPayableController } from './accounts-payable.controller';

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
    id: 'ap-1',
    restaurantId: 'r-1',
    description: 'Aluguel setembro',
    issueDate: '2026-09-01T00:00:00.000Z',
    dueDate: '2026-09-10T00:00:00.000Z',
    value: 1500,
    status: 'aberto',
    ...overrides,
  };
}

describe('AccountsPayableController', () => {
  function setup(
    overrides: {
      accountPayableRepository?: Partial<IAccountPayableRepository>;
      cashRegisterRepository?: Partial<ICashRegisterRepository>;
    } = {},
  ) {
    const accountPayableRepository: Partial<IAccountPayableRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildAccount()]),
      // Achado de auditoria (2026-10-31) — só usado quando a requisição manda page/pageSize.
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildAccount()], total: 1 }),
      findById: jest.fn().mockResolvedValue(buildAccount()),
      create: jest.fn().mockResolvedValue(buildAccount()),
      update: jest.fn().mockResolvedValue(buildAccount({ description: 'Aluguel outubro' })),
      markAsPaid: jest.fn().mockResolvedValue(buildAccount({ status: 'pago', paidValue: 1500, paidAt: '2026-09-09T00:00:00.000Z' })),
      ...overrides.accountPayableRepository,
    };
    const cashRegisterRepository: Partial<ICashRegisterRepository> = {
      findOpenSessionByRestaurant: jest.fn().mockResolvedValue({ id: 'cr-1', restaurantId: 'r-1', status: 'aberto' }),
      addMovement: jest.fn().mockResolvedValue({ id: 'mv-1' }),
      ...overrides.cashRegisterRepository,
    };
    const restaurantOperatorMiddleware = jest.fn(async () => {});
    const { application, routes } = buildFakeApplication();
    new AccountsPayableController(
      accountPayableRepository as IAccountPayableRepository,
      cashRegisterRepository as ICashRegisterRepository,
      restaurantOperatorMiddleware,
    ).initializeRoutes(application);
    return { accountPayableRepository, cashRegisterRepository, routes };
  }

  it('AC-1: GET /restaurants/me/accounts-payable lista os títulos a pagar do restaurante do operador', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-payable'], { restaurantId: 'r-1' }, { json });

    expect(accountPayableRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { from: undefined, to: undefined });
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ap-1' })]);
  });

  // Achado de performance da auditoria pré-produção (31/10/2026) — "listas de contas a pagar
  // sem paginação nem filtro de período obrigatório".
  it('achado de auditoria (2026-10-31): GET aceita from/to opcionais e repassa como Date pro repositório', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-payable'],
      { restaurantId: 'r-1', query: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T23:59:59.000Z' } },
      { json },
    );

    expect(accountPayableRepository.listByRestaurant).toHaveBeenCalledWith('r-1', {
      from: new Date('2026-01-01T00:00:00.000Z'),
      to: new Date('2026-01-31T23:59:59.000Z'),
    });
  });

  it('achado de auditoria (2026-10-31): GET rejeita (400) from/to com data inválida', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['GET /restaurants/me/accounts-payable'], { restaurantId: 'r-1', query: { from: 'não-é-uma-data' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
  // clientes e estoque", mesmo padrão de `/restaurants/me/products`.
  it('achado de auditoria (2026-10-31): sem page/pageSize, GET continua devolvendo a lista inteira (sem header de total)', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-payable'], { restaurantId: 'r-1', query: {} }, { json, header });

    expect(accountPayableRepository.listByRestaurant).toHaveBeenCalledTimes(1);
    expect(accountPayableRepository.listByRestaurantPage).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  it('achado de auditoria (2026-10-31): com page/pageSize, pagina no servidor e manda o total real no header X-Total-Count', async () => {
    const { accountPayableRepository, routes } = setup({
      accountPayableRepository: { listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildAccount()], total: 48 }) },
    });
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-payable'],
      { restaurantId: 'r-1', query: { page: '2', pageSize: '10' } },
      { json, header },
    );

    expect(accountPayableRepository.listByRestaurant).not.toHaveBeenCalled();
    expect(accountPayableRepository.listByRestaurantPage).toHaveBeenCalledWith('r-1', { skip: 10, limit: 10 }, { from: undefined, to: undefined });
    expect(header).toHaveBeenCalledWith('X-Total-Count', '48');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ap-1' })]);
  });

  // specs/0231-filtro-datas-contas-pedidos-compra (AC-1/AC-4).
  it('specs/0231 AC-1: GET repassa status + período (to em data pura vira o fim do dia) pro repositório paginado', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/accounts-payable'],
      { restaurantId: 'r-1', query: { from: '2026-11-01', to: '2026-11-30', status: 'aberto', page: '1', pageSize: '25' } },
      { json, header },
    );

    expect(accountPayableRepository.listByRestaurantPage).toHaveBeenCalledWith('r-1', { skip: 0, limit: 25 }, {
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-11-30T23:59:59.999Z'),
      status: 'aberto',
    });
  });

  it('specs/0231 AC-4: GET rejeita (400) "de" depois de "até", sem consultar o repositório', async () => {
    const { accountPayableRepository, routes } = setup();

    await expect(
      runOperatorChain(
        routes['GET /restaurants/me/accounts-payable'],
        { restaurantId: 'r-1', query: { from: '2026-12-01', to: '2026-11-30' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(accountPayableRepository.listByRestaurant).not.toHaveBeenCalled();
  });

  it('specs/0231: GET rejeita (400) status desconhecido', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['GET /restaurants/me/accounts-payable'], { restaurantId: 'r-1', query: { status: 'vencido' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('AC-1: POST /restaurants/me/accounts-payable cria um título a pagar em aberto', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/accounts-payable'],
      {
        restaurantId: 'r-1',
        body: { description: 'Aluguel setembro', issueDate: '2026-09-01', dueDate: '2026-09-10', value: 1500 },
      },
      { json },
    );

    expect(accountPayableRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ description: 'Aluguel setembro', value: 1500 }),
    );
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'aberto' }));
  });

  it('rejeita criação sem descrição', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(
        routes['POST /restaurants/me/accounts-payable'],
        { restaurantId: 'r-1', body: { issueDate: '2026-09-01', dueDate: '2026-09-10', value: 1500 } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('REQ-1: PUT /restaurants/me/accounts-payable/:id edita um título existente', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/accounts-payable/:id'],
      {
        restaurantId: 'r-1',
        params: { id: 'ap-1' },
        body: { description: 'Aluguel outubro', issueDate: '2026-10-01', dueDate: '2026-10-10', value: 1500 },
      },
      { json },
    );

    expect(accountPayableRepository.update).toHaveBeenCalledWith('ap-1', expect.objectContaining({ description: 'Aluguel outubro' }));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ description: 'Aluguel outubro' }));
  });

  it('AC-2: PATCH .../pay marca o título como pago com data/valor pagos', async () => {
    const { accountPayableRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500, paidAt: '2026-09-09T00:00:00.000Z' } },
      { json },
    );

    expect(accountPayableRepository.markAsPaid).toHaveBeenCalledWith('ap-1', 1500, new Date('2026-09-09T00:00:00.000Z'));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pago' }));
  });

  // Pedido explícito do usuário — liquidar um título a pagar pode opcionalmente lançar uma saída
  // no Movimento de Caixa, quando há sessão aberta. Default (campo omitido) é `true`.
  it('AC-2: PATCH .../pay sem affectsCashRegister (default true) lança uma saída no caixa aberto', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500 } },
      { json },
    );

    expect(cashRegisterRepository.findOpenSessionByRestaurant).toHaveBeenCalledWith('r-1');
    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith(
      'cr-1',
      expect.objectContaining({ type: 'saida', amount: 1500, description: expect.stringContaining('Aluguel setembro'), paymentMethod: 'cash' }),
    );
  });

  // Pedido explícito do usuário (11/11/2026, achado real) — o lançamento ia sempre como Dinheiro,
  // mesmo quando o título era liquidado via Pix/cartão; agora a forma de pagamento escolhida na
  // retaguarda é a que entra no movimento de caixa.
  it('AC-2: PATCH .../pay com paymentMethod explícito lança o movimento com essa forma, não Dinheiro', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500, paymentMethod: 'pix' } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith('cr-1', expect.objectContaining({ paymentMethod: 'pix' }));
  });

  it('specs/0387 AC-1: a baixa da conta a pagar grava quem pagou no movimento do caixa', async () => {
    const { cashRegisterRepository, routes } = setup();
    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', operatorId: 'op-bruno', operatorName: 'Bruno', params: { id: 'ap-1' }, body: { paidValue: 1500 } },
      { json: jest.fn() },
    );
    expect(cashRegisterRepository.addMovement).toHaveBeenCalledWith('cr-1', expect.objectContaining({ type: 'saida', operator: { id: 'op-bruno', name: 'Bruno' } }));
  });

  it('AC-2: PATCH .../pay com affectsCashRegister: false não lança nada no caixa', async () => {
    const { cashRegisterRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500, affectsCashRegister: false } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).not.toHaveBeenCalled();
  });

  it('AC-2: PATCH .../pay com affectsCashRegister: true mas sem sessão de caixa aberta não lança nada (não força abertura)', async () => {
    const { cashRegisterRepository, routes } = setup({
      cashRegisterRepository: { findOpenSessionByRestaurant: jest.fn().mockResolvedValue(null) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
      { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500, affectsCashRegister: true } },
      { json },
    );

    expect(cashRegisterRepository.addMovement).not.toHaveBeenCalled();
  });

  it('lança 404 ao operar sobre um título de outro restaurante', async () => {
    const { routes } = setup({
      accountPayableRepository: { findById: jest.fn().mockResolvedValue(buildAccount({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
        { restaurantId: 'r-1', params: { id: 'ap-1' }, body: { paidValue: 1500 } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0241 REQ-1 — registro de atividades das contas a pagar.
  describe('specs/0241: registro de atividades', () => {
    const create = jest.fn().mockResolvedValue(undefined);
    beforeEach(() => {
      create.mockClear();
      configureAuditRecorder({ create, list: jest.fn() });
    });
    afterEach(() => configureAuditRecorder(null));
    const operator = { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Gerente Teste' } as const;

    it('pagar a conta registra quem pagou, a conta e o valor', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PATCH /restaurants/me/accounts-payable/:id/pay'],
        { ...operator, params: { id: 'ap-1' }, body: { paidValue: 1200, affectsCashRegister: false } },
        { json: jest.fn() },
      );
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        restaurantId: 'r-1',
        area: 'financeiro',
        action: 'accounts_payable.paid',
        actor: expect.objectContaining({ operatorId: 'op-1', name: 'Gerente Teste', role: 'gerente' }),
        description: expect.stringMatching(/^Pagou a conta "Aluguel setembro" \(R\$\s1\.200,00\)$/),
        target: { type: 'account_payable', id: 'ap-1', label: 'Aluguel setembro' },
      }));
    });

    it('editar registra só os campos alterados; salvar sem mudança não registra (REQ-5)', async () => {
      const { routes } = setup();
      const same = { description: 'Aluguel setembro', issueDate: '2026-09-01T00:00:00.000Z', dueDate: '2026-09-10T00:00:00.000Z', value: 1500 };
      await runOperatorChain(routes['PUT /restaurants/me/accounts-payable/:id'], { ...operator, params: { id: 'ap-1' }, body: same }, { json: jest.fn() });
      expect(create).not.toHaveBeenCalled();

      await runOperatorChain(routes['PUT /restaurants/me/accounts-payable/:id'], { ...operator, params: { id: 'ap-1' }, body: { ...same, value: 1800 } }, { json: jest.fn() });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        action: 'accounts_payable.updated',
        changes: [{ field: 'value', label: 'Valor', from: expect.stringMatching(/1\.500,00/), to: expect.stringMatching(/1\.800,00/) }],
      }));
    });
  });

  // specs/0242 — excluir só conta em aberto, com registro em "Atividades".
  describe('specs/0242: excluir conta a pagar', () => {
    afterEach(() => configureAuditRecorder(null));

    it('AC-1: conta em aberto é excluída e fica no registro de atividades', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const { accountPayableRepository, routes } = setup({ accountPayableRepository: { deleteIfOpen: jest.fn().mockResolvedValue(true) } });
      const send = jest.fn();

      await runOperatorChain(
        routes['DELETE /restaurants/me/accounts-payable/:id'],
        { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Bia', params: { id: 'ap-1' } } as FakeRequest,
        { json: jest.fn(), send } as unknown as FakeResponse,
      );

      expect(accountPayableRepository.deleteIfOpen).toHaveBeenCalled();
      expect(send).toHaveBeenCalledWith(204);
      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        area: 'financeiro',
        action: 'accounts_payable.deleted',
        description: expect.stringMatching(/^Excluiu a conta a pagar ".+" \(R\$\u00a0[\d.,]+, venc\. \d{2}\/\d{2}\/\d{4}\)$/),
      }));
    });

    it('AC-2: conta já liquidada não é excluída (409)', async () => {
      const { accountPayableRepository, routes } = setup({
        accountPayableRepository: { findById: jest.fn().mockResolvedValue(buildAccount({ status: 'pago' })), deleteIfOpen: jest.fn() },
      });

      await expect(
        runOperatorChain(
          routes['DELETE /restaurants/me/accounts-payable/:id'],
          { restaurantId: 'r-1', params: { id: 'ap-1' } } as FakeRequest,
          { json: jest.fn(), send: jest.fn() } as unknown as FakeResponse,
        ),
      ).rejects.toMatchObject({ statusCode: 409, message: 'Só é possível excluir conta em aberto' });
      expect(accountPayableRepository.deleteIfOpen).not.toHaveBeenCalled();
    });
  });
});

// specs/0273 REQ-1/REQ-2 — fornecedor opcional no título a pagar e o nome dele na lista (relatório).
describe('AccountsPayableController — specs/0273 fornecedor', () => {
  function setupWithSuppliers(accounts: Array<Record<string, unknown>>, supplier: Record<string, unknown> | null = { id: 's-1', restaurantId: 'r-1', name: 'Distribuidora Boa Massa' }) {
    const accountPayableRepository = {
      listByRestaurant: jest.fn().mockResolvedValue(accounts),
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: accounts, total: accounts.length }),
      create: jest.fn().mockResolvedValue(buildAccount({ supplierId: 's-1' })),
    };
    const supplierRepository = {
      listByRestaurant: jest.fn().mockResolvedValue(supplier ? [supplier] : []),
      findById: jest.fn().mockResolvedValue(supplier),
    };
    const { application, routes } = buildFakeApplication();
    new AccountsPayableController(
      accountPayableRepository as unknown as IAccountPayableRepository,
      {} as ICashRegisterRepository,
      jest.fn(async () => {}),
      supplierRepository as never,
    ).initializeRoutes(application);
    return { accountPayableRepository, supplierRepository, routes };
  }

  it('specs/0273 AC-2: a lista traz supplierName nos títulos com fornecedor (e nada nos sem)', async () => {
    const { routes } = setupWithSuppliers([buildAccount({ supplierId: 's-1' }), buildAccount({ id: 'ap-2' })]);
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/accounts-payable'], { restaurantId: 'r-1' }, { json });

    const [, body] = json.mock.calls[0];
    expect(body[0]).toEqual(expect.objectContaining({ id: 'ap-1', supplierName: 'Distribuidora Boa Massa' }));
    expect(body[1].supplierName).toBeUndefined();
  });

  it('specs/0273 AC-1: cria com fornecedor do restaurante; sem fornecedor também vale', async () => {
    const { accountPayableRepository, routes } = setupWithSuppliers([]);
    const body = { description: 'Farinha', issueDate: '2026-12-01', dueDate: '2026-12-10', value: 200 };

    await runOperatorChain(routes['POST /restaurants/me/accounts-payable'], { restaurantId: 'r-1', body: { ...body, supplierId: 's-1' } }, { json: jest.fn() });
    await runOperatorChain(routes['POST /restaurants/me/accounts-payable'], { restaurantId: 'r-1', body }, { json: jest.fn() });

    expect(accountPayableRepository.create).toHaveBeenNthCalledWith(1, 'r-1', expect.objectContaining({ supplierId: 's-1' }));
    expect(accountPayableRepository.create).toHaveBeenNthCalledWith(2, 'r-1', expect.not.objectContaining({ supplierId: expect.anything() }));
  });

  it('specs/0273 REQ-1: recusa fornecedor de outro restaurante', async () => {
    const { accountPayableRepository, routes } = setupWithSuppliers([], { id: 's-9', restaurantId: 'r-outro', name: 'X' });

    await expect(
      runOperatorChain(
        routes['POST /restaurants/me/accounts-payable'],
        { restaurantId: 'r-1', body: { description: 'Farinha', supplierId: 's-9', issueDate: '2026-12-01', dueDate: '2026-12-10', value: 200 } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400, message: 'Fornecedor não encontrado' });
    expect(accountPayableRepository.create).not.toHaveBeenCalled();
  });
});
