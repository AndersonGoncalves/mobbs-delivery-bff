import { environment } from '../../../../shared/config/environment';
import { MercadoPagoClient } from '../../../payments-mercadopago/infra/mercado-pago-client';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { IOrder } from '../entities/order.entity';
import type { IPaymentRepository } from '../repositories/payment.repository.interface';

/**
 * specs/0337 REQ-4/REQ-5 — balcão do PDV com Pix do Mercado Pago ainda não pago que foi cancelado ou fechado à mão
 * (ex.: o cliente mudou para dinheiro): marca o `Payment` como cancelado e cancela a cobrança no Mercado Pago, para o QR
 * deixar de valer. Só age com `Payment` Pix do Mercado Pago **pendente**; se o Pix já foi pago, não faz nada.
 * Um pagamento que ainda assim chegue depois de um cancelamento é estornado pelo webhook (specs/0226 REQ-B14).
 * Melhor esforço: falha só é logada, nunca desfaz o cancelamento/fechamento, que já aconteceu.
 */
export class PendingMercadoPagoPixCanceller {
  constructor(
    private readonly paymentRepository: IPaymentRepository,
    private readonly restaurantRepository: IRestaurantRepository,
  ) {}

  /** specs/0337 REQ-1 — o pedido tem um Pix do Mercado Pago ainda não pago (balcão aguardando o pagamento). */
  async hasPendingPix(orderId: string): Promise<boolean> {
    const payment = await this.paymentRepository.findByOrderId(orderId);
    return !!payment && payment.method === 'pix' && payment.provider === 'mercadopago' && payment.status === 'pendente';
  }

  async cancel(order: IOrder): Promise<void> {
    try {
      const payment = await this.paymentRepository.findByOrderId(order.id);
      if (!payment || payment.method !== 'pix' || payment.provider !== 'mercadopago' || payment.status !== 'pendente') return;
      await this.paymentRepository.markAsCancelledIfPending(order.id);
      if (!payment.externalReference) return;
      const restaurant = await this.restaurantRepository.findById(order.restaurantId);
      if (!restaurant?.mercadoPagoAccessToken) return;
      const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);
      await client.cancelOrder(restaurant.mercadoPagoAccessToken, payment.externalReference);
    } catch (error) {
      console.error(`[mercadopago] erro cancelando a cobrança Pix pendente do pedido ${order.id}:`, error);
    }
  }
}
