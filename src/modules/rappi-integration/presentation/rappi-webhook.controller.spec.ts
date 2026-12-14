import type { Request, Response, Server } from 'restify';

import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiOrderIngestService } from '../domain/rappi-order-ingest.service';
import { computeRappiSignature } from '../domain/rappi-signature';
import { RappiWebhookController } from './rappi-webhook.controller';

type RouteHandler = (req: Request, res: Response) => Promise<void>;
const SECRET = 'whsec-1';

function setup(overrides: { enabled?: boolean; restaurant?: unknown; order?: unknown } = {}) {
  const routes: Record<string, RouteHandler[]> = {};
  const application = { post: (path: string, ...handlers: RouteHandler[]) => { routes[path] = handlers; } } as unknown as Server;
  const ingestService = { ingest: jest.fn().mockResolvedValue('created') };
  const orderRepository = { findByRappiOrderId: jest.fn().mockResolvedValue(overrides.order === undefined ? { id: 'o-1' } : overrides.order) };
  const restaurantRepository = { findByRappiStoreId: jest.fn().mockResolvedValue(overrides.restaurant === undefined ? { id: 'r-1' } : overrides.restaurant) };
  const statusSync = { applyMarketplaceStatus: jest.fn() };
  new RappiWebhookController(
    SECRET,
    ingestService as unknown as RappiOrderIngestService,
    orderRepository as unknown as IOrderRepository,
    restaurantRepository as unknown as IRestaurantRepository,
    { isRappiIntegrationEnabled: jest.fn().mockResolvedValue(overrides.enabled ?? true) } as unknown as IPlatformConfigRepository,
    statusSync,
  ).initializeRoutes(application);

  async function post(event: string, payload: unknown, sign = true) {
    const rawBody = JSON.stringify(payload);
    const signature = sign ? `t=1700000000,sign=${computeRappiSignature(SECRET, '1700000000', rawBody)}` : 't=1700000000,sign=00';
    const json = jest.fn();
    const send = jest.fn();
    const req = { rawBody, query: { event }, header: (name: string) => (name === 'Rappi-Signature' ? signature : undefined) } as unknown as Request;
    for (const handler of routes['/webhooks/rappi'].slice(1)) await handler(req, { json, send } as unknown as Response);
    return { json, send };
  }
  return { post, ingestService, statusSync };
}

describe('RappiWebhookController (specs/0308-integracao-rappi REQ-4/REQ-9/REQ-10)', () => {
  it('AC-3: assinatura inválida responde 401 e não cria pedido', async () => {
    const { post, ingestService } = setup();
    const { send } = await post('NEW_ORDER', { order_detail: { order_id: 1 } }, false);
    expect(send).toHaveBeenCalledWith(401);
    expect(ingestService.ingest).not.toHaveBeenCalled();
  });

  it('AC-4: NEW_ORDER assinado passa pelo ingest e responde 200', async () => {
    const { post, ingestService } = setup();
    const payload = { order_detail: { order_id: 1 }, store: { internal_id: 9 } };
    const { json } = await post('NEW_ORDER', payload);
    expect(ingestService.ingest).toHaveBeenCalledWith(payload);
    expect(json).toHaveBeenCalledWith(200, { status: 'OK' });
  });

  it('AC-8: ORDER_EVENT_CANCEL cancela o pedido local com "Cancelado na Rappi"', async () => {
    const { post, statusSync } = setup();
    await post('ORDER_EVENT_CANCEL', { event: 'cancel_by_user', order_id: 1, store_id: 9 });
    expect(statusSync.applyMarketplaceStatus).toHaveBeenCalledWith('o-1', 'cancelado', 'Cancelado na Rappi (cancel_by_user)');
  });

  it('ORDER_OTHER_EVENT close_order leva o pedido para "entregue"; evento sem efeito não muda nada', async () => {
    const { post, statusSync } = setup();
    jest.spyOn(console, 'info').mockImplementation(() => undefined);
    await post('ORDER_OTHER_EVENT', { event: 'close_order', order_id: 1, store_id: 9 });
    await post('ORDER_OTHER_EVENT', { event: 'arrive', order_id: 1, store_id: 9 });
    expect(statusSync.applyMarketplaceStatus).toHaveBeenCalledTimes(1);
    expect(statusSync.applyMarketplaceStatus).toHaveBeenCalledWith('o-1', 'entregue', undefined);
  });

  it('AC-9: PING de loja vinculada responde status OK; loja desconhecida ou switch desligado, NOT_OK', async () => {
    const linked = await setup().post('PING', { store_id: 9 });
    expect(linked.json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'OK' }));

    const unknown = await setup({ restaurant: null }).post('PING', { store_id: 9 });
    expect(unknown.json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'NOT_OK' }));

    const disabled = await setup({ enabled: false }).post('PING', { store_id: 9 });
    expect(disabled.json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'NOT_OK' }));
  });

  it('erro interno responde 200 (o polling cobre)', async () => {
    const { post, ingestService } = setup();
    ingestService.ingest.mockRejectedValueOnce(new Error('banco fora'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { json } = await post('NEW_ORDER', { order_detail: { order_id: 1 } });
    expect(json).toHaveBeenCalledWith(200, { status: 'OK' });
  });
});
