import type { Request, Response, Server } from 'restify';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { NinetyNineFoodEntregaDispatchService } from '../domain/services/ninety-nine-food-entrega-dispatch.service';
import { NinetyNineFoodApiError, NinetyNineFoodClient } from '../infra/ninety-nine-food-client';
import { NinetyNineFoodEntregaController, toEntregaDispatchError } from './ninety-nine-food-entrega.controller';

type FakeRequest = Partial<Pick<Request, 'params'>> & { restaurantId?: string };
type FakeResponse = Pick<Response, 'json' | 'send'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildApp() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; } };
  return { application: application as unknown as Server, routes };
}

async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse) {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    restaurantId: 'restaurant-1',
    orderType: 'delivery',
    source: '99food',
    status: 'emPreparo',
    ...overrides,
  };
}

function buildRestaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'restaurant-1',
    ninetyNineFoodAuthToken: 'token-abc',
    ninetyNineFoodEntregaActivatedAt: '2026-10-29T00:00:00.000Z',
    ...overrides,
  };
}

describe('NinetyNineFoodEntregaController (specs/0130-integracao-99-entrega REQ-1/REQ-8/REQ-9)', () => {
  function setup(overrides: {
    orderRepository?: Partial<IOrderRepository>;
    restaurantRepository?: Partial<IRestaurantRepository>;
    dispatchService?: { dispatch: jest.Mock };
    client?: Partial<NinetyNineFoodClient>;
    authService?: { ensureFreshAuthToken: jest.Mock };
  } = {}) {
    const orderRepository: Partial<IOrderRepository> = {
      findById: jest.fn().mockResolvedValue(buildOrder()),
      updateEntregaDelivery: jest.fn().mockResolvedValue(buildOrder({ entregaDelivery: { status: 'cancelado' } })),
      ...overrides.orderRepository,
    };
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest.fn().mockResolvedValue(buildRestaurant()),
      activateNinetyNineFoodEntrega: jest.fn().mockResolvedValue(buildRestaurant()),
      saveNinetyNineFoodBinding: jest.fn().mockResolvedValue(buildRestaurant()),
      deactivateNinetyNineFoodEntrega: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodEntregaActivatedAt: undefined })),
      ...overrides.restaurantRepository,
    };
    const dispatchService = overrides.dispatchService ?? { dispatch: jest.fn().mockResolvedValue(buildOrder({ entregaDelivery: { status: 'solicitado' } })) };
    const client: Partial<NinetyNineFoodClient> = {
      activateEntregaService: jest.fn().mockResolvedValue(undefined),
      deactivateEntregaService: jest.fn().mockResolvedValue(undefined),
      cancelEntregaOrder: jest.fn().mockResolvedValue(undefined),
      ...overrides.client,
    };

    const { application, routes } = buildApp();
    new NinetyNineFoodEntregaController(
      orderRepository as IOrderRepository,
      restaurantRepository as IRestaurantRepository,
      dispatchService as unknown as NinetyNineFoodEntregaDispatchService,
      client as NinetyNineFoodClient,
      jest.fn(),
      overrides.authService,
    ).initializeRoutes(application);

    return { orderRepository, restaurantRepository, dispatchService, client, routes };
  }

  describe('ativar (AC-1)', () => {
    it('chama activateEntregaService e persiste ninetyNineFoodEntregaActivatedAt', async () => {
      const { client, restaurantRepository, routes } = setup();
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/99food/entrega/activate'], { restaurantId: 'restaurant-1' }, { json, send: jest.fn() });

      expect(client.activateEntregaService).toHaveBeenCalledWith('token-abc');
      expect(restaurantRepository.activateNinetyNineFoodEntrega).toHaveBeenCalledWith('restaurant-1');
      expect(json).toHaveBeenCalledWith(200, { activated: true });
    });

    it('rejeita sem integração 99Food conectada', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAuthToken: undefined })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/99food/entrega/activate'], { restaurantId: 'restaurant-1' }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });
  });

  // specs/0130 T016 (pedido do usuário, 30/11/2026) — "Desvincular" do 99 Entrega.
  describe('desativar', () => {
    it('desativa na 99 e limpa ninetyNineFoodEntregaActivatedAt', async () => {
      const { client, restaurantRepository, routes } = setup();
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/99food/entrega/deactivate'], { restaurantId: 'restaurant-1' }, { json, send: jest.fn() });

      expect(client.deactivateEntregaService).toHaveBeenCalledWith('token-abc');
      expect(restaurantRepository.deactivateNinetyNineFoodEntrega).toHaveBeenCalledWith('restaurant-1');
      expect(json).toHaveBeenCalledWith(200, { activated: false });
    });

    it('99 recusou a desativação: nada muda do nosso lado', async () => {
      const { restaurantRepository, routes } = setup({ client: { deactivateEntregaService: jest.fn().mockRejectedValue(new Error('99 fora do ar')) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/99food/entrega/deactivate'], { restaurantId: 'restaurant-1' }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow('99 fora do ar');
      expect(restaurantRepository.deactivateNinetyNineFoodEntrega).not.toHaveBeenCalled();
    });

    it('rejeita sem integração 99Food conectada', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAuthToken: undefined })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/99food/entrega/deactivate'], { restaurantId: 'restaurant-1' }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });
  });

  // specs/0130 T018 (pedido do usuário, 30/11/2026) — mensagem que o operador entende, sem o erro técnico.
  describe('mensagem de erro do despacho', () => {
    let errorSpy: jest.SpyInstance;
    beforeEach(() => { errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => errorSpy.mockRestore());

    it('errno 12051 na cotação: avisa que a 99 Entrega não atende o trajeto', async () => {
      const dispatch = jest.fn().mockRejectedValue(new NinetyNineFoodApiError('99Food (POST /v3/entrega/order/estimation) respondeu errno 12051: Entrega service call failed', 12051, '/v3/entrega/order/estimation'));
      const { routes } = setup({ dispatchService: { dispatch } });

      const promise = runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() });

      await expect(promise).rejects.toThrow('A 99 Entrega não atende esse trajeto');
      await expect(promise).rejects.not.toThrow(/errno|estimation/);
    });

    it('outro erro da 99 na criação: mensagem genérica com o código, sem o caminho técnico', () => {
      const error = toEntregaDispatchError(new NinetyNineFoodApiError('99Food (POST /v3/entrega/order/place) respondeu errno 999: x', 999, '/v3/entrega/order/place'), 'order-1');
      expect(error.message).toBe('A 99 recusou criar a entrega (código 999). Tente de novo em instantes ou despache por outro meio.');
    });

    // Achado de homologação (pedido #26): o 12051 também vem da CRIAÇÃO, com outra causa.
    it('errno 12051 na criação da entrega NÃO diz que o trajeto não é atendido', () => {
      const error = toEntregaDispatchError(new NinetyNineFoodApiError('99Food (POST /v3/entrega/order/place) respondeu errno 12051: Entrega service call failed', 12051, '/v3/entrega/order/place'), 'order-1');
      expect(error.message).toBe('A 99 recusou criar a entrega (código 12051). Tente de novo em instantes ou despache por outro meio.');
    });

    it('falha de rede/HTTP: pede pra tentar de novo', () => {
      const error = toEntregaDispatchError(new Error('99Food (POST /v3/entrega/order/estimation) respondeu HTTP 502: bad gateway'), 'order-1');
      expect(error.message).toBe('Não foi possível chamar a 99 Entrega agora. Tente de novo em instantes ou despache por outro meio.');
    });

    it('pedido sem endereço estruturado: mensagem curta, sem o detalhe técnico', () => {
      const error = toEntregaDispatchError(new Error('Pedido sem endereço estruturado do cliente — não é possível despachar 99 Entrega'), 'order-1');
      expect(error.message).toBe('Pedido sem endereço estruturado do cliente.');
    });
  });

  // specs/0130 T019 (achado de homologação 30/11/2026) — o auth_token da loja vale ~50 min.
  describe('renovação do auth_token', () => {
    it('token perto de vencer: renova, persiste e despacha com o token novo', async () => {
      const authService = { ensureFreshAuthToken: jest.fn().mockResolvedValue({ authToken: 'token-novo', refreshed: { authToken: 'token-novo', tokenExpiresAt: '2026-11-30T20:20:00.000Z' } }) };
      const { dispatchService, restaurantRepository, routes } = setup({
        authService,
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAppShopId: 'shop-1', ninetyNineFoodTokenExpiresAt: '2026-11-30T19:17:37.000Z' })) },
      });

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() });

      expect(authService.ensureFreshAuthToken).toHaveBeenCalledWith('shop-1', { authToken: 'token-abc', tokenExpiresAt: '2026-11-30T19:17:37.000Z' });
      expect(restaurantRepository.saveNinetyNineFoodBinding).toHaveBeenCalledWith('restaurant-1', { appShopId: 'shop-1', authToken: 'token-novo', tokenExpiresAt: '2026-11-30T20:20:00.000Z' });
      expect(dispatchService.dispatch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ ninetyNineFoodAuthToken: 'token-novo' }));
    });

    it('token ainda válido: não renova nem grava', async () => {
      const authService = { ensureFreshAuthToken: jest.fn().mockResolvedValue({ authToken: 'token-abc' }) };
      const { client, restaurantRepository, routes } = setup({
        authService,
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAppShopId: 'shop-1' })) },
      });

      await runOperatorChain(routes['POST /restaurants/me/99food/entrega/activate'], { restaurantId: 'restaurant-1' }, { json: jest.fn(), send: jest.fn() });

      expect(client.activateEntregaService).toHaveBeenCalledWith('token-abc');
      expect(restaurantRepository.saveNinetyNineFoodBinding).not.toHaveBeenCalled();
    });
  });

  describe('despachar (AC-2/AC-7)', () => {
    it('AC-2: despacha um pedido elegível', async () => {
      const { dispatchService, routes } = setup();
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json, send: jest.fn() });

      expect(dispatchService.dispatch).toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.anything());
    });

    it('AC-7: recusa pedido que não seja de origem 99food', async () => {
      const { dispatchService, routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
      expect(dispatchService.dispatch).not.toHaveBeenCalled();
    });

    it('AC-7: recusa pedido de retirada (pickup)', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ orderType: 'pickup' })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });

    it('AC-7: recusa pedido já cancelado', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'cancelado' })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });

    it('AC-7: recusa pedido que já tem entrega 99 Entrega despachada', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ entregaDelivery: { status: 'solicitado' } })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });

    it('AC-7: recusa pedido de outro restaurante', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ restaurantId: 'outro' })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });

    it('recusa quando o 99 Entrega não foi ativado', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodEntregaActivatedAt: undefined })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/dispatch'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });
  });

  describe('cancelar (AC-8)', () => {
    it('chama cancelEntregaOrder e persiste status cancelado', async () => {
      const { client, orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ entregaDelivery: { status: 'solicitado', entregaOrderId: 'entrega-99' } })) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/cancel'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json, send: jest.fn() });

      expect(client.cancelEntregaOrder).toHaveBeenCalledWith('token-abc', { entregaOrderId: 'entrega-99' });
      expect(orderRepository.updateEntregaDelivery).toHaveBeenCalledWith('order-1', { status: 'cancelado', entregaOrderId: 'entrega-99' });
      expect(json).toHaveBeenCalledWith(200, expect.anything());
    });

    it('rejeita pedido sem entrega 99 Entrega ativa', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ entregaDelivery: undefined })) } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/99food-entrega/cancel'], { restaurantId: 'restaurant-1', params: { id: 'order-1' } }, { json: jest.fn(), send: jest.fn() }),
      ).rejects.toThrow();
    });
  });
});
