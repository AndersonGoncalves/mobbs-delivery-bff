import { environment } from '../../../../shared/config/environment';
import { MercadoPagoClient } from '../../../payments-mercadopago/infra/mercado-pago-client';
import type { ICustomerRepository } from '../../../customers/domain/repositories/customer.repository.interface';
import type { IRestaurant } from '../../../restaurants/domain/entities/restaurant.entity';
import type { IOrder } from '../entities/order.entity';
import type { IPaymentRepository } from '../repositories/payment.repository.interface';

/** specs/0271 REQ-1 — prazo do Pix (decisão D3 da specs/0226: vencido, o pedido continua aguardando). */
export const ORDER_PIX_EXPIRATION_MINUTES = 30;

/**
 * specs/0226 REQ-B1 — gera o Pix na conta Mercado Pago DO RESTAURANTE (API de Orders, decisão D1) e persiste o id da
 * order e o copia e cola no `Payment` já criado. Validade de 30 min. Chave de idempotência fixa por pedido: reenvio não
 * cria um segundo Pix. Qualquer falha (token vencido, rede, API fora) é logada e engolida — quem chama cai na chave
 * manual / no "Pix recebido" (D4).
 *
 * specs/0271 T001 — extraído de `OrdersController` para o PDV (`OperatorDraftsController`) usar o mesmo código.
 * Devolve o copia e cola quando a cobrança saiu, `undefined` quando não.
 */
export class OrderPixChargeService {
  constructor(
    private readonly customerRepository: ICustomerRepository,
    private readonly paymentRepository: IPaymentRepository,
  ) {}

  async charge(order: IOrder, restaurant: IRestaurant): Promise<string | undefined> {
    try {
      const customer = await this.customerRepository.findById(order.customerId);
      // specs/0226 REQ-B11 — o Mercado Pago exige `payer.email`, mas o cadastro só com nome e
      // WhatsApp não tem e-mail (antes isso caía na chave manual: Pix automático nunca saía para
      // esses clientes). Sem e-mail, vai um endereço técnico do nosso domínio, estável por cliente:
      // o Pix é pago pelo QR, o e-mail só identifica o pagador.
      const payerEmail = customer?.email?.trim() || `cliente-${order.customerId}@bsdelivery.com.br`;

      const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);
      const pixOrder = await client.createPixOrder(restaurant.mercadoPagoAccessToken!, {
        orderId: order.id,
        amount: order.total,
        payerEmail,
        // No sandbox, cliente com primeiro nome "APRO" tem o Pix aprovado sozinho pelo Mercado Pago.
        payerFirstName: customer?.name?.trim().split(/\s+/)[0] || undefined,
        expirationTime: `PT${ORDER_PIX_EXPIRATION_MINUTES}M`,
        idempotencyKey: `pix-${order.id}`,
      });

      if (pixOrder.qrCode) {
        await this.paymentRepository.setMercadoPagoPixDetails(order.id, { externalReference: pixOrder.id, pixPayload: pixOrder.qrCode });
        return pixOrder.qrCode;
      }
      return await this.resolvePixOrderWithoutCode(client, restaurant.mercadoPagoAccessToken!, order, pixOrder);
    } catch (error) {
      console.error(`[mercadopago] erro inesperado gerando o Pix do pedido ${order.id} — caindo na chave Pix manual:`, error);
      return undefined;
    }
  }

  /**
   * specs/0226 T021 (achado do QA, 03/12/2026, pedido #41) — o Mercado Pago criou a order mas respondeu `processing`, sem
   * o código Pix. Antes o id se perdia: o código nunca era buscado, cancelar o pedido não cancelava a order e o aviso
   * dela era ignorado. Agora: guarda o id ANTES de esperar; busca o código por alguns segundos; se não vier, cancela a
   * order e o pedido cai na chave manual (D4). Se o cancelamento falhar, o id fica guardado — a order pode ter sido paga
   * e o aviso precisa encontrá-la.
   */
  private async resolvePixOrderWithoutCode(client: MercadoPagoClient, accessToken: string, order: IOrder, pixOrder: { id: string; status: string }): Promise<string | undefined> {
    await this.paymentRepository.setMercadoPagoPixReference(order.id, pixOrder.id);
    const qrCode = await client.waitForPixCode(accessToken, pixOrder.id);
    if (qrCode) {
      await this.paymentRepository.setMercadoPagoPixDetails(order.id, { externalReference: pixOrder.id, pixPayload: qrCode });
      return qrCode;
    }
    console.error(`[mercadopago] order ${pixOrder.id} do pedido ${order.id} criada sem código Pix (status ${pixOrder.status}) — cancelando e caindo na chave Pix manual`);
    try {
      await client.cancelOrder(accessToken, pixOrder.id);
    } catch (error) {
      console.error(`[mercadopago] não foi possível cancelar a order ${pixOrder.id} do pedido ${order.id} — mantida vinculada ao pedido:`, error);
      return undefined;
    }
    await this.paymentRepository.clearMercadoPagoPixReference(order.id, pixOrder.id);
    return undefined;
  }
}
