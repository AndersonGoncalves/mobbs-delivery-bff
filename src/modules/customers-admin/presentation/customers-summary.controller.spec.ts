import type { Request, Response, Server } from 'restify';

import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IAddressRepository } from '../../customers/domain/repositories/address.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { ICustomerSummaryRepository } from '../domain/repositories/customer-summary.repository.interface';
import { CustomerBalanceService } from '../../customer-balance/domain/services/customer-balance.service';
import { ICustomerBalanceRepository } from '../../customer-balance/domain/repositories/customer-balance.repository.interface';
import { CustomersSummaryController } from './customers-summary.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'query' | 'body'>> & { restaurantId?: string };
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
  };
  return { application: application as unknown as Server, routes };
}

async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) {
    await handler(req, res);
  }
}

function buildSummary(overrides: Record<string, unknown> = {}) {
  return {
    customerId: 'cust-1',
    name: 'Maria Silva',
    phone: '11999990000',
    totalOrders: 3,
    totalSpent: 150.5,
    lastOrderAt: '2026-09-01T12:00:00.000Z',
    ...overrides,
  };
}

function buildAddress(overrides: Record<string, unknown> = {}) {
  return {
    id: 'addr-1',
    customerId: 'cust-1',
    label: 'Casa',
    street: 'Rua A',
    number: '123',
    neighborhood: 'Centro',
    city: 'Fortaleza',
    state: 'CE',
    zipCode: '60000000',
    isDefault: true,
    ...overrides,
  };
}

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ord-1',
    orderNumber: 1,
    trackingToken: 'tok-1',
    customerId: 'cust-1',
    restaurantId: 'r-1',
    items: [],
    orderType: 'delivery',
    status: 'entregue',
    statusHistory: [],
    subtotal: 100,
    deliveryFee: 0,
    discount: 0,
    total: 100,
    paymentMethod: 'pix',
    createdAt: '2026-09-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('CustomersSummaryController (specs/0016-clientes-retaguarda)', () => {
  function setup(
    overrides: {
      customerSummaryRepository?: Partial<ICustomerSummaryRepository>;
      orderRepository?: Partial<IOrderRepository>;
      addressRepository?: Partial<IAddressRepository>;
      customerRepository?: Partial<ICustomerRepository>;
    } = {},
  ) {
    const customerSummaryRepository: Partial<ICustomerSummaryRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildSummary()]),
      // Achado de auditoria (2026-10-31) — só usado quando a requisição manda page/pageSize (ver
      // `resolvePagination`); default devolve 1 cliente / total 1, testes específicos sobrescrevem.
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildSummary()], total: 1 }),
      ...overrides.customerSummaryRepository,
    };
    const orderRepository: Partial<IOrderRepository> = {
      findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([buildOrder()]),
      ...overrides.orderRepository,
    };
    const addressRepository: Partial<IAddressRepository> = {
      listByCustomer: jest.fn().mockResolvedValue([buildAddress()]),
      create: jest.fn().mockResolvedValue(buildAddress({ id: 'addr-novo' })),
      update: jest.fn().mockResolvedValue(buildAddress({ label: 'Trabalho' })),
      findById: jest.fn().mockResolvedValue(buildAddress()),
      ...overrides.addressRepository,
    };
    const customerRepository: Partial<ICustomerRepository> = {
      createByRestaurant: jest.fn().mockResolvedValue({ id: 'cust-novo', name: 'Novo Cliente', email: 'x@retaguarda.mobbs-delivery.local', phone: '5511999990000' }),
      // specs/0229 REQ-6 / specs/0361 REQ-13 — cliente avulso (`totem_…`, sem conta no app) criado no
      // atendimento deste restaurante: ele pode editar nome/telefone. Cliente do app fica bloqueado.
      // Só o próprio `totem_1` é desta loja; qualquer outro id pedido é de outra loja.
      findById: jest.fn().mockImplementation(async (id: string) => ({
        id: 'totem_1',
        name: 'Maria Silva',
        email: 'maria@example.com',
        phone: '5511999990000',
        document: '12345678901',
        ...(id === 'totem_1' ? { createdByRestaurantId: 'r-1' } : {}),
      })),
      findByPhone: jest.fn().mockResolvedValue(null),
      findAllByPhone: jest.fn().mockResolvedValue([]),
      upsertProfile: jest.fn().mockImplementation(async (id, patch) => ({ id, ...patch })),
      ...overrides.customerRepository,
    };
    const restaurantOperatorMiddleware = jest.fn(async () => {});
    const customerBalanceRepository: Partial<ICustomerBalanceRepository> = {
      getOrCreate: jest.fn().mockResolvedValue({ id: 'cb-1', customerId: 'cust-1', restaurantId: 'r-1', balance: 0, loyaltyStampCount: 0, updatedAt: '' }),
      getHistory: jest.fn().mockResolvedValue([]),
    };
    const customerBalanceService = new CustomerBalanceService(customerBalanceRepository as ICustomerBalanceRepository);
    const { application, routes } = buildFakeApplication();
    new CustomersSummaryController(
      customerSummaryRepository as ICustomerSummaryRepository,
      orderRepository as IOrderRepository,
      restaurantOperatorMiddleware,
      addressRepository as IAddressRepository,
      customerBalanceService,
      customerRepository as ICustomerRepository,
    ).initializeRoutes(application);
    return { customerSummaryRepository, orderRepository, addressRepository, customerBalanceRepository, customerRepository, routes };
  }

  it('AC-1: GET /restaurants/me/customers-summary lista os clientes do restaurante do operador', async () => {
    const { customerSummaryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/customers-summary'], { restaurantId: 'r-1', query: {} }, { json });

    expect(customerSummaryRepository.listByRestaurant).toHaveBeenCalledWith('r-1', undefined, undefined, undefined);
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ customerId: 'cust-1', totalOrders: 3, totalSpent: 150.5 })]);
  });

  it('AC-2: GET .../customers-summary?search= repassa o termo de busca pro repositório', async () => {
    const { customerSummaryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary'],
      { restaurantId: 'r-1', query: { search: 'Maria' } },
      { json },
    );

    expect(customerSummaryRepository.listByRestaurant).toHaveBeenCalledWith('r-1', 'Maria', undefined, undefined);
  });

  // Pedido explícito do usuário (follow-up) — filtro de período pra totalOrders/totalSpent.
  it('GET .../customers-summary?fromDate=&toDate= converte pra Date (início/fim do dia) e repassa pro repositório', async () => {
    const { customerSummaryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary'],
      { restaurantId: 'r-1', query: { fromDate: '2026-09-01', toDate: '2026-09-30' } },
      { json },
    );

    expect(customerSummaryRepository.listByRestaurant).toHaveBeenCalledWith(
      'r-1',
      undefined,
      new Date('2026-09-01T00:00:00.000'),
      new Date('2026-09-30T23:59:59.999'),
    );
  });

  it('AC-4: repositório é a fonte da ordenação padrão (decrescente por total gasto) — o controller só repassa a lista', async () => {
    const { routes } = setup({
      customerSummaryRepository: {
        listByRestaurant: jest.fn().mockResolvedValue([
          buildSummary({ customerId: 'cust-1', totalSpent: 300 }),
          buildSummary({ customerId: 'cust-2', totalSpent: 100 }),
        ]),
      },
    });
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/customers-summary'], { restaurantId: 'r-1', query: {} }, { json });

    const [, body] = json.mock.calls[0];
    expect(body.map((item: { customerId: string }) => item.customerId)).toEqual(['cust-1', 'cust-2']);
  });

  // Achado de auditoria pré-produção (31/10/2026) — "customers-summary sem paginação, agrega o
  // histórico inteiro", mesmo padrão de `/restaurants/me/products`.
  it('achado de auditoria (2026-10-31): sem page/pageSize, GET .../customers-summary continua devolvendo a lista inteira (sem header de total)', async () => {
    const { customerSummaryRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/customers-summary'], { restaurantId: 'r-1', query: {} }, { json, header });

    expect(customerSummaryRepository.listByRestaurant).toHaveBeenCalledTimes(1);
    expect(customerSummaryRepository.listByRestaurantPage).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  it('achado de auditoria (2026-10-31): com page/pageSize, pagina no servidor e manda o total real no header X-Total-Count', async () => {
    const { customerSummaryRepository, routes } = setup({
      customerSummaryRepository: { listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildSummary()], total: 142 }) },
    });
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary'],
      { restaurantId: 'r-1', query: { page: '3', pageSize: '20', search: 'Maria' } },
      { json, header },
    );

    expect(customerSummaryRepository.listByRestaurant).not.toHaveBeenCalled();
    expect(customerSummaryRepository.listByRestaurantPage).toHaveBeenCalledWith('r-1', { skip: 40, limit: 20 }, 'Maria', undefined, undefined);
    expect(header).toHaveBeenCalledWith('X-Total-Count', '142');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ customerId: 'cust-1' })]);
  });

  it('AC-3: GET .../customers-summary/:customerId/orders busca o histórico escopado ao restaurante do operador', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary/:customerId/orders'],
      { restaurantId: 'r-1', params: { customerId: 'cust-1' } },
      { json },
    );

    expect(orderRepository.findManyByCustomerAndRestaurant).toHaveBeenCalledWith('cust-1', 'r-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ord-1', restaurantId: 'r-1' })]);
  });

  // specs/0016 REQ-5 (QA B16, 04/12/2026) — a linha soma os cadastros com o mesmo telefone; o detalhe também.
  it('QA B16: GET .../orders traz os pedidos deste restaurante de todos os cadastros com o mesmo telefone, mais recente primeiro', async () => {
    const findManyByCustomerAndRestaurant = jest.fn().mockImplementation(async (customerId: string) => (
      customerId === 'a2'
        ? [buildOrder({ id: 'ord-50', customerId: 'a2', createdAt: '2026-12-04T11:16:49.000Z' })]
        : [buildOrder({ id: 'ord-48', customerId: 'a1', createdAt: '2026-12-04T11:06:43.000Z' })]
    ));
    const { customerRepository, routes } = setup({
      orderRepository: { findManyByCustomerAndRestaurant },
      customerRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'a2', name: 'QA Fidelidade A', email: '', phone: '5511900004402' }),
        findAllByPhone: jest.fn().mockResolvedValue([
          { id: 'a1', name: 'QA Fidelidade A', email: '', phone: '5511900004402' },
          { id: 'a2', name: 'QA Fidelidade A', email: '', phone: '5511900004402' },
        ]),
      },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary/:customerId/orders'],
      { restaurantId: 'r-1', params: { customerId: 'a2' } },
      { json },
    );

    expect(customerRepository.findAllByPhone).toHaveBeenCalledWith('5511900004402');
    expect(findManyByCustomerAndRestaurant).toHaveBeenCalledWith('a1', 'r-1');
    expect(findManyByCustomerAndRestaurant).toHaveBeenCalledWith('a2', 'r-1');
    expect(findManyByCustomerAndRestaurant).toHaveBeenCalledTimes(2);
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'ord-50' }), expect.objectContaining({ id: 'ord-48' })]);
  });

  it('QA B16: cliente sem telefone continua só com os próprios pedidos', async () => {
    const { orderRepository, customerRepository, routes } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'cust-1', name: 'Sem telefone', email: '' }) },
    });

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary/:customerId/orders'],
      { restaurantId: 'r-1', params: { customerId: 'cust-1' } },
      { json: jest.fn() },
    );

    expect(customerRepository.findAllByPhone).not.toHaveBeenCalled();
    expect(orderRepository.findManyByCustomerAndRestaurant).toHaveBeenCalledTimes(1);
    expect(orderRepository.findManyByCustomerAndRestaurant).toHaveBeenCalledWith('cust-1', 'r-1');
  });

  // Pedido explícito do usuário (follow-up) — "ver endereços" do cliente, mesmo padrão de "ver
  // pedidos".
  it('GET .../customers-summary/:customerId/addresses devolve os endereços de um cliente que já pediu neste restaurante', async () => {
    const { addressRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary/:customerId/addresses'],
      { restaurantId: 'r-1', params: { customerId: 'cust-1' } },
      { json },
    );

    expect(addressRepository.listByCustomer).toHaveBeenCalledWith('cust-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'addr-1', customerId: 'cust-1' })]);
  });

  it('GET .../addresses de um cliente que NUNCA pediu neste restaurante devolve lista vazia, sem consultar os endereços', async () => {
    const { addressRepository, routes } = setup({
      orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/customers-summary/:customerId/addresses'],
      { restaurantId: 'r-1', params: { customerId: 'cust-outro-restaurante' } },
      { json },
    );

    expect(addressRepository.listByCustomer).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, []);
  });

  // (achado real, pedido explícito do usuário) — "NOVO" em Clientes.
  it('POST /restaurants/me/customers cadastra um cliente avulso com o telefone normalizado', async () => {
    const { customerRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/customers'],
      { restaurantId: 'r-1', body: { name: 'Novo Cliente', phone: '(55) 11 99999-0000' } },
      { json },
    );

    expect(customerRepository.createByRestaurant).toHaveBeenCalledWith('r-1', 'Novo Cliente', '5511999990000');
    expect(json).toHaveBeenCalledWith(201, { customerId: 'cust-novo', name: 'Novo Cliente', phone: '5511999990000' });
  });

  it('POST /restaurants/me/customers sem telefone é rejeitado (400)', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(routes['POST /restaurants/me/customers'], { restaurantId: 'r-1', body: { name: 'Novo Cliente' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Pedido explícito do usuário — editar dados do cliente pela retaguarda.
  describe('PUT /restaurants/me/customers-summary/:customerId', () => {
    it('atualiza nome/telefone, normaliza o telefone e preserva email/document existentes', async () => {
      const { customerRepository, routes } = setup();
      const json = jest.fn();

      await runOperatorChain(
        routes['PUT /restaurants/me/customers-summary/:customerId'],
        { restaurantId: 'r-1', params: { customerId: 'totem_1' }, body: { name: 'Maria Souza', phone: '(55) 11 98888-0000' } },
        { json },
      );

      expect(customerRepository.upsertProfile).toHaveBeenCalledWith('totem_1', {
        name: 'Maria Souza',
        email: 'maria@example.com',
        phone: '5511988880000',
        document: '12345678901',
      });
      // specs/0229 — a resposta passou a trazer CPF/e-mail (preservados) para a tela atualizar.
      expect(json).toHaveBeenCalledWith(200, { customerId: 'totem_1', name: 'Maria Souza', phone: '5511988880000', document: '12345678901', email: 'maria@example.com' });
    });

    it('edição parcial (só nome) mantém o telefone atual', async () => {
      const { customerRepository, routes } = setup();
      const json = jest.fn();

      await runOperatorChain(
        routes['PUT /restaurants/me/customers-summary/:customerId'],
        { restaurantId: 'r-1', params: { customerId: 'totem_1' }, body: { name: 'Maria Souza' } },
        { json },
      );

      expect(customerRepository.upsertProfile).toHaveBeenCalledWith(
        'totem_1',
        expect.objectContaining({ name: 'Maria Souza', phone: '5511999990000' }),
      );
    });

    it('sem nome nem telefone é rejeitado (400), sem tocar no repositório', async () => {
      const { customerRepository, routes } = setup();

      await expect(
        runOperatorChain(
          routes['PUT /restaurants/me/customers-summary/:customerId'],
          { restaurantId: 'r-1', params: { customerId: 'cust-1' }, body: {} },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
    });

    it('cliente que nunca pediu neste restaurante e não foi cadastrado por ele é rejeitado (404)', async () => {
      const { customerRepository, routes } = setup({
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });

      await expect(
        runOperatorChain(
          routes['PUT /restaurants/me/customers-summary/:customerId'],
          { restaurantId: 'r-1', params: { customerId: 'cust-outro-restaurante' }, body: { name: 'X' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
    });

    // Diferente das rotas de leitura (GET .../addresses, GET .../balance) — um cliente cadastrado
    // manualmente ANTES de qualquer pedido também pode ser editado.
    it('cliente cadastrado manualmente por este restaurante (createdByRestaurantId), ainda sem pedido, pode ser editado', async () => {
      const { customerRepository, routes } = setup({
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
        customerRepository: {
          findById: jest.fn().mockResolvedValue({ id: 'retaguarda_1', name: 'Maria Silva', email: 'maria@example.com', createdByRestaurantId: 'r-1' }),
        },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PUT /restaurants/me/customers-summary/:customerId'],
        { restaurantId: 'r-1', params: { customerId: 'retaguarda_1' }, body: { name: 'Maria Souza' } },
        { json },
      );

      expect(customerRepository.upsertProfile).toHaveBeenCalled();
    });
  });

  // Pedido explícito do usuário — incluir endereço novo pro cliente, pela retaguarda.
  describe('POST /restaurants/me/customers-summary/:customerId/addresses', () => {
    it('cria o endereço pro cliente deste restaurante', async () => {
      const { addressRepository, routes } = setup();
      const json = jest.fn();
      const input = { label: 'Trabalho', street: 'Rua B', number: '456', neighborhood: 'Centro', city: 'Fortaleza', state: 'CE', zipCode: '60000000' };

      await runOperatorChain(
        routes['POST /restaurants/me/customers-summary/:customerId/addresses'],
        { restaurantId: 'r-1', params: { customerId: 'cust-1' }, body: input },
        { json },
      );

      expect(addressRepository.create).toHaveBeenCalledWith('cust-1', input);
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'addr-novo' }));
    });

    it('cliente que não pertence a este restaurante é rejeitado (404), sem criar o endereço', async () => {
      const { addressRepository, routes } = setup({
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });

      await expect(
        runOperatorChain(
          routes['POST /restaurants/me/customers-summary/:customerId/addresses'],
          { restaurantId: 'r-1', params: { customerId: 'cust-outro-restaurante' }, body: { label: 'Casa' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(addressRepository.create).not.toHaveBeenCalled();
    });
  });

  // Pedido explícito do usuário — alterar um endereço já cadastrado do cliente, pela retaguarda.
  describe('PUT /restaurants/me/customers-summary/:customerId/addresses/:addressId', () => {
    it('atualiza o endereço do cliente deste restaurante', async () => {
      const { addressRepository, routes } = setup();
      const json = jest.fn();
      const input = { label: 'Trabalho', street: 'Rua B', number: '456', neighborhood: 'Centro', city: 'Fortaleza', state: 'CE', zipCode: '60000000' };

      await runOperatorChain(
        routes['PUT /restaurants/me/customers-summary/:customerId/addresses/:addressId'],
        { restaurantId: 'r-1', params: { customerId: 'cust-1', addressId: 'addr-1' }, body: input },
        { json },
      );

      expect(addressRepository.update).toHaveBeenCalledWith('addr-1', input);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ label: 'Trabalho' }));
    });

    it('endereço que pertence a outro cliente é rejeitado (404), sem atualizar', async () => {
      const { addressRepository, routes } = setup({
        addressRepository: { findById: jest.fn().mockResolvedValue(buildAddress({ customerId: 'cust-outro' })) },
      });

      await expect(
        runOperatorChain(
          routes['PUT /restaurants/me/customers-summary/:customerId/addresses/:addressId'],
          { restaurantId: 'r-1', params: { customerId: 'cust-1', addressId: 'addr-1' }, body: { label: 'Casa' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(addressRepository.update).not.toHaveBeenCalled();
    });

    it('cliente que não pertence a este restaurante é rejeitado (404), sem checar o endereço', async () => {
      const { addressRepository, routes } = setup({
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });

      await expect(
        runOperatorChain(
          routes['PUT /restaurants/me/customers-summary/:customerId/addresses/:addressId'],
          { restaurantId: 'r-1', params: { customerId: 'cust-outro-restaurante', addressId: 'addr-1' }, body: { label: 'Casa' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(addressRepository.findById).not.toHaveBeenCalled();
      expect(addressRepository.update).not.toHaveBeenCalled();
    });
  });

  // ---- specs/0229-cadastro-cliente-retaguarda ----
  describe('specs/0229 — CPF, e-mail e endereço de entrega pela retaguarda', () => {
    const POST = 'POST /restaurants/me/customers';
    const PUT = 'PUT /restaurants/me/customers-summary/:customerId';
    const PROFILE = 'GET /restaurants/me/customers-summary/:customerId/profile';
    const ADDRESSES = 'GET /restaurants/me/customers-summary/:customerId/addresses';
    const address = { label: 'Casa', street: 'Rua A', number: '10', neighborhood: 'Centro', city: 'Fortaleza', state: 'CE', zipCode: '60000000' };
    const ownCustomer = { id: 'retaguarda_1', name: 'Cliente da loja', email: 'retaguarda_1@retaguarda.mobbs-delivery.local', phone: '5585999990000', createdByRestaurantId: 'r-1' };
    const appCustomer = { id: 'firebase-uid-1', name: 'Cliente do app', email: 'cliente@gmail.com', phone: '5585999990000', document: '11144477735' };

    it('AC-1: cliente novo recebe CPF e e-mail e o endereço entra na lista dele', async () => {
      const updateContactByRestaurant = jest.fn().mockImplementation(async (id, contact) => ({ ...ownCustomer, id, ...contact }));
      const { customerRepository, addressRepository, routes } = setup({
        customerRepository: { createByRestaurant: jest.fn().mockResolvedValue(ownCustomer), updateContactByRestaurant },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes[POST],
        { restaurantId: 'r-1', body: { name: 'Cliente da loja', phone: '85999990000', document: '111.444.777-35', email: 'Loja@Exemplo.com', address } },
        { json },
      );

      expect(customerRepository.updateContactByRestaurant).toHaveBeenCalledWith('retaguarda_1', { document: '11144477735', email: 'loja@exemplo.com' });
      expect(addressRepository.create).toHaveBeenCalledWith('retaguarda_1', address);
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ document: '11144477735', email: 'loja@exemplo.com', addressId: 'addr-novo' }));
    });

    it('AC-2: CPF com dígito errado e e-mail inválido são recusados (400)', async () => {
      const { routes } = setup();
      await expect(
        runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'X', phone: '85999990000', document: '11144477700' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'X', phone: '85999990000', email: 'nao-e-email' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-4: telefone de cliente do app que já pediu aqui — CPF/e-mail dele não mudam e o endereço é ACRESCENTADO à lista', async () => {
      const updateContactByRestaurant = jest.fn();
      const { addressRepository, routes } = setup({
        customerRepository: {
          createByRestaurant: jest.fn().mockResolvedValue(appCustomer),
          findByPhone: jest.fn().mockResolvedValue(appCustomer),
          updateContactByRestaurant,
        },
      });

      await runOperatorChain(
        routes[POST],
        { restaurantId: 'r-1', body: { name: 'Outro nome', phone: '85999990000', document: '52998224725', email: 'outro@exemplo.com', address } },
        { json: jest.fn() },
      );

      expect(updateContactByRestaurant).not.toHaveBeenCalled();
      expect(addressRepository.create).toHaveBeenCalledWith('firebase-uid-1', address);
    });

    it('AC-3: sem endereço, cadastra só o cliente', async () => {
      const { addressRepository, routes } = setup();
      await runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'Novo', phone: '85999990000' } }, { json: jest.fn() });
      expect(addressRepository.create).not.toHaveBeenCalled();
    });

    it('AC-5: perfil do cliente criado pelo restaurante — CPF/e-mail editáveis e sem o e-mail interno', async () => {
      const { routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(ownCustomer) } });
      const json = jest.fn();

      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ email: undefined, canEditDocument: true, canEditEmail: true }));
    });

    it('AC-5: perfil do cliente do app (já pediu aqui) — CPF e e-mail bloqueados', async () => {
      const { routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(appCustomer) } });
      const json = jest.fn();

      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ document: '11144477735', email: 'cliente@gmail.com', canEditDocument: false, canEditEmail: false }));
    });

    it('AC-5: trocar o CPF de cliente do app é recusado (409), sem gravar nada', async () => {
      const updateContactByRestaurant = jest.fn();
      const { routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(appCustomer), updateContactByRestaurant } });

      await expect(
        runOperatorChain(routes[PUT], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' }, body: { document: '52998224725' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(updateContactByRestaurant).not.toHaveBeenCalled();
    });

    it('AC-5: cliente criado pelo restaurante — troca o CPF e apaga o e-mail (volta ao interno)', async () => {
      const updateContactByRestaurant = jest.fn().mockImplementation(async (id, contact) => ({ ...ownCustomer, document: '11144477735', ...contact }));
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...ownCustomer, document: '11144477735', email: 'loja@exemplo.com' }), updateContactByRestaurant },
      });

      await runOperatorChain(
        routes[PUT],
        { restaurantId: 'r-1', params: { customerId: 'retaguarda_1' }, body: { document: '529.982.247-25', email: '' } },
        { json: jest.fn() },
      );

      expect(updateContactByRestaurant).toHaveBeenCalledWith('retaguarda_1', { document: '52998224725', email: 'retaguarda_1@retaguarda.mobbs-delivery.local' });
    });

    it('AC-6: cliente criado pelo restaurante e sem pedidos lista os endereços', async () => {
      const { addressRepository, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(ownCustomer) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[ADDRESSES], { restaurantId: 'r-1', params: { customerId: 'retaguarda_1' } }, { json });

      expect(addressRepository.listByCustomer).toHaveBeenCalledWith('retaguarda_1');
    });

    it('AC-6: cliente do app só VINCULADO (createdByRestaurantId sem ser criado aqui) e sem pedidos continua com lista vazia', async () => {
      const { addressRepository, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...appCustomer, createdByRestaurantId: 'r-1' }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[ADDRESSES], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' } }, { json });

      expect(addressRepository.listByCustomer).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, []);
    });

    // ---- REQ-6 (opção A, decisão do usuário 27/11/2026) ----
    it('AC-7: cliente do app só vinculado — cadastrar com endereço é recusado (409) antes de gravar qualquer coisa', async () => {
      const createByRestaurant = jest.fn();
      const { addressRepository, routes } = setup({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(appCustomer), createByRestaurant },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });

      await expect(
        runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'X', phone: '85999990000', address } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(createByRestaurant).not.toHaveBeenCalled();
      expect(addressRepository.create).not.toHaveBeenCalled();
    });

    it('AC-7: cliente do app só vinculado — sem endereço, vincula normalmente', async () => {
      const { customerRepository, routes } = setup({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(appCustomer), createByRestaurant: jest.fn().mockResolvedValue(appCustomer) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'X', phone: '85999990000' } }, { json });

      expect(customerRepository.createByRestaurant).toHaveBeenCalledWith('r-1', 'X', '5585999990000');
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ customerId: 'firebase-uid-1' }));
    });

    it('AC-8: trocar nome de cliente do app (mesmo já tendo pedido aqui) é recusado (409), sem gravar', async () => {
      const { customerRepository, routes } = setup({ customerRepository: { findById: jest.fn().mockResolvedValue(appCustomer) } });

      await expect(
        runOperatorChain(routes[PUT], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' }, body: { name: 'Apelido' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
    });

    it('AC-8: cliente do app — reenviar o mesmo nome/telefone não conta como troca (salva o resto)', async () => {
      const { customerRepository, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...appCustomer, document: undefined }), updateContactByRestaurant: jest.fn().mockResolvedValue(appCustomer) },
      });

      await runOperatorChain(
        routes[PUT],
        { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' }, body: { name: 'Cliente do app', phone: '85999990000', document: '52998224725' } },
        { json: jest.fn() },
      );

      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
      expect(customerRepository.updateContactByRestaurant).toHaveBeenCalledWith('firebase-uid-1', { document: '52998224725' });
    });

    it('AC-8: cliente com cadastro antigo "sequestrado" (createdByRestaurantId num cliente do app) não pode ser editado sem pedido (404)', async () => {
      const { customerRepository, routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...appCustomer, createdByRestaurantId: 'r-1' }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });

      await expect(
        runOperatorChain(routes[PUT], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' }, body: { name: 'Apelido' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        runOperatorChain(
          routes['POST /restaurants/me/customers-summary/:customerId/addresses'],
          { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' }, body: address },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
    });

    it('AC-8: perfil de cliente só vinculado abre com tudo bloqueado; o criado aqui libera nome/telefone', async () => {
      const linked = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...appCustomer, linkedRestaurantIds: ['r-1'] }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const linkedJson = jest.fn();
      await runOperatorChain(linked.routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' } }, { json: linkedJson });
      expect(linkedJson).toHaveBeenCalledWith(200, expect.objectContaining({ canEditNameAndPhone: false, canEditDocument: false, canEditEmail: false }));

      const own = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(ownCustomer) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const ownJson = jest.fn();
      await runOperatorChain(own.routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_1' } }, { json: ownJson });
      expect(ownJson).toHaveBeenCalledWith(200, expect.objectContaining({ canEditNameAndPhone: true }));
    });

    it('AC-8: perfil de cliente sem nenhuma relação com o restaurante é 404', async () => {
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue(appCustomer) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      await expect(
        runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'firebase-uid-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  // specs/0361 REQ-13 — dados de clientes entre lojas.
  describe('specs/0361 REQ-13 — loja só vê dados de cliente que é dela', () => {
    const POST = 'POST /restaurants/me/customers';
    const PROFILE = 'GET /restaurants/me/customers-summary/:customerId/profile';
    const otherStoreCustomer = {
      id: 'retaguarda_outra',
      name: 'Nome Real da Outra Loja',
      email: 'real@cliente.com',
      phone: '5585999990000',
      document: '11144477735',
      createdByRestaurantId: 'r-outra',
    };

    it('AC-10: POST com o telefone de um cliente de outra loja não devolve nome, CPF nem e-mail dele', async () => {
      const updateContactByRestaurant = jest.fn();
      const { customerRepository, routes } = setup({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue(otherStoreCustomer),
          createByRestaurant: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'] }),
          updateContactByRestaurant,
        },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'Nome digitado', phone: '85999990000' } }, { json });

      expect(customerRepository.createByRestaurant).toHaveBeenCalledWith('r-1', 'Nome digitado', '5585999990000');
      expect(json).toHaveBeenCalledWith(201, { customerId: 'retaguarda_outra', name: 'Nome digitado', phone: '5585999990000', document: undefined, email: undefined });
      const body = JSON.stringify(json.mock.calls[0][1]);
      expect(body).not.toContain('Nome Real da Outra Loja');
      expect(body).not.toContain('11144477735');
      expect(body).not.toContain('real@cliente.com');
      // Nem grava CPF/e-mail num cadastro que não é desta loja.
      expect(updateContactByRestaurant).not.toHaveBeenCalled();
    });

    it('AC-10: CPF/e-mail enviados voltam como a loja mandou, sem tocar no cadastro de outra loja', async () => {
      const updateContactByRestaurant = jest.fn();
      const { routes } = setup({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ ...otherStoreCustomer, document: undefined, email: 'x@totem.mobbs-delivery.local' }),
          createByRestaurant: jest.fn().mockResolvedValue(otherStoreCustomer),
          updateContactByRestaurant,
        },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes[POST],
        { restaurantId: 'r-1', body: { name: 'Nome digitado', phone: '85999990000', document: '529.982.247-25', email: 'loja@exemplo.com' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ name: 'Nome digitado', document: '52998224725', email: 'loja@exemplo.com' }));
      expect(updateContactByRestaurant).not.toHaveBeenCalled();
    });

    it('cliente que já pediu nesta loja continua com os dados do cadastro', async () => {
      const { routes } = setup({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue(otherStoreCustomer),
          createByRestaurant: jest.fn().mockResolvedValue(otherStoreCustomer),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes[POST], { restaurantId: 'r-1', body: { name: 'Nome digitado', phone: '85999990000' } }, { json });

      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ name: 'Nome Real da Outra Loja', document: '11144477735', email: 'real@cliente.com' }));
    });

    it('perfil de cliente só vinculado: o nome que a loja digitou, sem CPF nem e-mail', async () => {
      const { routes } = setup({
        customerRepository: {
          findById: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'], linkedRestaurantNames: { 'r-1': 'Nome digitado' } }),
        },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Nome digitado', document: undefined, email: undefined }));
      expect(JSON.stringify(json.mock.calls[0][1])).not.toContain('Nome Real da Outra Loja');
    });

    it('AC-10: venda lançada pela loja (PDV) com o telefone dele não libera nome, CPF, e-mail nem endereços', async () => {
      const pdvSale = [buildOrder({ source: 'operador-web', operatorId: 'op-1' })];
      const { addressRepository, routes } = setup({
        customerRepository: {
          findById: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'], linkedRestaurantNames: { 'r-1': 'Nome digitado' } }),
        },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue(pdvSale) },
      });
      const profileJson = jest.fn();
      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json: profileJson });
      expect(profileJson).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Nome digitado', document: undefined, email: undefined, canEditNameAndPhone: false }));

      const addressesJson = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/customers-summary/:customerId/addresses'], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json: addressesJson });
      expect(addressesJson).toHaveBeenCalledWith(200, []);
      expect(addressRepository.listByCustomer).not.toHaveBeenCalled();
    });

    it('mesa aberta pela loja (sem source) também não libera os dados', async () => {
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'] }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([buildOrder({ orderType: 'table' })]) },
      });
      const json = jest.fn();
      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Cliente vinculado', document: undefined }));
    });

    it('pedido feito pelo próprio cliente no app libera os dados do cadastro', async () => {
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'] }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([buildOrder()]) },
      });
      const json = jest.fn();
      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Nome Real da Outra Loja', document: '11144477735', email: 'real@cliente.com' }));
    });

    it('perfil de vínculo antigo (sem nome guardado) mostra "Cliente vinculado"', async () => {
      const { routes } = setup({
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'] }) },
        orderRepository: { findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes[PROFILE], { restaurantId: 'r-1', params: { customerId: 'retaguarda_outra' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Cliente vinculado' }));
    });
  });
});
