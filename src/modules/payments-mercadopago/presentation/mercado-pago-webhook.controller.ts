import { createHmac } from 'crypto';
import type { Request, Response, Server } from 'restify';
import { UnauthorizedError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { environment } from '../../../shared/config/environment';
import { webhookRateLimitMiddleware } from '../../../shared/http/rate-limits';
import { markSuccessLog } from '../../../shared/http/request-log';
import { IWhatsAppNotificationService } from '../../notifications/domain/services/i-whatsapp-notification.service';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IOrder, IPayment } from '../../orders/domain/entities/order.entity';
import { ConfirmOnlinePaymentService, RestaurantBillingRecomputer } from '../../orders/domain/services/confirm-online-payment.service';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IPaymentRepository } from '../../orders/domain/repositories/payment.repository.interface';
import { MercadoPagoApiError, MercadoPagoClient } from '../infra/mercado-pago-client';
import type { ICashRegisterService } from '../../financeiro/domain/services/i-cash-register.service';

/**
 * specs/0170-integracao-mercado-pago (REQ-6) — recebe os webhooks de pagamento do Mercado Pago,
 * `POST /webhooks/mercadopago`, endpoint ÚNICO e GLOBAL (diferente do Asaas, que registra uma
 * URL por restaurante).
 *
 * specs/0226 REQ-B3 — também recebe o tópico `order` (Pix criado pela API de Orders,
 * `OrdersController.tryChargeOrderPixViaMercadoPago`) e o tópico `payment` de um Pix; os dois
 * confirmam pelo mesmo `ConfirmOnlinePaymentService`, com trava atômica contra confirmação dupla.
 *
 * specs/0226 REQ-A3/REQ-A4 — o restaurante é achado pelo `user_id` do aviso (a conta Mercado Pago
 * dona do pagamento, gravada no vínculo OAuth como `mercadoPagoUserId`), e o pagamento é
 * consultado com o token DELE (antes: token da aplicação, que pode não enxergar pagamento de outra
 * conta). O pedido (`external_reference`) precisa ser desse mesmo restaurante. Ao aprovar, grava o
 * id do PAGAMENTO no `externalReference` (antes ficava o id da preferência, e o estorno falhava).
 *
 * Validação por assinatura (`x-signature: ts=<ts>,v1=<hash>`), segredo da APLICAÇÃO (não por
 * restaurante — ver `environment.mercadoPago.webhookSecret`). Contrato de assinatura
 * corroborado por implementações de terceiros, não 100% documentado nos docs oficiais — ver
 * plan.md, precisa validação contra sandbox real antes de produção.
 *
 * Responde 200 pra qualquer evento reconhecido mas que não dispara nada (mesmo raciocínio do
 * `AsaasWebhookController`: erro pra evento que só não interessa faria o MP reentregar/alertar
 * sem motivo).
 *
 * specs/0226 REQ-A18 — o mesmo vale para os avisos que decidimos IGNORAR depois de validar a
 * assinatura (pedido inexistente, de outro restaurante, sem pagamento do Mercado Pago com aquele
 * meio, pagamento que não está mais pendente, aviso sem `user_id`): 200 + log com o motivo. Antes
 * eram 400/404/409, o Mercado Pago reenviava e o indicador "Notificações entregues com sucesso"
 * caía (25% em 26/11/2026). Só a assinatura inválida continua com erro (401).
 *
 * specs/0233 — a mesma conta Mercado Pago pode estar vinculada a mais de uma loja do mesmo dono.
 * Antes o aviso caía sempre na PRIMEIRA loja (`findOne`) e o pedido da outra era ignorado como "de
 * outro restaurante" — pagamento nunca confirmado. Agora o pagamento é consultado com o token de uma
 * das lojas da conta (tentando a próxima em 401/403) e o restaurante é o DONO DO PEDIDO entre elas.
 */
export class MercadoPagoWebhookController extends BaseRouter {
  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly paymentRepository: IPaymentRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly whatsAppNotificationService: IWhatsAppNotificationService,
    private readonly recomputeRestaurantBilling?: RestaurantBillingRecomputer,
    // specs/0213 T013 — Pix/cartão online confirmado pelo pagamento entra no caixa na confirmação.
    private readonly cashRegisterService?: Pick<ICashRegisterService, 'addAutomaticEntry'>,
    // specs/0337 REQ-3 — balcão do PDV aguardando o Pix: pago, a venda fecha sozinha (mesmo fechamento do balcão).
    private readonly closeCounterOrderPaidByPix?: (order: IOrder) => Promise<unknown>,
  ) {
    super();
  }

  /** specs/0226 REQ-A18 — aviso válido que não vamos processar: registra o motivo e responde 200. */
  private ignore(res: Response, type: string | undefined, resourceId: string, reason: string): void {
    console.warn(`[mercadopago] aviso ${type} ${resourceId} ignorado: ${reason}`);
    res.send(200);
  }

  /** specs/0226 REQ-B14 — aprova (trava atômica: só o primeiro aviso segue) e estorna na hora. Estorno que
   * falha fica "estorno pendente" para o operador devolver pelo painel ("Já devolvi", specs/0226 T020).
   * specs/0249 S75 — também o cartão online: o estorno usa o id do PAGAMENTO do aviso (o do Pix usa o da order). */
  private async refundPaidAfterCancel(
    res: Response,
    order: IOrder,
    payment: IPayment,
    accessToken: string,
    client: MercadoPagoClient,
    isPix: boolean,
    resourceIdFromNotice: string | undefined,
  ): Promise<void> {
    if (payment.status === 'recusado') await this.paymentRepository.markAsCancelledIfPending(order.id);
    const claimed = await this.paymentRepository.markAsApprovedIfPendingOrCancelled(order.id);
    if (!claimed) {
      const current = await this.paymentRepository.findByOrderId(order.id);
      res.json(200, { ...order, payment: current ? this.toPaymentSummary(current) : undefined });
      return;
    }
    const label = isPix ? 'Pix' : 'cartão online';
    console.warn(`[mercadopago] ${label} pago depois do cancelamento do pedido #${order.orderNumber} — estornando`);
    try {
      if (isPix) {
        const pixOrderId = payment.externalReference ?? resourceIdFromNotice;
        if (!pixOrderId) throw new Error('pagamento sem o id da order Pix do Mercado Pago');
        await client.refundOrder(accessToken, pixOrderId);
      } else {
        if (!resourceIdFromNotice) throw new Error('aviso sem o id do pagamento do cartão no Mercado Pago');
        await this.paymentRepository.updateExternalReference(order.id, resourceIdFromNotice);
        await client.refundPayment(accessToken, resourceIdFromNotice);
      }
      const refunded = await this.paymentRepository.markAsRefunded(order.id);
      res.json(200, { ...order, payment: this.toPaymentSummary(refunded) });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[mercadopago] erro estornando o ${label} pago depois do cancelamento do pedido #${order.orderNumber} — estorno pendente:`, error);
      const failed = await this.paymentRepository.markRefundFailed(order.id, `Mercado Pago: ${detail}`);
      res.json(200, { ...order, payment: this.toPaymentSummary(failed) });
    }
  }

  private toPaymentSummary(payment: IPayment): Pick<IPayment, 'method' | 'status'> {
    return { method: payment.method, status: payment.status };
  }

  private isValidSignature(xSignature: string | undefined, xRequestId: string | undefined, paymentId: string): boolean {
    if (!environment.mercadoPago.webhookSecret || !xSignature || !xRequestId) return false;

    const parts = Object.fromEntries(
      xSignature.split(',').map((part) => {
        const [key, value] = part.split('=');
        return [key?.trim(), value?.trim()];
      }),
    );
    const ts = parts.ts;
    const v1 = parts.v1;
    if (!ts || !v1) return false;

    // Documentação do Mercado Pago: id alfanumérico (ex. `ORD…` do tópico `order`) entra em
    // minúsculas no manifesto; id numérico (tópico `payment`) não muda.
    const manifest = `id:${paymentId.toLowerCase()};request-id:${xRequestId};ts:${ts};`;
    const expected = createHmac('sha256', environment.mercadoPago.webhookSecret).update(manifest).digest('hex');
    return expected === v1;
  }

  initializeRoutes(application: Server): void {
    // Achado de auditoria (06/11/2026) — sem Firebase por trás, rate limit por IP antes de
    // calcular a assinatura HMAC (evita gastar CPU com isso a cada tentativa num flood).
    application.post('/webhooks/mercadopago', webhookRateLimitMiddleware, async (req: Request, res: Response) => {
      const body = req.body as { type?: string; data?: { id?: string | number }; user_id?: string | number };
      const resourceId = body.data?.id === undefined || body.data?.id === null ? '' : String(body.data.id);

      // specs/0226 REQ-B3 — `payment` (cartão pela API de Preferences e, às vezes, o pagamento
      // por trás do Pix) e `order` (Pix pela API de Orders). Os demais tópicos não interessam.
      if ((body.type !== 'payment' && body.type !== 'order') || !resourceId) {
        res.send(200);
        return;
      }

      if (!this.isValidSignature(req.header('x-signature'), req.header('x-request-id'), resourceId)) {
        throw new UnauthorizedError('Assinatura de webhook inválida');
      }

      // specs/0226 REQ-A4 — conta Mercado Pago dona do pagamento → restaurante vinculado a ela.
      const mercadoPagoUserId = body.user_id === undefined || body.user_id === null ? '' : String(body.user_id);
      if (!mercadoPagoUserId) {
        this.ignore(res, body.type, resourceId, 'aviso sem user_id');
        return;
      }
      const linkedRestaurants = (await this.restaurantRepository.findAllByMercadoPagoUserId(mercadoPagoUserId)).filter(
        (candidate) => !!candidate.mercadoPagoAccessToken,
      );
      if (linkedRestaurants.length === 0) {
        // Conta que não está vinculada a nenhum restaurante (ex.: a própria conta da aplicação,
        // ou o "Simular notificação" do painel): nada a fazer aqui — 200 pra não gerar reenvio.
        console.warn(`[mercadopago] aviso ${body.type} ${resourceId} de uma conta (${mercadoPagoUserId}) sem restaurante vinculado — ignorado`);
        res.send(200);
        return;
      }

      const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);

      // Normaliza os dois tópicos: de qual pedido é, se já está pago, e se é Pix.
      let externalReference: string;
      let paid: boolean;
      let refused = false;
      let isPix: boolean;
      let mercadoPagoPaymentId: string | undefined;
      const fetchResource = async (accessToken: string): Promise<void> => {
        if (body.type === 'order') {
          const mpOrder = await client.getOrder(accessToken, resourceId);
          externalReference = mpOrder.externalReference;
          paid = mpOrder.status === 'processed';
          isPix = true; // só o Pix usa a API de Orders (o cartão segue na de Preferences, specs/0225)
        } else {
          const mpPayment = await client.getPayment(accessToken, resourceId);
          externalReference = mpPayment.externalReference;
          paid = mpPayment.status === 'approved';
          isPix = mpPayment.paymentMethodId === 'pix';
          // specs/0226 REQ-A19 — só o cartão: o Pix recusado não existe (vence ou é cancelado).
          refused = !isPix && mpPayment.status === 'rejected';
          mercadoPagoPaymentId = mpPayment.id;
        }
      };
      try {
        // specs/0233 REQ-3 — todas as lojas da lista são da mesma conta: qualquer token válido
        // enxerga o pagamento. Token inválido/revogado (401/403) numa delas → tenta a próxima.
        for (let index = 0; ; index += 1) {
          try {
            await fetchResource(linkedRestaurants[index].mercadoPagoAccessToken!);
            break;
          } catch (error) {
            const isLast = index === linkedRestaurants.length - 1;
            const isTokenError = error instanceof MercadoPagoApiError && (error.status === 401 || error.status === 403);
            if (isLast || !isTokenError) throw error;
          }
        }
      } catch (error) {
        // specs/0226 REQ-A18 (ampliação de 27/11/2026) — o próprio Mercado Pago diz que o
        // pagamento/order não existe (ex. o `123456` da "Simular notificação"): nada a processar.
        // Qualquer outra falha (5xx, tempo esgotado) sobe como 500 — o Mercado Pago reenvia depois.
        if (error instanceof MercadoPagoApiError && error.status === 404) {
          this.ignore(res, body.type, resourceId, `${body.type === 'order' ? 'order' : 'pagamento'} não encontrado no Mercado Pago`);
          return;
        }
        throw error;
      }

      if (!externalReference) {
        res.send(200);
        return;
      }

      const order = await this.orderRepository.findById(externalReference);
      if (!order) {
        this.ignore(res, body.type, resourceId, `pedido ${externalReference} não encontrado`);
        return;
      }
      // specs/0233 REQ-1/REQ-2 — a loja é a dona do pedido, entre as vinculadas à conta do aviso.
      const restaurant = linkedRestaurants.find((candidate) => candidate.id === order.restaurantId);
      if (!restaurant) {
        this.ignore(res, body.type, resourceId, `pedido #${order.orderNumber} não pertence a nenhum restaurante da conta ${mercadoPagoUserId}`);
        return;
      }

      const payment = await this.paymentRepository.findByOrderId(order.id);
      const isMercadoPagoPix = !!payment && payment.method === 'pix' && payment.provider === 'mercadopago';
      const isMercadoPagoCard = !!payment && payment.method === 'creditCardOnline' && payment.provider !== 'asaas';
      if (!payment || (isPix ? !isMercadoPagoPix : !isMercadoPagoCard)) {
        this.ignore(res, body.type, resourceId, `pedido #${order.orderNumber} não tem pagamento ${isPix ? 'Pix' : 'de cartão'} pelo Mercado Pago`);
        return;
      }

      if (!paid) {
        // specs/0226 REQ-A19 — cartão recusado: o card mostra "recusado" (antes ficava "aguardando
        // pagamento"); o pedido segue sem confirmar e o cliente pode tentar outro cartão.
        if (refused && (await this.paymentRepository.markAsRefusedIfPending(order.id))) {
          console.warn(`[mercadopago] cartão recusado no pedido #${order.orderNumber} (pagamento ${mercadoPagoPaymentId})`);
        }
        res.send(200);
        return;
      }

      // Idempotência (delivery `at-least-once`, mesmo raciocínio do Asaas): um reenvio do mesmo
      // pagamento já aprovado é sucesso, não erro.
      if (payment.status === 'aprovado') {
        res.json(200, { ...order, payment: this.toPaymentSummary(payment) });
        return;
      }
      // specs/0226 REQ-B14 — Pix pago depois do cancelamento (a cobrança não foi cancelada a tempo,
      // ou o cancelamento falhou): o pedido não é confirmado; o dinheiro volta ao cliente.
      // specs/0249 S75 — o mesmo para o cartão: um pedido cancelado não oferece mais o checkout, mas um pagamento
      // que já estava em andamento pode ser aprovado depois; aí ele é estornado, nunca confirma o pedido.
      if (order.status === 'cancelado' && (payment.status === 'pendente' || payment.status === 'cancelado' || payment.status === 'recusado')) {
        await this.refundPaidAfterCancel(res, order, payment, restaurant.mercadoPagoAccessToken!, client, isPix, isPix ? (body.type === 'order' ? resourceId : undefined) : mercadoPagoPaymentId);
        return;
      }
      // specs/0226 REQ-A19 — `recusado` pode virar aprovado (nova tentativa no mesmo checkout).
      if (payment.status !== 'pendente' && payment.status !== 'recusado') {
        this.ignore(res, body.type, resourceId, `pagamento do pedido #${order.orderNumber} está ${payment.status}, não pendente`);
        return;
      }

      // specs/0226 REQ-B3 — trava atômica: o Pix chega pelos dois tópicos, às vezes juntos; só o
      // primeiro confirma (WhatsApp e avanço do pedido uma vez só).
      const claimed = await this.paymentRepository.markAsApprovedIfPending(order.id);
      if (!claimed) {
        const current = await this.paymentRepository.findByOrderId(order.id);
        res.json(200, { ...order, payment: current ? this.toPaymentSummary(current) : undefined });
        return;
      }

      // specs/0226 REQ-A3 — cartão: a partir daqui `externalReference` é o id do PAGAMENTO (o
      // estorno usa). O Pix mantém o id da ORDER, que é o que o estorno do Pix usa (REQ-B4).
      if (!isPix && mercadoPagoPaymentId) {
        await this.paymentRepository.updateExternalReference(order.id, mercadoPagoPaymentId);
      }

      const { order: updatedOrder, payment: updatedPayment } = await new ConfirmOnlinePaymentService(
        this.paymentRepository,
        this.orderRepository,
        this.restaurantRepository,
        this.whatsAppNotificationService,
        this.recomputeRestaurantBilling,
        this.cashRegisterService,
      ).confirm(order);

      // specs/0337 REQ-3 — balcão (pedido `table` sem mesa) ainda aberto: fecha com o Pix. Falha só é logada: o
      // pagamento já está aprovado e o operador ainda fecha em Atendimento de mesas.
      let responseOrder = updatedOrder;
      if (this.closeCounterOrderPaidByPix && updatedOrder.orderType === 'table' && !updatedOrder.tableId
        && updatedOrder.status !== 'entregue' && updatedOrder.status !== 'cancelado') {
        try {
          responseOrder = ((await this.closeCounterOrderPaidByPix(updatedOrder)) as IOrder | undefined) ?? updatedOrder;
        } catch (error) {
          console.error(`[mercadopago] Pix pago, mas erro fechando o balcão #${updatedOrder.orderNumber} (${updatedOrder.id}):`, error);
        }
      }

      markSuccessLog(req, 'pagamento aprovado', responseOrder); // specs/0249 S09 — Pix ou cartão online aprovado
      res.json(200, { ...responseOrder, payment: this.toPaymentSummary(updatedPayment) });
    });
  }
}
