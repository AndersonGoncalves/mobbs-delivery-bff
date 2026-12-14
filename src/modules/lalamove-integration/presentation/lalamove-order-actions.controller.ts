import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import type { IOrder } from '../../orders/domain/entities/order.entity';
import type { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { activeDeliveryConflict } from '../domain/lalamove-status-mapping';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import { LalamoveDispatchService, LalamoveQuotationExpiredError } from '../domain/services/lalamove-dispatch.service';
import { dispatchLalamoveSchema } from './lalamove-config.schemas';
import { LALAMOVE_DISABLED_MESSAGE } from './lalamove-config.controller';
import { toLalamoveOperatorError } from './lalamove-errors';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0307-integracao-lalamove REQ-2/REQ-3/REQ-4/REQ-9/REQ-10/REQ-11/REQ-12 — cotação, despacho e
 * cancelamento manuais, para dono/gerente (mesmas pré-condições de
 * `UberDeliveryOrderActionsController`). Quem decide "pode" é este controller; o serviço só executa.
 */
export class LalamoveOrderActionsController extends BaseRouter {
  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly configRepository: ILalamoveConfigRepository,
    private readonly platformConfigRepository: IPlatformConfigRepository,
    private readonly dispatchService: LalamoveDispatchService,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  private async loadDispatchable(req: Request) {
    if (!(await this.platformConfigRepository.isLalamoveIntegrationEnabled())) throw new ForbiddenError(LALAMOVE_DISABLED_MESSAGE);
    const order = await this.orderRepository.findById(req.params.id);
    if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');
    if (order.orderType !== 'delivery') throw new BadRequestError('A Lalamove só se aplica a pedidos de entrega');
    if (order.status === 'cancelado' || order.status === 'entregue') throw new BadRequestError('Pedido cancelado ou já entregue não pode ser despachado');
    const config = await this.configRepository.findByRestaurantId(req.restaurantId!);
    if (!config) throw new BadRequestError('Configure a Lalamove em Integrações > Lalamove antes de despachar');
    return { order, config };
  }

  private assertFree(order: IOrder): void {
    const conflict = activeDeliveryConflict(order);
    if (conflict) throw new ConflictError(conflict);
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware, requireOperatorRole('dono', 'gerente')];

    application.post('/restaurants/me/orders/:id/lalamove/quote', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const { order, config } = await this.loadDispatchable(req);
      this.assertFree(order);
      try {
        res.json(200, await this.dispatchService.quote(order, config));
      } catch (error) {
        throw toLalamoveOperatorError(error, 'cotar');
      }
    });

    application.post('/restaurants/me/orders/:id/lalamove/dispatch', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const { quotationId } = parseBody(dispatchLalamoveSchema, req.body);
      const { order, config } = await this.loadDispatchable(req);
      this.assertFree(order);
      try {
        res.json(200, await this.dispatchService.dispatch(order, config, quotationId));
      } catch (error) {
        // REQ-3 — nunca despacha com preço que o operador não viu: devolve a cotação nova.
        if (error instanceof LalamoveQuotationExpiredError) {
          res.json(409, { code: 'QUOTATION_EXPIRED', message: 'A cotação venceu. Confira o novo preço e confirme de novo.', quote: error.newQuote });
          return;
        }
        throw toLalamoveOperatorError(error);
      }
    });

    application.post('/restaurants/me/orders/:id/lalamove/cancel', ...operatorAuthenticated, async (req: Request, res: Response) => {
      if (!(await this.platformConfigRepository.isLalamoveIntegrationEnabled())) throw new ForbiddenError(LALAMOVE_DISABLED_MESSAGE);
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');
      const status = order.lalamoveDelivery?.status;
      if (status !== 'solicitado' && status !== 'aceito') throw new BadRequestError('Pedido não tem entrega Lalamove que possa ser cancelada');
      const config = await this.configRepository.findByRestaurantId(req.restaurantId!);
      if (!config) throw new BadRequestError('Configuração da Lalamove não encontrada');
      try {
        res.json(200, await this.dispatchService.cancel(order, config));
      } catch (error) {
        throw toLalamoveOperatorError(error, 'cancelar');
      }
    });
  }
}
