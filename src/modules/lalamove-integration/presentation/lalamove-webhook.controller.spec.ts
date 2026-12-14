import type { Request, Response, Server } from 'restify';

import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { ILalamoveConfig } from '../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import type { LalamoveClient } from '../infra/lalamove-client';
import { signLalamoveRequest } from '../infra/lalamove-signer';
import { LalamoveWebhookController } from './lalamove-webhook.controller';

type RouteHandler = (req: Partial<Request>, res: Response) => Promise<void>;

const SECRET = 'sk_test_secret';
const config = { restaurantId: 'r-1', apiKey: 'pk_test_1', apiSecret: SECRET } as ILalamoveConfig;

function buildOrder(delivery: Record<string, unknown>) {
  return {
    id: 'o-1', orderNumber: 1, restaurantId: 'r-1', orderType: 'delivery', status: 'emPreparo',
    lalamoveDelivery: { status: 'solicitado', orderId: 'lala-1', lastEventAt: '2026-12-14T12:00:00.000Z', ...delivery },
  };
}

function signedBody(eventType: string, data: unknown, signWith = SECRET) {
  const timestamp = 1765713600;
  const dataJson = JSON.stringify(data);
  const signature = signLalamoveRequest({ secret: signWith, timestamp: String(timestamp), method: 'POST', path: '/webhooks/lalamove', body: dataJson });
  const rawBody = `{"apiKey":"pk_test_1","timestamp":${timestamp},"signature":"${signature}","eventId":"e-1","eventType":"${eventType}","eventVersion":"v3","data":${dataJson}}`;
  return { rawBody, body: JSON.parse(rawBody) };
}

function setup(order: ReturnType<typeof buildOrder> | null = buildOrder({})) {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { post: (path: string, ...handlers: RouteHandler[]) => { routes[path] = handlers; } } as unknown as Server;
  const orderRepository = {
    findByLalamoveOrderId: jest.fn().mockResolvedValue(order),
    updateLalamoveDelivery: jest.fn().mockResolvedValue(order),
  };
  const ordersController = { markOutForDeliveryViaExternalCourier: jest.fn(), markDeliveredViaExternalCourier: jest.fn() };
  const client = { getDriver: jest.fn().mockResolvedValue({ name: 'João', plateNumber: '***1234' }) };
  new LalamoveWebhookController(
    { findAllByApiKey: jest.fn().mockResolvedValue([config]) } as unknown as ILalamoveConfigRepository,
    orderRepository as unknown as IOrderRepository,
    ordersController,
    client as unknown as LalamoveClient,
  ).initializeRoutes(application);

  async function post(payload: { rawBody: string; body: unknown }) {
    const send = jest.fn();
    for (const handler of routes['/webhooks/lalamove'].slice(1)) await handler({ rawBody: payload.rawBody, body: payload.body } as unknown as Request, { send } as unknown as Response);
    return send;
  }
  return { post, orderRepository, ordersController, client };
}

describe('LalamoveWebhookController (specs/0307-integracao-lalamove)', () => {
  it('teste de conexão (corpo vazio) responde 200', async () => {
    const send = await setup().post({ rawBody: '', body: {} });
    expect(send).toHaveBeenCalledWith(200);
  });

  it('AC-12: assinatura errada responde 401 e não muda o pedido', async () => {
    const { post, orderRepository } = setup();
    const send = await post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'PICKED_UP' } }, 'outro-secret'));
    expect(send).toHaveBeenCalledWith(401);
    expect(orderRepository.updateLalamoveDelivery).not.toHaveBeenCalled();
  });

  it('AC-6: coletado atualiza o selo e leva o pedido para "Saiu para entrega"', async () => {
    const { post, orderRepository, ordersController } = setup();
    await post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'PICKED_UP' }, updatedAt: '2026-12-14T12:10:00.000Z' }));
    expect(orderRepository.updateLalamoveDelivery).toHaveBeenCalledWith('o-1', expect.objectContaining({ status: 'coletado', lastEventAt: '2026-12-14T12:10:00.000Z' }));
    expect(ordersController.markOutForDeliveryViaExternalCourier).toHaveBeenCalledWith('o-1', 'r-1');
    expect(ordersController.markDeliveredViaExternalCourier).not.toHaveBeenCalled();
  });

  it('AC-6: concluído leva para "Entregue" (as transições do OrdersController são atômicas)', async () => {
    const { post, ordersController } = setup();
    await post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'COMPLETED' }, updatedAt: '2026-12-14T12:30:00.000Z' }));
    expect(ordersController.markOutForDeliveryViaExternalCourier).toHaveBeenCalled();
    expect(ordersController.markDeliveredViaExternalCourier).toHaveBeenCalledWith('o-1', 'r-1');
  });

  it('AC-6: motorista aceito guarda nome e placa mascarada', async () => {
    const { post, orderRepository } = setup();
    await post(signedBody('DRIVER_ASSIGNED', { order: { orderId: 'lala-1' }, driver: { driverId: 'd-1', name: 'João', plateNumber: '***1234', phone: '+5511' }, updatedAt: '2026-12-14T12:05:00.000Z' }));
    const saved = orderRepository.updateLalamoveDelivery.mock.calls[0][1];
    expect(saved).toMatchObject({ status: 'aceito', driverId: 'd-1', driver: { name: 'João', plateNumber: '***1234' } });
    expect(JSON.stringify(saved)).not.toContain('+5511');
  });

  it('AC-7: aviso mais antigo que o último aplicado é descartado', async () => {
    const { post, orderRepository, ordersController } = setup(buildOrder({ status: 'coletado', lastEventAt: '2026-12-14T12:20:00.000Z' }));
    await post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'ON_GOING' }, updatedAt: '2026-12-14T12:05:00.000Z' }));
    expect(orderRepository.updateLalamoveDelivery).not.toHaveBeenCalled();
    expect(ordersController.markOutForDeliveryViaExternalCourier).not.toHaveBeenCalled();
  });

  it('AC-7: substituição de pedido passa a apontar para o id novo', async () => {
    const { post, orderRepository } = setup();
    await post(signedBody('ORDER_REPLACED', { order: { orderId: 'lala-2' }, prevOrderId: 'lala-1' }));
    expect(orderRepository.findByLalamoveOrderId).toHaveBeenCalledWith('r-1', 'lala-1');
    expect(orderRepository.updateLalamoveDelivery).toHaveBeenCalledWith('o-1', expect.objectContaining({ orderId: 'lala-2', previousOrderIds: ['lala-1'] }));
  });

  it('REJECTED/EXPIRED viram "sem motorista" (pedido liberado)', async () => {
    const { post, orderRepository } = setup();
    await post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'EXPIRED' }, updatedAt: '2026-12-14T14:00:00.000Z' }));
    expect(orderRepository.updateLalamoveDelivery).toHaveBeenCalledWith('o-1', expect.objectContaining({ status: 'sem_motorista' }));
  });

  it('pedido desconhecido ou erro interno respondem 200 (a Lalamove desliga a URL depois de muitas falhas)', async () => {
    const unknown = setup(null);
    expect(await unknown.post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'x', status: 'COMPLETED' } }))).toHaveBeenCalledWith(200);
    const failing = setup();
    failing.orderRepository.updateLalamoveDelivery.mockRejectedValue(new Error('mongo fora'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await failing.post(signedBody('ORDER_STATUS_CHANGED', { order: { orderId: 'lala-1', status: 'COMPLETED' }, updatedAt: '2026-12-14T15:00:00.000Z' }))).toHaveBeenCalledWith(200);
  });
});
