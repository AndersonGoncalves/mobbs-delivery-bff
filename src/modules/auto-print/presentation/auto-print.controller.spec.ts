import type { Request, Response, Server } from 'restify';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { AutoPrintController } from './auto-print.controller';

type FakeRequest = Partial<Pick<Request, 'params' | 'body'>> & { restaurantId?: string; operatorRole?: string };
type FakeResponse = Pick<Response, 'json' | 'send'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; },
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// Rota do bridge: só 1 middleware (`printApiKeyMiddleware`) antes do handler.
async function runBridgeChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse) {
  for (const handler of handlers.slice(1)) await handler(req, res);
}

// Rota do operador: [firebaseAuthMiddleware, restaurantOperatorMiddleware, requireOperatorRole, handler].
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse) {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1', orderNumber: 38, customerId: 'c-1', restaurantId: 'r-1', items: [], orderType: 'pickup',
    status: 'confirmado', statusHistory: [], subtotal: 0, deliveryFee: 0, discount: 0, total: 0,
    paymentMethod: 'cash', createdAt: '2026-10-13T12:00:00.000Z', ...overrides,
  };
}

function buildRestaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r-1', name: 'Prime Pizza', autoPrintEnabled: true, autoPrintIntervalSeconds: 10, autoPrintApiKey: 'key-1',
    ...overrides,
  };
}

describe('AutoPrintController', () => {
  function setup(overrides: {
    orderRepository?: Partial<IOrderRepository>;
    restaurantRepository?: Partial<IRestaurantRepository>;
    customerRepository?: Partial<ICustomerRepository>;
    paymentStatus?: string;
  } = {}) {
    const orderRepository: Partial<IOrderRepository> = {
      findPendingAutoPrint: jest.fn().mockResolvedValue([buildOrder()]),
      markAutoPrinted: jest.fn().mockResolvedValue(undefined),
      findById: jest.fn().mockResolvedValue(buildOrder()),
      findPendingFiscalPrint: jest.fn().mockResolvedValue([]),
      markFiscalPrinted: jest.fn().mockResolvedValue(undefined),
      findPendingCancelNoticePrint: jest.fn().mockResolvedValue([]),
      markCancelNoticePrinted: jest.fn().mockResolvedValue(undefined),
      ...overrides.orderRepository,
    };
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest.fn().mockResolvedValue(buildRestaurant()),
      regenerateAutoPrintApiKey: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintApiKey: 'new-key' })),
      touchAutoPrintPoll: jest.fn().mockResolvedValue(undefined),
      ...overrides.restaurantRepository,
    };
    const customerRepository: Partial<ICustomerRepository> = {
      findById: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Michelle', email: 'm@x.com', phone: '5585984224877' }),
      ...overrides.customerRepository,
    };
    const { application, routes } = buildApp();
    new AutoPrintController(
      orderRepository as IOrderRepository,
      restaurantRepository as IRestaurantRepository,
      customerRepository as ICustomerRepository,
      jest.fn(),
      jest.fn(),
      { findByOrderId: jest.fn().mockResolvedValue(overrides.paymentStatus ? { status: overrides.paymentStatus } : null) } as never,
    ).initializeRoutes(application);
    return { orderRepository, restaurantRepository, customerRepository, routes };
  }

  it.each(['dono', 'gerente', 'financeiro'])('0176: operador %s confirma impressão manual de forma idempotente sem chave do bridge', async (operatorRole) => {
    const { orderRepository, routes } = setup();
    const req = { restaurantId: 'r-1', operatorRole, params: { id: 'o-1' } };
    const send = jest.fn();
    const handlers = routes['POST /restaurants/me/orders/:id/printed'];
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const handler of handlers.slice(2)) await handler(req, { json: jest.fn(), send });
    }
    expect(orderRepository.markAutoPrinted).toHaveBeenNthCalledWith(1, 'o-1', 'r-1');
    expect(orderRepository.markAutoPrinted).toHaveBeenNthCalledWith(2, 'o-1', 'r-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  it.each(['motoboy', 'garcom'])('0176: %s não confirma impressão manual', async (operatorRole) => {
    const { orderRepository, routes } = setup();
    const handlers = routes['POST /restaurants/me/orders/:id/printed'];
    await expect(handlers[2]({ restaurantId: 'r-1', operatorRole }, { json: jest.fn(), send: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.markAutoPrinted).not.toHaveBeenCalled();
  });

  it.each([null, buildOrder({ restaurantId: 'other-restaurant' })])('0176: impressão manual não registra pedido ausente ou de outro tenant', async (order) => {
    const { orderRepository, routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(order) } });
    await expect(runOperatorChain(
      routes['POST /restaurants/me/orders/:id/printed'],
      { restaurantId: 'r-1', params: { id: 'o-1' } },
      { json: jest.fn(), send: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 404 });
    expect(orderRepository.markAutoPrinted).not.toHaveBeenCalled();
  });

  it('GET .../print-queue/pending devolve os pedidos formatados e o intervalo de consulta', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runBridgeChain(routes['GET /restaurants/me/print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

    expect(orderRepository.findPendingAutoPrint).toHaveBeenCalledWith('r-1', 5);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      pollIntervalSeconds: 10,
      orders: [expect.objectContaining({ orderId: 'o-1', lines: expect.any(Array) })],
    }));
  });

  // specs/0156-filtro-idade-impressao-automatica REQ-1.
  it('specs/0156: repassa autoPrintMaxAgeMinutes configurado pra findPendingAutoPrint', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintMaxAgeMinutes: 20 })) },
    });

    await runBridgeChain(routes['GET /restaurants/me/print-queue/pending'], { restaurantId: 'r-1' }, { json: jest.fn(), send: jest.fn() });

    expect(orderRepository.findPendingAutoPrint).toHaveBeenCalledWith('r-1', 20);
  });

  it('GET .../print-queue/pending sem pedidos pendentes devolve lista vazia', async () => {
    const { routes } = setup({ orderRepository: { findPendingAutoPrint: jest.fn().mockResolvedValue([]) } });
    const json = jest.fn();

    await runBridgeChain(routes['GET /restaurants/me/print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ orders: [] }));
  });

  it('specs/0143 T004: com autoPrintEnabled desligado, devolve lista vazia sem consultar a fila', async () => {
    const { orderRepository, routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintEnabled: false })) } });
    const json = jest.fn();

    await runBridgeChain(routes['GET /restaurants/me/print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

    expect(orderRepository.findPendingAutoPrint).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, { pollIntervalSeconds: 10, orders: [] });
  });

  it('POST .../print-queue/:orderId/printed marca como impresso (idempotente)', async () => {
    const { orderRepository, routes } = setup();
    const send = jest.fn();

    await runBridgeChain(
      routes['POST /restaurants/me/print-queue/:orderId/printed'],
      { restaurantId: 'r-1', params: { orderId: 'o-1' } },
      { json: jest.fn(), send },
    );

    expect(orderRepository.markAutoPrinted).toHaveBeenCalledWith('o-1', 'r-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  // Pedido explícito do usuário (16/11/2026) — fila do cupom fiscal simplificado.
  describe('GET/POST .../fiscal-print-queue (cupom fiscal simplificado)', () => {
    function buildFiscalOrder(overrides: Record<string, unknown> = {}) {
      return buildOrder({
        status: 'saiuParaEntrega',
        fiscal: { status: 'emitido', ref: 'o-1', number: '123', series: '1', accessKey: '1'.repeat(44), qrCode: 'https://qr.example' },
        ...overrides,
      });
    }

    it('GET .../fiscal-print-queue/pending devolve os pedidos com nota emitida pendente de impressão', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findPendingFiscalPrint: jest.fn().mockResolvedValue([buildFiscalOrder()]) },
      });
      const json = jest.fn();

      await runBridgeChain(routes['GET /restaurants/me/fiscal-print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

      expect(orderRepository.findPendingFiscalPrint).toHaveBeenCalledWith('r-1', 5);
      expect(json).toHaveBeenCalledWith(200, { orders: [expect.objectContaining({ orderId: 'o-1', lines: expect.any(Array) })] });
    });

    it('GET .../fiscal-print-queue/pending sem pendências devolve lista vazia', async () => {
      const { routes } = setup({ orderRepository: { findPendingFiscalPrint: jest.fn().mockResolvedValue([]) } });
      const json = jest.fn();

      await runBridgeChain(routes['GET /restaurants/me/fiscal-print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

      expect(json).toHaveBeenCalledWith(200, { orders: [] });
    });

    // Achado da revisão (16/11/2026) — sem a mesma janela de idade do ticket normal, a bridge
    // reconectando depois de ficar offline imprimiria todas as notas represadas de uma vez.
    it('repassa autoPrintMaxAgeMinutes configurado pra findPendingFiscalPrint (mesma janela do ticket normal)', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintMaxAgeMinutes: 20 })) },
      });

      await runBridgeChain(routes['GET /restaurants/me/fiscal-print-queue/pending'], { restaurantId: 'r-1' }, { json: jest.fn(), send: jest.fn() });

      expect(orderRepository.findPendingFiscalPrint).toHaveBeenCalledWith('r-1', 20);
    });

    it('com autoPrintEnabled desligado, devolve lista vazia sem consultar a fila fiscal', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintEnabled: false })) },
      });
      const json = jest.fn();

      await runBridgeChain(routes['GET /restaurants/me/fiscal-print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

      expect(orderRepository.findPendingFiscalPrint).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, { orders: [] });
    });

    it('POST .../fiscal-print-queue/:orderId/printed marca como impresso (idempotente)', async () => {
      const { orderRepository, routes } = setup();
      const send = jest.fn();

      await runBridgeChain(
        routes['POST /restaurants/me/fiscal-print-queue/:orderId/printed'],
        { restaurantId: 'r-1', params: { orderId: 'o-1' } },
        { json: jest.fn(), send },
      );

      expect(orderRepository.markFiscalPrinted).toHaveBeenCalledWith('o-1', 'r-1');
      expect(send).toHaveBeenCalledWith(204);
    });
  });

  it('POST .../auto-print/regenerate-key gera e devolve a nova chave', async () => {
    const { restaurantRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['POST /restaurants/me/auto-print/regenerate-key'], { restaurantId: 'r-1' }, { json, send: jest.fn() });

    expect(restaurantRepository.regenerateAutoPrintApiKey).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, { autoPrintApiKey: 'new-key' });
  });

  describe('GET .../orders/:orderId/receipt-lines (specs/0147-impressao-manual-direta-bridge)', () => {
    it('AC-1: devolve as linhas do recibo pro pedido (delivery/pickup)', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ orderType: 'pickup' })) } });
      const json = jest.fn();

      await runOperatorChain(
        routes['GET /restaurants/me/orders/:orderId/receipt-lines'],
        { restaurantId: 'r-1', params: { orderId: 'o-1' } },
        { json, send: jest.fn() },
      );

      expect(json).toHaveBeenCalledWith(200, { lines: expect.any(Array) });
    });

    it('AC-1: 422 pra pedido de mesa/balcão', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ orderType: 'table' })) } });

      await expect(
        runOperatorChain(
          routes['GET /restaurants/me/orders/:orderId/receipt-lines'],
          { restaurantId: 'r-1', params: { orderId: 'o-1' } },
          { json: jest.fn(), send: jest.fn() },
        ),
      ).rejects.toThrow();
    });

    it('AC-1: 404 quando o pedido não existe', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(null) } });

      await expect(
        runOperatorChain(
          routes['GET /restaurants/me/orders/:orderId/receipt-lines'],
          { restaurantId: 'r-1', params: { orderId: 'inexistente' } },
          { json: jest.fn(), send: jest.fn() },
        ),
      ).rejects.toThrow();
    });

    it('AC-1: 404 quando o pedido é de outro restaurante', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ restaurantId: 'outro-restaurante' })) } });

      await expect(
        runOperatorChain(
          routes['GET /restaurants/me/orders/:orderId/receipt-lines'],
          { restaurantId: 'r-1', params: { orderId: 'o-1' } },
          { json: jest.fn(), send: jest.fn() },
        ),
      ).rejects.toThrow();
    });
  });

  // specs/0239 — hora da consulta do bridge (REQ-1/AC-1) e estado da impressão pra bolinha do menu (REQ-2).
  describe('specs/0239: indicador da impressão automática', () => {
    it('AC-1: várias consultas seguidas do bridge gravam a hora uma vez só (trava de 1 min)', async () => {
      const { restaurantRepository, routes } = setup();
      const handlers = routes['GET /restaurants/me/print-queue/pending'];
      for (let poll = 0; poll < 5; poll++) {
        await runBridgeChain(handlers, { restaurantId: 'r-1' }, { json: jest.fn(), send: jest.fn() });
      }
      expect(restaurantRepository.touchAutoPrintPoll).toHaveBeenCalledTimes(1);
      expect(restaurantRepository.touchAutoPrintPoll).toHaveBeenCalledWith('r-1', expect.any(String));
    });

    it('AC-2: ligada, bridge consultou agora e nada atrasado -> ok', async () => {
      const { routes } = setup({
        orderRepository: { findPendingAutoPrint: jest.fn().mockResolvedValue([]) },
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({ isActive: true, autoPrintLastPolledAt: new Date().toISOString() })),
        },
      });
      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/auto-print/status'], { restaurantId: 'r-1', operatorRole: 'financeiro' }, { json, send: jest.fn() });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ state: 'ok', latePendingCount: 0 }));
    });

    it('AC-3: pedido confirmado há 3 min sem imprimir, bridge consultando -> late', async () => {
      const confirmedAt = new Date(Date.now() - 3 * 60_000).toISOString();
      const { routes } = setup({
        orderRepository: {
          findPendingAutoPrint: jest.fn().mockResolvedValue([buildOrder({ statusHistory: [{ status: 'confirmado', changedAt: confirmedAt }] })]),
        },
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({ isActive: true, autoPrintLastPolledAt: new Date().toISOString() })),
        },
      });
      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/auto-print/status'], { restaurantId: 'r-1', operatorRole: 'dono' }, { json, send: jest.fn() });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ state: 'late', latePendingCount: 1 }));
    });

    it('AC-6: desligada -> off, sem consultar a fila', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintEnabled: false })) },
      });
      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/auto-print/status'], { restaurantId: 'r-1', operatorRole: 'dono' }, { json, send: jest.fn() });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ state: 'off' }));
      expect(orderRepository.findPendingAutoPrint).not.toHaveBeenCalled();
    });
  });

  describe('specs/0249 S68 — fila de avisos de cancelamento', () => {
    const cancelled = () => buildOrder({
      id: 'o-51', orderNumber: 51, status: 'cancelado', autoPrintStatus: 'printed',
      statusHistory: [{ status: 'cancelado', changedAt: '2026-12-04T11:22:30.000Z', reason: 'Cliente desistiu' }],
    });

    it('lista os avisos pendentes com as linhas prontas, usando a janela da impressão automática', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findPendingCancelNoticePrint: jest.fn().mockResolvedValue([cancelled()]) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintMaxAgeMinutes: 7 })) },
      });
      const json = jest.fn();
      await runBridgeChain(routes['GET /restaurants/me/cancel-print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });
      expect(orderRepository.findPendingCancelNoticePrint).toHaveBeenCalledWith('r-1', 7);
      const body = json.mock.calls[0][1];
      expect(body.orders).toHaveLength(1);
      expect(body.orders[0].orderId).toBe('o-51');
      expect(body.orders[0].lines.map((line: { text: string }) => line.text)).toContain('PEDIDO #51 CANCELADO');
    });

    it('com a impressão automática desligada, a fila vem vazia', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintEnabled: false })) },
      });
      const json = jest.fn();
      await runBridgeChain(routes['GET /restaurants/me/cancel-print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });
      expect(json).toHaveBeenCalledWith(200, { orders: [] });
      expect(orderRepository.findPendingCancelNoticePrint).not.toHaveBeenCalled();
    });

    it('confirmar o aviso impresso marca o pedido (idempotente)', async () => {
      const { orderRepository, routes } = setup();
      const send = jest.fn();
      await runBridgeChain(routes['POST /restaurants/me/cancel-print-queue/:orderId/printed'], { restaurantId: 'r-1', params: { orderId: 'o-51' } }, { json: jest.fn(), send });
      expect(orderRepository.markCancelNoticePrinted).toHaveBeenCalledWith('o-51', 'r-1');
      expect(send).toHaveBeenCalledWith(204);
    });
  });

  describe('specs/0249 S69 — situação do pagamento no cupom', () => {
    it('Pix aprovado sai "PAGO ONLINE" na fila automática', async () => {
      const { routes } = setup({
        paymentStatus: 'aprovado',
        orderRepository: { findPendingAutoPrint: jest.fn().mockResolvedValue([buildOrder({ paymentMethod: 'pix', total: 30 })]) },
      });
      const json = jest.fn();
      await runBridgeChain(routes['GET /restaurants/me/print-queue/pending'], { restaurantId: 'r-1' }, { json, send: jest.fn() });
      const texts = json.mock.calls[0][1].orders[0].lines.map((line: { text: string }) => line.text);
      expect(texts).toContain('PAGO ONLINE - nao cobrar');
    });

    it('Pix pendente sai "A COBRAR" na impressão direta', async () => {
      const { routes } = setup({
        paymentStatus: 'pendente',
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', total: 30 })) },
      });
      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/orders/:orderId/receipt-lines'], { restaurantId: 'r-1', params: { orderId: 'o-1' } }, { json, send: jest.fn() });
      expect(json.mock.calls[0][1].lines.map((line: { text: string }) => line.text)).toContain('A COBRAR: R$30,00');
    });
  });
});

