import type { Request, Response, Server } from 'restify';

import { BaseRouter } from '../../../shared/router/base.router';
import { webhookRateLimitMiddleware } from '../../../shared/http/rate-limits';
import type { IOrder, IOrderLalamoveDelivery } from '../../orders/domain/entities/order.entity';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { ILalamoveConfig } from '../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import { mapLalamoveStatus } from '../domain/lalamove-status-mapping';
import { LalamoveWebhookEnvelope, verifyLalamoveWebhookSignature } from '../domain/lalamove-webhook-verifier';
import type { LalamoveClient } from '../infra/lalamove-client';
import { LALAMOVE_WEBHOOK_PATH } from './lalamove-config.controller';

interface OrdersControllerLike {
  markDeliveredViaExternalCourier(orderId: string, restaurantId: string): Promise<void>;
  markOutForDeliveryViaExternalCourier(orderId: string, restaurantId: string): Promise<void>;
}

interface LalamoveWebhookData {
  order?: { orderId?: string; status?: string; shareLink?: string; driverId?: string; previousOrderId?: string };
  driver?: { driverId?: string; name?: string; plateNumber?: string };
  prevOrderId?: string;
  previousOrderId?: string;
  updatedAt?: string;
}

/** Instante do aviso em ms (`updatedAt` ISO; senão `timestamp`, em segundos ou ms). */
function eventTimeMs(envelope: LalamoveWebhookEnvelope, data: LalamoveWebhookData): number | null {
  const fromData = data.updatedAt ? Date.parse(data.updatedAt) : NaN;
  if (!Number.isNaN(fromData)) return fromData;
  const raw = Number(envelope.timestamp);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return raw < 1e12 ? raw * 1000 : raw;
}

/**
 * specs/0307-integracao-lalamove REQ-5/REQ-6/REQ-7/REQ-13 — avisos da Lalamove. Uma URL só para
 * todos os restaurantes (o webhook é por conta, Q-3): a conta vem do `apiKey` do aviso, a
 * autenticidade da assinatura com o secret dessa conta. Responde 200 para tudo que não for
 * assinatura inválida — depois de 10 falhas em 24h a Lalamove DESLIGA a URL (plan.md, "Riscos").
 * Não olha o switch global: entregas já despachadas continuam sendo acompanhadas (REQ-12).
 */
export class LalamoveWebhookController extends BaseRouter {
  constructor(
    private readonly configRepository: ILalamoveConfigRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly ordersController: OrdersControllerLike,
    private readonly client: LalamoveClient,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.post(LALAMOVE_WEBHOOK_PATH, webhookRateLimitMiddleware, async (req: Request, res: Response) => {
      const rawBody = typeof req.rawBody === 'string' ? req.rawBody : String(req.rawBody ?? '');
      const envelope = (req.body ?? {}) as LalamoveWebhookEnvelope;

      // Teste de conexão da Lalamove ao cadastrar a URL: corpo vazio.
      if (!rawBody.trim() || !envelope.apiKey) {
        res.send(200);
        return;
      }

      const configs = await this.configRepository.findAllByApiKey(envelope.apiKey);
      if (configs.length === 0) {
        res.send(200);
        return;
      }
      if (!verifyLalamoveWebhookSignature({ envelope, rawBody, secret: configs[0].apiSecret, path: LALAMOVE_WEBHOOK_PATH })) {
        res.send(401);
        return;
      }

      try {
        await this.handle(envelope, configs);
      } catch (error) {
        // Nunca o secret nem o corpo inteiro no log.
        console.error(`[lalamove-integration] erro processando aviso ${envelope.eventType ?? '?'} (${envelope.eventId ?? 'sem id'}):`, error instanceof Error ? error.message : error);
      }
      res.send(200);
    });
  }

  private async handle(envelope: LalamoveWebhookEnvelope, configs: ILalamoveConfig[]): Promise<void> {
    const data = (envelope.data ?? {}) as LalamoveWebhookData;
    const eventType = envelope.eventType ?? '';

    if (eventType === 'ORDER_REPLACED') {
      const newOrderId = data.order?.orderId;
      const oldOrderId = data.prevOrderId ?? data.previousOrderId ?? data.order?.previousOrderId;
      if (!newOrderId || !oldOrderId || newOrderId === oldOrderId) return;
      const found = await this.findOrder(configs, oldOrderId);
      if (!found?.order.lalamoveDelivery) return;
      const delivery = found.order.lalamoveDelivery;
      await this.orderRepository.updateLalamoveDelivery(found.order.id, {
        ...delivery,
        orderId: newOrderId,
        previousOrderIds: [...(delivery.previousOrderIds ?? []), oldOrderId],
        status: 'solicitado',
        driver: undefined,
        driverId: undefined,
      });
      return;
    }

    const lalamoveOrderId = data.order?.orderId;
    if (!lalamoveOrderId) return;
    const found = await this.findOrder(configs, lalamoveOrderId);
    if (!found?.order.lalamoveDelivery) return;
    const { order, config } = found;
    const delivery = order.lalamoveDelivery!;

    // REQ-7 — aviso do pedido antigo (cancel-and-clone) não mexe no novo.
    if (delivery.orderId !== lalamoveOrderId) return;

    // REQ-7 — aviso mais antigo que o último aplicado é descartado.
    const eventMs = eventTimeMs(envelope, data);
    const lastMs = delivery.lastEventAt ? Date.parse(delivery.lastEventAt) : NaN;
    if (eventMs !== null && !Number.isNaN(lastMs) && eventMs < lastMs) return;
    const lastEventAt = eventMs !== null ? new Date(eventMs).toISOString() : delivery.lastEventAt;

    if (eventType === 'DRIVER_ASSIGNED') {
      const driverId = data.driver?.driverId ?? data.order?.driverId;
      let driver = data.driver?.name || data.driver?.plateNumber ? { name: data.driver?.name, plateNumber: data.driver?.plateNumber } : undefined;
      if (!driver && driverId) {
        try {
          const details = await this.client.getDriver({ apiKey: config.apiKey, apiSecret: config.apiSecret }, lalamoveOrderId, driverId);
          driver = { name: details.name, plateNumber: details.plateNumber };
        } catch {
          // A Lalamove só libera o motorista perto da coleta; tenta de novo no próximo aviso.
        }
      }
      await this.orderRepository.updateLalamoveDelivery(order.id, {
        ...delivery,
        status: delivery.status === 'solicitado' ? 'aceito' : delivery.status,
        ...(driverId ? { driverId } : {}),
        ...(driver ? { driver } : {}),
        lastEventAt,
      });
      return;
    }

    if (eventType !== 'ORDER_STATUS_CHANGED') return;
    const status = mapLalamoveStatus(data.order?.status);
    if (!status) return;

    const next: IOrderLalamoveDelivery = {
      ...delivery,
      status,
      shareLink: data.order?.shareLink ?? delivery.shareLink,
      ...(data.order?.driverId ? { driverId: data.order.driverId } : {}),
      lastEventAt,
      ...(status === 'cancelado' && !delivery.cancelReason ? { cancelReason: 'Cancelada na Lalamove' } : {}),
      ...(status === 'sem_motorista' ? { cancelReason: 'Nenhum motorista aceitou' } : {}),
    };
    await this.orderRepository.updateLalamoveDelivery(order.id, next);

    // REQ-6 — mesmas transições da Uber (atômicas: aviso repetido não duplica WhatsApp).
    if (status === 'coletado' || status === 'entregue') {
      await this.ordersController.markOutForDeliveryViaExternalCourier(order.id, order.restaurantId);
    }
    if (status === 'entregue') {
      await this.ordersController.markDeliveredViaExternalCourier(order.id, order.restaurantId);
    }
  }

  /** Procura o pedido nas lojas da mesma conta Lalamove (o `apiKey` já provou a conta). */
  private async findOrder(configs: ILalamoveConfig[], lalamoveOrderId: string): Promise<{ order: IOrder; config: ILalamoveConfig } | null> {
    for (const config of configs) {
      const order = await this.orderRepository.findByLalamoveOrderId(config.restaurantId, lalamoveOrderId);
      if (order) return { order, config };
    }
    return null;
  }
}
