import type { Request, Response, Server } from 'restify';

import { BaseRouter } from '../../../shared/router/base.router';
import { webhookRateLimitMiddleware } from '../../../shared/http/rate-limits';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiOrderIngestService } from '../domain/rappi-order-ingest.service';
import type { RappiOrderPayload } from '../domain/rappi-order-mapper';
import type { RappiStatusSync } from '../domain/rappi-polling-worker';
import { verifyRappiSignature } from '../domain/rappi-signature';
import { mapRappiWebhookEventToStatus } from '../domain/rappi-status-mapping';

export const RAPPI_WEBHOOK_PATH = '/webhooks/rappi';

interface RappiEventBody {
  event?: string;
  order_id?: string | number;
  store_id?: string | number;
}

/**
 * specs/0308-integracao-rappi REQ-4/REQ-9/REQ-10 — `POST /webhooks/rappi?event=<EVENTO>`, sem auth
 * de operador: a autenticidade vem do `Rappi-Signature` sobre o corpo BRUTO (inválida → 401, nada
 * processado). O evento vem na URL de cada cadastro porque o corpo do `NEW_ORDER` não traz o nome
 * do evento de forma garantida. Erros internos respondem 200 (o pedido continua aceitável pelo
 * painel e o polling cobre); assinatura inválida é o único não-2xx.
 */
export class RappiWebhookController extends BaseRouter {
  constructor(
    private readonly webhookSecret: string,
    private readonly ingestService: RappiOrderIngestService,
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly platformConfigRepository: IPlatformConfigRepository,
    private readonly statusSync: RappiStatusSync,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.post(RAPPI_WEBHOOK_PATH, webhookRateLimitMiddleware, async (req: Request, res: Response) => {
      const rawBody = typeof req.rawBody === 'string' ? req.rawBody : String(req.rawBody ?? '');
      if (!verifyRappiSignature(req.header('Rappi-Signature'), rawBody, this.webhookSecret)) {
        res.send(401);
        return;
      }

      let body: unknown;
      try {
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        res.send(400);
        return;
      }
      const queryEvent = typeof req.query?.event === 'string' ? req.query.event : undefined;
      const event = (queryEvent || (body as RappiEventBody).event || '').toUpperCase();

      if (event === 'PING') {
        res.json(200, await this.pingResponse((body as RappiEventBody).store_id));
        return;
      }

      try {
        if (event === 'NEW_ORDER') {
          for (const order of Array.isArray(body) ? (body as RappiOrderPayload[]) : [body as RappiOrderPayload]) {
            await this.ingestService.ingest(order);
          }
        } else if (event === 'ORDER_EVENT_CANCEL' || event === 'ORDER_OTHER_EVENT') {
          await this.applyStatusEvent(event, body as RappiEventBody & { event?: string });
        }
        // Demais eventos (MENU_*, STORE_CONNECTIVITY, ...) só recebem 2xx nesta v1.
      } catch (error) {
        console.error(`[rappi-integration] erro processando o webhook ${event}:`, error);
      }
      res.json(200, { status: 'OK' });
    });
  }

  private async applyStatusEvent(webhookEvent: string, body: RappiEventBody): Promise<void> {
    if (body.order_id === undefined || body.order_id === null) return;
    if (!(await this.platformConfigRepository.isRappiIntegrationEnabled())) return;
    const target = mapRappiWebhookEventToStatus(webhookEvent, body.event);
    if (!target) {
      console.info(`[rappi-integration] evento ${webhookEvent}/${body.event} do pedido ${body.order_id} sem efeito local.`);
      return;
    }
    const order = await this.orderRepository.findByRappiOrderId(String(body.order_id));
    if (!order) return;
    await this.statusSync.applyMarketplaceStatus(order.id, target.status, target.reason);
  }

  /** REQ-10 — sem `status: "OK"`, a Rappi considera a loja indisponível. */
  private async pingResponse(storeId: string | number | undefined): Promise<{ status: string; description: string }> {
    if (storeId === undefined || storeId === null) return { status: 'NOT_OK', description: 'store_id ausente' };
    const [enabled, restaurant] = await Promise.all([
      this.platformConfigRepository.isRappiIntegrationEnabled(),
      this.restaurantRepository.findByRappiStoreId(String(storeId)),
    ]);
    if (!enabled || !restaurant) return { status: 'NOT_OK', description: 'Loja não vinculada à BsDelivery' };
    return { status: 'OK', description: 'Loja vinculada à BsDelivery' };
  }
}
