import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiAuthService } from '../infra/rappi-auth.service';
import type { RappiClient } from '../infra/rappi-client';
import type { RappiOrderIngestService } from './rappi-order-ingest.service';
import { RappiPollingWorker } from './rappi-polling-worker';

function setup(overrides: { configured?: boolean; enabled?: boolean; restaurants?: unknown[]; events?: unknown[] } = {}) {
  const client = {
    getNewOrders: jest.fn().mockResolvedValue([{ order_detail: { order_id: 1 } }]),
    getSentOrders: jest.fn().mockResolvedValue([{ order_detail: { order_id: 1 } }, { order_detail: { order_id: 2 } }]),
    getOrderEvents: jest.fn().mockResolvedValue(overrides.events ?? []),
  };
  const authService = {
    isConfigured: jest.fn().mockReturnValue(overrides.configured ?? true),
    withToken: jest.fn((call: (token: string) => unknown) => call('tok')),
  };
  const ingestService = { ingest: jest.fn().mockResolvedValue('created') };
  const orderRepository = {
    findActiveByRestaurant: jest.fn().mockResolvedValue([
      { id: 'o-1', source: 'rappi', rappiOrderId: '1' },
      { id: 'o-2', source: 'ifood' },
    ]),
  };
  const statusSync = { applyMarketplaceStatus: jest.fn() };
  const worker = new RappiPollingWorker(
    { listRappiConnected: jest.fn().mockResolvedValue(overrides.restaurants ?? [{ id: 'r-1' }]) } as unknown as IRestaurantRepository,
    orderRepository as unknown as IOrderRepository,
    { isRappiIntegrationEnabled: jest.fn().mockResolvedValue(overrides.enabled ?? true) } as unknown as IPlatformConfigRepository,
    authService as unknown as RappiAuthService,
    client as unknown as RappiClient,
    ingestService as unknown as RappiOrderIngestService,
    statusSync,
  );
  return { worker, client, ingestService, statusSync };
}

describe('RappiPollingWorker (specs/0308-integracao-rappi REQ-4/REQ-9)', () => {
  it('AC-3: busca pedidos novos e enviados e passa todos pelo ingest (que deduplica)', async () => {
    const { worker, ingestService, client } = setup();
    await worker.run();
    expect(ingestService.ingest).toHaveBeenCalledTimes(3);
    expect(client.getOrderEvents).toHaveBeenCalledWith('tok', '1');
    expect(client.getOrderEvents).toHaveBeenCalledTimes(1);
  });

  it('AC-8: cancelamento no histórico da Rappi cancela o pedido local sem chamar a Rappi de volta', async () => {
    const { worker, statusSync } = setup({ events: [{ event: 'taken_visible_order' }, { event: 'cancel_by_user' }] });
    await worker.run();
    expect(statusSync.applyMarketplaceStatus).toHaveBeenCalledWith('o-1', 'cancelado', 'Cancelado na Rappi (cancel_by_user)');
  });

  it('sem credencial, com switch desligado ou sem loja vinculada não chama a Rappi', async () => {
    for (const overrides of [{ configured: false }, { enabled: false }, { restaurants: [] }]) {
      const { worker, client } = setup(overrides);
      await worker.run();
      expect(client.getNewOrders).not.toHaveBeenCalled();
    }
  });

  it('falha numa etapa não impede as outras', async () => {
    const { worker, client, ingestService } = setup();
    client.getNewOrders.mockRejectedValueOnce(new Error('fora do ar'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await worker.run();
    expect(ingestService.ingest).toHaveBeenCalledTimes(2);
    expect(client.getOrderEvents).toHaveBeenCalled();
  });
});
