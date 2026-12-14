import type { OrderStatus } from '../../orders/domain/entities/order.entity';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiAuthService } from '../infra/rappi-auth.service';
import type { RappiClient } from '../infra/rappi-client';
import type { RappiOrderIngestService } from './rappi-order-ingest.service';
import { isRappiCancelEvent, RAPPI_CANCELLED_REASON } from './rappi-status-mapping';

export interface RappiStatusSync {
  applyMarketplaceStatus(orderId: string, target: OrderStatus, reason?: string): Promise<void>;
}

/**
 * specs/0308-integracao-rappi REQ-4/REQ-9 — contingência do webhook (plan.md ADR-1). Roda em
 * `main.ts` com intervalo ≥ 45 s (exigência da Rappi) e só faz algo com o switch ligado, a
 * credencial configurada e ao menos uma loja vinculada:
 * 1. pedidos novos (`GET orders`) e enviados nos últimos 10 min (`orders/status/sent`) → ingest
 *    (dedupe por `rappiOrderId`, então webhook + polling nunca duplicam);
 * 2. pedidos Rappi ainda abertos → `GET orders/{id}/events`, para pegar cancelamento feito do lado
 *    da Rappi se o webhook `ORDER_EVENT_CANCEL` não chegou.
 * Cada etapa/pedido falha isolado (só log), igual ao `IFoodPollingWorker`.
 */
export class RappiPollingWorker {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly platformConfigRepository: IPlatformConfigRepository,
    private readonly authService: RappiAuthService,
    private readonly client: RappiClient,
    private readonly ingestService: RappiOrderIngestService,
    private readonly statusSync: RappiStatusSync,
  ) {}

  async run(): Promise<void> {
    if (!this.authService.isConfigured()) return;
    if (!(await this.platformConfigRepository.isRappiIntegrationEnabled())) return;
    const restaurants = await this.restaurantRepository.listRappiConnected();
    if (restaurants.length === 0) return;

    for (const fetchOrders of [
      (token: string) => this.client.getNewOrders(token),
      (token: string) => this.client.getSentOrders(token),
    ]) {
      try {
        const orders = await this.authService.withToken(fetchOrders);
        for (const order of orders) {
          try {
            await this.ingestService.ingest(order);
          } catch (error) {
            console.error(`[rappi-integration] erro criando o pedido ${order.order_detail?.order_id} pelo polling:`, error);
          }
        }
      } catch (error) {
        console.error('[rappi-integration] erro no polling de pedidos da Rappi:', error);
      }
    }

    for (const restaurant of restaurants) {
      try {
        const open = (await this.orderRepository.findActiveByRestaurant(restaurant.id)).filter(
          (order) => order.source === 'rappi' && order.rappiOrderId,
        );
        for (const order of open) {
          const events = await this.authService.withToken((token) => this.client.getOrderEvents(token, order.rappiOrderId!));
          const cancel = events.find((event) => isRappiCancelEvent(event.event));
          if (cancel) {
            await this.statusSync.applyMarketplaceStatus(order.id, 'cancelado', `${RAPPI_CANCELLED_REASON} (${cancel.event})`);
          }
        }
      } catch (error) {
        console.error(`[rappi-integration] erro conferindo eventos dos pedidos do restaurante ${restaurant.id}:`, error);
      }
    }
  }
}
