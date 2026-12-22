import type { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { RappiOrderIngestService } from './rappi-order-ingest.service';
import type { RappiOrderPayload } from './rappi-order-mapper';

const PAYLOAD: RappiOrderPayload = {
  order_detail: { order_id: 123, delivery_method: 'delivery', items: [{ name: 'Pizza', price: 40 }], totals: { total_order: 40 } },
  customer: { first_name: 'Ana', phone_number: '11999990000' },
  store: { internal_id: 9001 },
};

function setup(overrides: { enabled?: boolean; existing?: unknown; restaurant?: unknown } = {}) {
  const orderRepository = {
    findByRappiOrderId: jest.fn().mockResolvedValue(overrides.existing ?? null),
    create: jest.fn().mockResolvedValue({ id: 'o-1' }),
  };
  const restaurantRepository = { findByRappiStoreId: jest.fn().mockResolvedValue(overrides.restaurant === undefined ? { id: 'r-1' } : overrides.restaurant) };
  const customerRepository = { createStandalone: jest.fn().mockResolvedValue({ id: 'c-1' }) };
  const platformConfigRepository = { isRappiIntegrationEnabled: jest.fn().mockResolvedValue(overrides.enabled ?? true) };
  const service = new RappiOrderIngestService(
    restaurantRepository as unknown as IRestaurantRepository,
    customerRepository as unknown as ICustomerRepository,
    orderRepository as unknown as IOrderRepository,
    platformConfigRepository as unknown as IPlatformConfigRepository,
  );
  return { service, orderRepository, restaurantRepository, customerRepository };
}

describe('RappiOrderIngestService (specs/0308-integracao-rappi REQ-4/REQ-5)', () => {
  it('AC-4: loja vinculada cria o pedido com origem rappi e cliente avulso', async () => {
    const { service, orderRepository, restaurantRepository, customerRepository } = setup();

    await expect(service.ingest(PAYLOAD)).resolves.toBe('created');
    expect(restaurantRepository.findByRappiStoreId).toHaveBeenCalledWith('9001');
    expect(customerRepository.createStandalone).toHaveBeenCalledWith('Ana', '11999990000', 'r-1');
    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 'r-1', customerId: 'c-1', source: 'rappi', rappiOrderId: '123', total: 40 }));
  });

  it('AC-3: pedido já existente (webhook + polling) não é criado de novo', async () => {
    const { service, orderRepository } = setup({ existing: { id: 'o-1' } });
    await expect(service.ingest(PAYLOAD)).resolves.toBe('duplicate');
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  it('ADR-3: switch global desligado ignora o pedido', async () => {
    const { service, orderRepository } = setup({ enabled: false });
    await expect(service.ingest(PAYLOAD)).resolves.toBe('disabled');
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  it('loja sem restaurante vinculado ou payload sem ids é ignorado', async () => {
    const unknown = setup({ restaurant: null });
    await expect(unknown.service.ingest(PAYLOAD)).resolves.toBe('unknown-store');
    expect(unknown.orderRepository.create).not.toHaveBeenCalled();

    const invalid = setup();
    await expect(invalid.service.ingest({ order_detail: {} })).resolves.toBe('invalid');
  });
});
