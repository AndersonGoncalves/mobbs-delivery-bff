import { MercadoPagoClient } from '../../../payments-mercadopago/infra/mercado-pago-client';
import { PendingMercadoPagoPixCanceller } from './pending-mercado-pago-pix-canceller';
import type { IPaymentRepository } from '../repositories/payment.repository.interface';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { IOrder } from '../entities/order.entity';

jest.mock('../../../payments-mercadopago/infra/mercado-pago-client');

const order = { id: 'o-1', restaurantId: 'r-1', orderNumber: 7 } as IOrder;

function setup(payment: Record<string, unknown> | null) {
  const paymentRepository = {
    findByOrderId: jest.fn().mockResolvedValue(payment),
    markAsCancelledIfPending: jest.fn().mockResolvedValue(payment ? { ...payment, status: 'cancelado' } : null),
  };
  const restaurantRepository = { findById: jest.fn().mockResolvedValue({ id: 'r-1', mercadoPagoAccessToken: 'token-loja' }) };
  const canceller = new PendingMercadoPagoPixCanceller(
    paymentRepository as unknown as IPaymentRepository,
    restaurantRepository as unknown as IRestaurantRepository,
  );
  return { canceller, paymentRepository };
}

describe('PendingMercadoPagoPixCanceller (specs/0337 REQ-4/REQ-5)', () => {
  const MockedClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;

  beforeEach(() => {
    MockedClient.mockClear();
    MockedClient.prototype.cancelOrder = jest.fn().mockResolvedValue(undefined);
  });

  it('AC-3: Pix do Mercado Pago pendente — cancela o Payment e a cobrança', async () => {
    const { canceller, paymentRepository } = setup({ orderId: 'o-1', method: 'pix', provider: 'mercadopago', status: 'pendente', externalReference: 'ORD01' });

    await canceller.cancel(order);

    expect(paymentRepository.markAsCancelledIfPending).toHaveBeenCalledWith('o-1');
    expect(MockedClient.prototype.cancelOrder).toHaveBeenCalledWith('token-loja', 'ORD01');
  });

  it.each([
    ['já pago', { method: 'pix', provider: 'mercadopago', status: 'aprovado', externalReference: 'ORD01' }],
    ['sem Payment (mesa/balcão comum)', null],
    ['Pix que não é do Mercado Pago', { method: 'pix', provider: 'asaas', status: 'pendente', externalReference: 'pay_1' }],
  ])('não faz nada: %s', async (_label, payment) => {
    const { canceller, paymentRepository } = setup(payment);

    await canceller.cancel(order);

    expect(paymentRepository.markAsCancelledIfPending).not.toHaveBeenCalled();
    expect(MockedClient.prototype.cancelOrder).not.toHaveBeenCalled();
  });

  it('falha no Mercado Pago só é logada (o cancelamento/fechamento já aconteceu)', async () => {
    MockedClient.prototype.cancelOrder = jest.fn().mockRejectedValue(new Error('fora do ar'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { canceller } = setup({ orderId: 'o-1', method: 'pix', provider: 'mercadopago', status: 'pendente', externalReference: 'ORD01' });

    await expect(canceller.cancel(order)).resolves.toBeUndefined();
    errorSpy.mockRestore();
  });

  it('hasPendingPix: só com Pix do Mercado Pago pendente', async () => {
    expect(await setup({ method: 'pix', provider: 'mercadopago', status: 'pendente' }).canceller.hasPendingPix('o-1')).toBe(true);
    expect(await setup({ method: 'pix', provider: 'mercadopago', status: 'aprovado' }).canceller.hasPendingPix('o-1')).toBe(false);
    expect(await setup(null).canceller.hasPendingPix('o-1')).toBe(false);
  });
});
