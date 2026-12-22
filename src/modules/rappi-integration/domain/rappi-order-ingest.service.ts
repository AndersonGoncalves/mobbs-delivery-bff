import type { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { mapRappiOrderToNewOrderInput, rappiCustomerName, RappiOrderPayload } from './rappi-order-mapper';

export type RappiIngestResult = 'created' | 'duplicate' | 'unknown-store' | 'disabled' | 'invalid';

/**
 * specs/0308-integracao-rappi REQ-4/REQ-5 — cria o pedido interno de um pedido da Rappi. Usado pelo
 * webhook `NEW_ORDER` e pelo polling de contingência: o dedupe por `rappiOrderId` garante um pedido
 * só, venha por onde vier. Diferente das outras integrações, o switch global também trava aqui
 * (plan.md ADR-3): sem ele ligado, nenhum pedido da Rappi aparece.
 */
export class RappiOrderIngestService {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly platformConfigRepository: IPlatformConfigRepository,
  ) {}

  async ingest(payload: RappiOrderPayload): Promise<RappiIngestResult> {
    const orderId = payload.order_detail?.order_id;
    const storeId = payload.store?.internal_id;
    if (orderId === undefined || orderId === null || orderId === '' || storeId === undefined || storeId === null) return 'invalid';

    if (!(await this.platformConfigRepository.isRappiIntegrationEnabled())) {
      console.warn(`[rappi-integration] pedido ${orderId} ignorado: integração Rappi desligada na plataforma.`);
      return 'disabled';
    }

    if (await this.orderRepository.findByRappiOrderId(String(orderId))) return 'duplicate';

    const restaurant = await this.restaurantRepository.findByRappiStoreId(String(storeId));
    if (!restaurant) {
      console.warn(`[rappi-integration] pedido ${orderId} da loja ${storeId} sem restaurante vinculado.`);
      return 'unknown-store';
    }

    const customer = await this.customerRepository.createStandalone(rappiCustomerName(payload), payload.customer?.phone_number || undefined, restaurant.id);
    await this.orderRepository.create(mapRappiOrderToNewOrderInput(payload, restaurant.id, customer.id));
    return 'created';
  }
}
