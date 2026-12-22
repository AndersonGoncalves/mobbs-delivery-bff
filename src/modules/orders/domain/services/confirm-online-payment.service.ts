import { releaseScheduledOrder } from '../scheduled-order-release';
import { IOrder, IPayment } from '../entities/order.entity';
import { IOrderRepository } from '../repositories/order.repository.interface';
import { IPaymentRepository } from '../repositories/payment.repository.interface';
import { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import { IWhatsAppNotificationService } from '../../../notifications/domain/services/i-whatsapp-notification.service';
import { isPaidBeforeDelivery } from '../is-paid-before-delivery';
import type { ICashRegisterService } from '../../../financeiro/domain/services/i-cash-register.service';

/** specs/0042 T024 — recálculo da faixa de faturamento (`RecomputeRestaurantBillingUseCase`). */
export interface RestaurantBillingRecomputer {
  call(restaurantId: string): Promise<void>;
}

/**
 * specs/0140-confirmacao-automatica-pix REQ-1 (renomeado de `ConfirmPixPaymentService` em
 * specs/0170-integracao-mercado-pago — passou a servir qualquer método de pagamento online, não
 * só Pix) — ponto único que marca o pagamento como aprovado e, se o pedido ainda estiver
 * `aguardandoConfirmacao` e o restaurante tiver `order.paymentMethod` em
 * `autoConfirmPaymentMethods` (specs/0151), avança o pedido pra `confirmado` na mesma operação.
 * Usado pela confirmação manual de Pix (`OrdersController`, `PATCH .../payment/confirm`), pelo
 * webhook gateway-agnóstico (`PaymentWebhookController`) e pelos webhooks de gateway reais
 * (`AsaasWebhookController`, `MercadoPagoWebhookController`) — garante o mesmo comportamento
 * independente do método/origem, sem duplicar a regra em cada um.
 *
 * `order` já deve chegar validado pelo chamador (`Payment.method === order.paymentMethod`,
 * `Payment.status === 'pendente'`) — o que varia por origem é a resposta de erro quando isso não
 * vale (manual: 409 imediato; webhook: idempotente em cima de reentrega), não a confirmação em
 * si, por isso essa validação fica fora deste serviço.
 *
 * Achado real (pedido explícito do usuário) — `options.manual` distingue quem está confirmando:
 * clique manual do operador ("Pix recebido", `OrdersController`) é, por si só, um ato consciente
 * de confirmação — sempre avança o pedido pra `confirmado`, **independente** de
 * `autoConfirmPaymentMethods`. Essa configuração continua controlando só o caminho **automático**
 * (webhook sem humano envolvido — `PaymentWebhookController`/`AsaasWebhookController`/
 * `MercadoPagoWebhookController`, que chamam `confirm()` sem essa opção). Antes, os dois caminhos
 * usavam a mesma regra, e o operador precisava confirmar o pagamento E DEPOIS confirmar o pedido
 * de novo (botão "Confirmar" separado) quando `autoConfirmPaymentMethods` não incluía o método —
 * dois cliques pra uma ação que já era uma confirmação só.
 */
export class ConfirmOnlinePaymentService {
  constructor(
    private readonly paymentRepository: IPaymentRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly whatsAppNotificationService: IWhatsAppNotificationService,
    private readonly recomputeRestaurantBilling?: RestaurantBillingRecomputer,
    // specs/0213 T013 (achado em produção, 01/12/2026, pedido #262 do BsDelivery) — a confirmação pelo
    // pagamento avançava o pedido para `confirmado` sem lançar no caixa (só o `PATCH .../status` lançava).
    private readonly cashRegisterService?: Pick<ICashRegisterService, 'addAutomaticEntry'>,
  ) {}

  async confirm(order: IOrder, options: { manual?: boolean } = {}): Promise<{ order: IOrder; payment: IPayment }> {
    const updatedPayment = await this.paymentRepository.markAsApproved(order.id);

    // specs/0064-notificacao-whatsapp-pix-confirmado REQ-3 — mensagem específica de "Pix
    // confirmado" (template/liga-desliga próprios, `notifyCustomerOnPixConfirmed`). Só faz
    // sentido pro método Pix — outros métodos online (cartão via Asaas/Mercado Pago) não têm
    // template próprio ainda (fora de escopo de specs/0170); `sendOrderStatusUpdate` abaixo já
    // avisa o cliente de forma genérica quando o pedido avança pra `confirmado`.
    if (order.paymentMethod === 'pix') {
      void this.whatsAppNotificationService.sendPaymentConfirmedMessage(order).catch((error) => {
        console.error(`[whatsapp] erro inesperado enviando confirmação de pagamento do pedido ${order.id}:`, error);
      });
    }

    let updatedOrder = order;
    if (order.status === 'aguardandoConfirmacao') {
      // `options.manual` evita a consulta ao restaurante quando nem precisa dela (curto-circuito).
      // specs/0360 REQ-14 — agendado nunca confirma sozinho pelo pagamento (só a loja confirma).
      const shouldAdvance =
        options.manual ||
        (!order.scheduledFor && !!(await this.restaurantRepository.findById(order.restaurantId))?.autoConfirmPaymentMethods?.includes(order.paymentMethod));
      // specs/0361 REQ-14 — atômico: confirmação manual + webhook ao mesmo tempo → só uma avança e
      // lança no caixa; a outra devolve o pedido como está, sem efeitos.
      const advanced = shouldAdvance
        ? await this.orderRepository.transitionStatus(order.id, 'aguardandoConfirmacao', 'confirmado', order.restaurantId)
        : null;
      if (!advanced && shouldAdvance) updatedOrder = (await this.orderRepository.findById(order.id)) ?? order;
      if (advanced) {
        updatedOrder = await releaseScheduledOrder(advanced, this.restaurantRepository, this.orderRepository);
        void this.whatsAppNotificationService.sendOrderStatusUpdate(updatedOrder).catch((error) => {
          console.error(`[whatsapp] erro inesperado enviando confirmação automática do pedido ${updatedOrder.id}:`, error);
        });
        // Pedido pago antes da entrega passa a contar no faturamento na confirmação (mesma regra do
        // caixa) — recalcula a faixa já aqui, sem esperar a entrega.
        if (this.recomputeRestaurantBilling && updatedOrder.orderType !== 'table' && isPaidBeforeDelivery(updatedOrder)) {
          void this.recomputeRestaurantBilling.call(updatedOrder.restaurantId).catch((error) => {
            console.error(`[billing] falha ao recalcular faturamento do restaurante ${updatedOrder.restaurantId}:`, error);
          });
        }
        // specs/0213 T013 — mesma regra do `PATCH .../status` (`OrdersController.handleStatusChangeSideEffects`):
        // pago antes da entrega entra no caixa na confirmação. `addAutomaticEntry` não duplica (mesmo pedido na
        // sessão); falha aqui só é logada, nunca desfaz a confirmação.
        if (this.cashRegisterService && updatedOrder.orderType !== 'table' && isPaidBeforeDelivery(updatedOrder)) {
          try {
            await this.cashRegisterService.addAutomaticEntry({
              restaurantId: updatedOrder.restaurantId,
              orderId: updatedOrder.id,
              orderNumber: updatedOrder.orderNumber,
              amount: updatedOrder.total,
              paymentMethod: updatedOrder.paymentMethod,
              source: updatedOrder.source,
            });
          } catch (error) {
            console.error(`[financeiro] erro inesperado lançando no caixa o pedido ${updatedOrder.id} confirmado pelo pagamento:`, error);
          }
        }
      }
    }

    return { order: updatedOrder, payment: updatedPayment };
  }
}
