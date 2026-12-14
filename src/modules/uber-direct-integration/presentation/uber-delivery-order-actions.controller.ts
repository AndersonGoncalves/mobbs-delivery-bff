import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError, UnprocessableEntityError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { isLalamoveDeliveryActive } from '../../orders/domain/entities/order.entity';
import { IUberDeliveryConfigRepository } from '../domain/repositories/uber-delivery-config.repository.interface';
import { UberDeliveryDispatchService } from '../domain/services/uber-delivery-dispatch.service';
import { UberDirectApiError } from '../infra/uber-direct-client';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0121 T017 — recusa da Uber (4xx, ex. endereço fora da área) vira 422 com mensagem clara pro
 * operador (antes propagava como erro 500 com o JSON da Uber). Credencial recusada (401), limite de
 * chamadas (429) e 5xx continuam propagando como falha. Em todos os casos o pedido continua intacto
 * e disponível pra motoboy próprio (nada foi alterado antes do erro).
 */
function toOperatorError(error: unknown): unknown {
  if (!(error instanceof UberDirectApiError)) return error;
  if (error.code === 'address_undeliverable') {
    return new UnprocessableEntityError('Endereço de entrega fora da área de cobertura da Uber Entregas pra esse restaurante. Escolha um motoboy próprio pra esse pedido.');
  }
  const refused = error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 429;
  return refused ? new UnprocessableEntityError(`Não foi possível despachar via Uber Entregas: ${error.detail ?? `código ${error.status}`}`) : error;
}

/**
 * specs/0121-integracao-uber-entregas REQ-2/REQ-4/REQ-5 — despacho manual de uma entrega via Uber
 * Direct, restrito a dono/gerente (mesmo critério de acesso de `/orders/:id/delivery-motoboy`).
 * Validação de precondição fica aqui (mesmo raciocínio documentado em
 * `FiscalOrderActionsController`): o serviço só executa, quem decide "pode" é este controller.
 */
export class UberDeliveryOrderActionsController extends BaseRouter {
  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly uberDeliveryConfigRepository: IUberDeliveryConfigRepository,
    private readonly uberDeliveryDispatchService: UberDeliveryDispatchService,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    application.post('/restaurants/me/orders/:id/uber-delivery/dispatch', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');

      // REQ-4 — só se aplica a delivery (spec.md, "Fora de escopo": nunca pickup); REQ-6 — nunca
      // despacha pedido já cancelado/entregue.
      if (order.orderType !== 'delivery') throw new BadRequestError('Uber Entregas só se aplica a pedidos de entrega');
      if (order.status === 'cancelado' || order.status === 'entregue') {
        throw new BadRequestError('Pedido cancelado ou já entregue não pode ser despachado');
      }
      if (order.deliveryMotoboy) throw new ConflictError('Pedido já tem motoboy próprio atribuído');
      if (order.uberDelivery) throw new ConflictError('Pedido já tem uma entrega Uber despachada');
      // specs/0307 REQ-4 — uma forma de entrega ativa por pedido.
      if (isLalamoveDeliveryActive(order.lalamoveDelivery)) throw new ConflictError('Pedido já tem uma entrega Lalamove despachada');

      const config = await this.uberDeliveryConfigRepository.findByRestaurantId(req.restaurantId!);
      if (!config) throw new BadRequestError('Configuração Uber Entregas não encontrada — configure em Integrações > Uber Entregas antes de despachar');

      try {
        res.json(200, await this.uberDeliveryDispatchService.dispatch(order, config));
      } catch (error) {
        throw toOperatorError(error);
      }
    });
  }
}
