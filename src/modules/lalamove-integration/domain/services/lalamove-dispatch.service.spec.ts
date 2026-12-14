import type { IOrderRepository } from '../../../orders/domain/repositories/order.repository.interface';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { ICustomerRepository } from '../../../customers/domain/repositories/customer.repository.interface';
import type { IOrder } from '../../../orders/domain/entities/order.entity';
import { LalamoveApiError, LalamoveClient } from '../../infra/lalamove-client';
import type { ILalamoveConfig } from '../entities/lalamove-config.entity';
import { LalamoveAddressNotFoundError, LalamoveDispatchService, LalamoveQuotationExpiredError } from './lalamove-dispatch.service';

const NOW = Date.parse('2026-12-14T12:00:00.000Z');

function buildOrder(overrides: Partial<IOrder> = {}): IOrder {
  return {
    id: 'o-1', orderNumber: 42, customerId: 'c-1', restaurantId: 'r-1', items: [], orderType: 'delivery',
    status: 'emPreparo', statusHistory: [], subtotal: 30, deliveryFee: 5, discount: 0, total: 35,
    paymentMethod: 'pix', createdAt: new Date(NOW).toISOString(), deliveryAddress: 'Rua A, 10 - Centro',
    ...overrides,
  } as IOrder;
}

const config: ILalamoveConfig = {
  restaurantId: 'r-1', apiKey: 'pk_test_1', apiSecret: 'sk_test_1', environment: 'sandbox',
  pickup: { address: 'Rua do Restaurante, 1', lat: -23.5, lng: -46.6 }, serviceType: 'LALAGO', city: 'São Paulo',
  cityServed: true, webhookRegistered: true, createdAt: '', updatedAt: '',
};

function quotation(id: string, expiresAt: string) {
  return {
    quotationId: id, expiresAt, serviceType: 'LALAGO',
    stops: [{ stopId: 's-1' }, { stopId: 's-2' }],
    priceBreakdown: { total: '18.50', currency: 'BRL' }, distance: { value: '3200', unit: 'm' },
  };
}

function setup(clientOverrides: Partial<Record<keyof LalamoveClient, jest.Mock>> = {}, geocode = jest.fn().mockResolvedValue({ lat: -23.55, lng: -46.63 })) {
  let now = NOW;
  const orderRepository = { updateLalamoveDelivery: jest.fn().mockImplementation(async (_id, delivery) => buildOrder({ lalamoveDelivery: delivery })) };
  const restaurantRepository = { findById: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria', phone: '5511999990000', address: { city: 'São Paulo', state: 'SP' } }) };
  const customerRepository = { findById: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Ana', phone: '5511988887777' }) };
  const client = {
    createQuotation: jest.fn().mockResolvedValueOnce(quotation('q-1', new Date(NOW + 5 * 60_000).toISOString())).mockResolvedValue(quotation('q-2', new Date(NOW + 20 * 60_000).toISOString())),
    placeOrder: jest.fn().mockResolvedValue({ orderId: 'lala-1', status: 'ASSIGNING_DRIVER', shareLink: 'https://share/1', priceBreakdown: { total: '18.50', currency: 'BRL' } }),
    cancelOrder: jest.fn().mockResolvedValue(undefined),
    ...clientOverrides,
  };
  const service = new LalamoveDispatchService(
    orderRepository as unknown as IOrderRepository,
    restaurantRepository as unknown as IRestaurantRepository,
    customerRepository as unknown as ICustomerRepository,
    { geocode },
    client as unknown as LalamoveClient,
    () => now,
  );
  return { service, client, orderRepository, geocode, advance: (ms: number) => { now += ms; } };
}

describe('LalamoveDispatchService (specs/0307-integracao-lalamove)', () => {
  it('AC-3: cota com as coordenadas da coleta e do endereço do pedido e devolve preço, distância e veículo', async () => {
    const { service, client, geocode } = setup();
    const quote = await service.quote(buildOrder(), config);
    expect(geocode).toHaveBeenCalledWith('Rua A, 10 - Centro, São Paulo - SP');
    expect(client.createQuotation.mock.calls[0][1].stops[0].coordinates).toEqual({ lat: '-23.5', lng: '-46.6' });
    expect(quote).toMatchObject({ quotationId: 'q-1', total: '18.50', currency: 'BRL', distance: '3200 m', serviceType: 'LALAGO' });
  });

  it('REQ-11: endereço que não dá para localizar vira erro claro, sem chamar a Lalamove', async () => {
    const { service, client } = setup({}, jest.fn().mockResolvedValue(null));
    await expect(service.quote(buildOrder(), config)).rejects.toBeInstanceOf(LalamoveAddressNotFoundError);
    expect(client.createQuotation).not.toHaveBeenCalled();
  });

  it('AC-3: confirmar dentro do prazo cria o pedido com os stopIds, telefones E.164 e grava "solicitado"', async () => {
    const { service, client, orderRepository } = setup();
    await service.quote(buildOrder(), config);
    const order = await service.dispatch(buildOrder(), config, 'q-1');
    expect(client.placeOrder.mock.calls[0][1]).toMatchObject({
      quotationId: 'q-1',
      sender: { stopId: 's-1', name: 'Pizzaria', phone: '+5511999990000' },
      recipient: { stopId: 's-2', name: 'Ana', phone: '+5511988887777', remarks: 'Pedido #42' },
    });
    expect(orderRepository.updateLalamoveDelivery).toHaveBeenCalledWith('o-1', expect.objectContaining({ status: 'solicitado', orderId: 'lala-1', shareLink: 'https://share/1', priceTotal: '18.50' }));
    expect(order.lalamoveDelivery?.status).toBe('solicitado');
  });

  it('AC-4: cotação com mais de 5 minutos não despacha; devolve uma cotação nova', async () => {
    const { service, client, advance } = setup();
    await service.quote(buildOrder(), config);
    advance(5 * 60_000 + 1);
    const error = await service.dispatch(buildOrder(), config, 'q-1').catch((e) => e);
    expect(error).toBeInstanceOf(LalamoveQuotationExpiredError);
    expect(error.newQuote.quotationId).toBe('q-2');
    expect(client.placeOrder).not.toHaveBeenCalled();
  });

  it('AC-4: cotação desconhecida (ex. BFF reiniciado) ou de outro pedido também pede nova confirmação', async () => {
    const { service, client } = setup();
    await service.quote(buildOrder(), config);
    await expect(service.dispatch(buildOrder({ id: 'o-2' }), config, 'q-1')).rejects.toBeInstanceOf(LalamoveQuotationExpiredError);
    await expect(service.dispatch(buildOrder(), config, 'nao-existe')).rejects.toBeInstanceOf(LalamoveQuotationExpiredError);
    expect(client.placeOrder).not.toHaveBeenCalled();
  });

  it('AC-4: a Lalamove dizendo ERR_INVALID_QUOTATION_ID também vira cotação nova', async () => {
    const { service } = setup({ placeOrder: jest.fn().mockRejectedValue(new LalamoveApiError('x', 422, 'ERR_INVALID_QUOTATION_ID')) });
    await service.quote(buildOrder(), config);
    await expect(service.dispatch(buildOrder(), config, 'q-1')).rejects.toBeInstanceOf(LalamoveQuotationExpiredError);
  });

  it('AC-9: cancelar chama a Lalamove e marca "cancelado"; recusa da Lalamove sobe sem mudar o pedido', async () => {
    const { service, client, orderRepository } = setup();
    const dispatched = buildOrder({ lalamoveDelivery: { status: 'solicitado', orderId: 'lala-1' } });
    await service.cancel(dispatched, config);
    expect(client.cancelOrder).toHaveBeenCalledWith({ apiKey: 'pk_test_1', apiSecret: 'sk_test_1' }, 'lala-1');
    expect(orderRepository.updateLalamoveDelivery).toHaveBeenCalledWith('o-1', expect.objectContaining({ status: 'cancelado' }));

    const refused = setup({ cancelOrder: jest.fn().mockRejectedValue(new LalamoveApiError('x', 409, 'ERR_CANCELLATION_FORBIDDEN')) });
    await expect(refused.service.cancel(dispatched, config)).rejects.toMatchObject({ errorId: 'ERR_CANCELLATION_FORBIDDEN' });
    expect(refused.orderRepository.updateLalamoveDelivery).not.toHaveBeenCalled();
  });
});
