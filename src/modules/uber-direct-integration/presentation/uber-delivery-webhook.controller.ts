import type { Request, Response, Server } from 'restify';
import { UnauthorizedError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { isValidWebhookToken } from '../../../shared/crypto/webhook-token';
import { webhookRateLimitMiddleware } from '../../../shared/http/rate-limits';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { UberDeliveryStatus } from '../../orders/domain/entities/order.entity';
import { IUberDeliveryConfigRepository } from '../domain/repositories/uber-delivery-config.repository.interface';
import { UberDeliveryRawStatus } from '../infra/uber-direct-client';

interface OrdersControllerLike {
  markDeliveredViaExternalCourier(orderId: string, restaurantId: string): Promise<void>;
  markOutForDeliveryViaExternalCourier(orderId: string, restaurantId: string): Promise<void>;
}

/** specs/0121 T013 — status da Uber em que o entregador já está com o pedido (coletou). */
const COURIER_HAS_ORDER_STATUSES: ReadonlySet<UberDeliveryRawStatus> = new Set<UberDeliveryRawStatus>(['pickup_complete', 'dropoff', 'delivered']);

const STATUS_MAP: Record<UberDeliveryRawStatus, UberDeliveryStatus> = {
  pending: 'solicitado',
  pickup: 'aceito',
  // specs/0121 T015 — antes 'aceito': o chip dizia "entregador aceitou" com o pedido já em "Saiu para entrega".
  pickup_complete: 'coletado',
  dropoff: 'a_caminho',
  delivered: 'entregue',
  canceled: 'cancelado',
  returned: 'cancelado',
};

/**
 * specs/0121-integracao-uber-entregas REQ-3/REQ-6 — retorno assíncrono da Uber Direct (evento
 * `event.delivery_status`, confirmado na doc pública — `plan.md`). Diferente de
 * `FiscalWebhookController`/`AsaasWebhookController` (header com um token nosso): o dashboard da
 * Uber só aceita configurar uma URL, não um header customizado, então o token vai como QUERY
 * PARAM da própria URL que o operador cola no dashboard (`?token=...`) — ver `plan.md`,
 * "Limitações conhecidas" #1 (verificação HMAC nativa da Uber, `x-uber-signature`, não
 * implementada: exigiria capturar o corpo cru antes do `restify.plugins.bodyParser()` global).
 *
 * Responde 200 mesmo quando não há nada a fazer (pedido não encontrado, delivery_id desconhecido)
 * — mesmo raciocínio do Asaas/FocusNFe: devolver erro pra um evento que só não precisa de ação
 * faria a Uber reentregar/alertar sem motivo.
 */
export class UberDeliveryWebhookController extends BaseRouter {
  constructor(
    private readonly uberDeliveryConfigRepository: IUberDeliveryConfigRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly ordersController: OrdersControllerLike,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // Achado de auditoria (06/11/2026) — sem Firebase por trás, rate limit por IP antes da
    // validação do token.
    application.post('/webhooks/uber-direct/:restaurantId', webhookRateLimitMiddleware, async (req: Request, res: Response) => {
      const config = await this.uberDeliveryConfigRepository.findByRestaurantId(req.params.restaurantId);
      const token = (req.query as Record<string, string> | undefined)?.token;
      if (!config || !isValidWebhookToken(token, config.webhookToken)) {
        throw new UnauthorizedError('Token de webhook inválido');
      }

      const payload = req.body as { delivery_id?: string; status?: UberDeliveryRawStatus; data?: { tracking_url?: string } };
      const deliveryId = payload.delivery_id;
      const rawStatus = payload.status;
      if (!deliveryId || !rawStatus) {
        res.send(200);
        return;
      }

      const order = await this.findOrder(req.params.restaurantId, config.customerId, deliveryId);
      if (!order) {
        res.send(200);
        return;
      }
      // specs/0121 T014 — o pedido pode ser de outra loja da mesma conta da Uber: as transições
      // usam a loja DO PEDIDO, não a da URL.
      const restaurantId = order.restaurantId;

      const status = STATUS_MAP[rawStatus] ?? 'solicitado';
      await this.orderRepository.updateUberDelivery(order.id, {
        ...order.uberDelivery,
        status,
        deliveryId,
        trackingUrl: payload.data?.tracking_url ?? order.uberDelivery?.trackingUrl,
      });

      // specs/0121 T013 — entregador coletou: pedido em preparo vai sozinho pra "Saiu para entrega"
      // (antes de "delivered", pra que a transição pra "entregue" abaixo também valha).
      if (COURIER_HAS_ORDER_STATUSES.has(rawStatus)) {
        await this.ordersController.markOutForDeliveryViaExternalCourier(order.id, restaurantId);
      }

      // REQ-6 — só tenta a transição de status quando a Uber confirma "delivered"; no-op
      // silencioso se o pedido não estiver em `saiuParaEntrega` (ver docstring do método).
      if (status === 'entregue') {
        await this.ordersController.markDeliveredViaExternalCourier(order.id, restaurantId);
      }

      res.send(200);
    });
  }

  /**
   * specs/0121 T014 — achado na homologação (29/11/2026, pizzaria e hamburgueria na mesma conta de
   * teste da Uber): a conta da Uber tem UM webhook, com a URL de uma loja só; os avisos das entregas
   * da outra loja chegavam nela, o pedido não era achado e o aviso era ignorado (status parado em
   * "solicitado"). Procura primeiro na loja da URL e, se não achar, nas outras lojas ligadas ao
   * MESMO `customer_id` — o token já provou que quem chama é dono dessa conta da Uber (mesma ideia
   * de specs/0233 no Mercado Pago). Loja de outra conta nunca é consultada.
   */
  private async findOrder(urlRestaurantId: string, customerId: string, deliveryId: string) {
    const order = await this.orderRepository.findByUberDeliveryId(urlRestaurantId, deliveryId);
    if (order) return order;

    const sameAccount = await this.uberDeliveryConfigRepository.findAllByCustomerId(customerId);
    for (const other of sameAccount) {
      if (other.restaurantId === urlRestaurantId) continue;
      const found = await this.orderRepository.findByUberDeliveryId(other.restaurantId, deliveryId);
      if (found) return found;
    }
    return null;
  }
}
