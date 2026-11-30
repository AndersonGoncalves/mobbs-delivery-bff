import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { NinetyNineFoodEntregaDispatchService } from '../domain/services/ninety-nine-food-entrega-dispatch.service';
import { NinetyNineFoodApiError, NinetyNineFoodClient } from '../infra/ninety-nine-food-client';
import type { NinetyNineFoodAuthService } from '../infra/ninety-nine-food-auth.service';
import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0130-integracao-99-entrega REQ-1/REQ-2/REQ-8/REQ-9 — ativar o serviço (uma vez por loja,
 * reaproveita o `auth_token` de `specs/0122`) e despachar/cancelar 99 Entrega por pedido,
 * restrito a dono/gerente (mesmo critério de `UberDeliveryOrderActionsController`). Validação de
 * precondição (REQ-8) fica aqui, não no serviço — mesmo raciocínio documentado em
 * `UberDeliveryOrderActionsController`/`FiscalOrderActionsController`.
 */
export class NinetyNineFoodEntregaController extends BaseRouter {
  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly dispatchService: NinetyNineFoodEntregaDispatchService,
    private readonly client: NinetyNineFoodClient,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // specs/0130 T019 (achado de homologação 30/11/2026) — o `auth_token` da loja vale ~50 min; sem
    // renovar, todo despacho do 99 Entrega falhava ~1 h depois de vincular. Opcional só pros testes
    // antigos; em produção sempre injetado (`main.ts`).
    private readonly authService?: Pick<NinetyNineFoodAuthService, 'ensureFreshAuthToken'>,
  ) {
    super();
  }

  /** specs/0130 T019 — mesmo raciocínio de `OrdersController.ensureFresh99FoodAuthToken`: renova o
   * `auth_token` perto de expirar e persiste; devolve o restaurante com o token válido. */
  private async withFreshAuthToken(restaurant: IRestaurant): Promise<IRestaurant & { ninetyNineFoodAuthToken: string }> {
    const current = restaurant.ninetyNineFoodAuthToken!;
    if (!this.authService || !restaurant.ninetyNineFoodAppShopId) return { ...restaurant, ninetyNineFoodAuthToken: current };
    const { authToken, refreshed } = await this.authService.ensureFreshAuthToken(restaurant.ninetyNineFoodAppShopId, {
      authToken: current,
      tokenExpiresAt: restaurant.ninetyNineFoodTokenExpiresAt,
    });
    if (refreshed) {
      await this.restaurantRepository.saveNinetyNineFoodBinding(restaurant.id, {
        appShopId: restaurant.ninetyNineFoodAppShopId,
        authToken: refreshed.authToken,
        tokenExpiresAt: refreshed.tokenExpiresAt,
      });
    }
    return { ...restaurant, ninetyNineFoodAuthToken: authToken, ninetyNineFoodTokenExpiresAt: refreshed?.tokenExpiresAt ?? restaurant.ninetyNineFoodTokenExpiresAt };
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    application.post('/restaurants/me/99food/entrega/activate', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.ninetyNineFoodAuthToken) {
        throw new BadRequestError('Conecte a integração 99Food antes de ativar o 99 Entrega');
      }

      await this.client.activateEntregaService((await this.withFreshAuthToken(restaurant)).ninetyNineFoodAuthToken);
      const updated = await this.restaurantRepository.activateNinetyNineFoodEntrega(req.restaurantId!);
      res.json(200, { activated: Boolean(updated.ninetyNineFoodEntregaActivatedAt) });
    });

    // specs/0130 T016 (pedido do usuário, 30/11/2026) — "Desvincular" do 99 Entrega: desativa na 99
    // primeiro; só limpa a marca local se a 99 aceitar (nunca "desativado aqui e ativo lá").
    application.post('/restaurants/me/99food/entrega/deactivate', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.ninetyNineFoodAuthToken) {
        throw new BadRequestError('Conecte a integração 99Food antes de desativar o 99 Entrega');
      }

      await this.client.deactivateEntregaService((await this.withFreshAuthToken(restaurant)).ninetyNineFoodAuthToken);
      const updated = await this.restaurantRepository.deactivateNinetyNineFoodEntrega(req.restaurantId!);
      res.json(200, { activated: Boolean(updated.ninetyNineFoodEntregaActivatedAt) });
    });

    application.post('/restaurants/me/orders/:id/99food-entrega/dispatch', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');

      // REQ-8 — só pedidos de origem 99Food (a API exige um "99Food order ID"), nunca pedido do
      // canal próprio.
      if (order.source !== '99food') throw new BadRequestError('99 Entrega só se aplica a pedidos recebidos do 99Food');
      if (order.orderType !== 'delivery') throw new BadRequestError('99 Entrega só se aplica a pedidos de entrega');
      if (order.status === 'cancelado' || order.status === 'entregue') {
        throw new BadRequestError('Pedido cancelado ou já entregue não pode ser despachado');
      }
      if (order.deliveryMotoboy) throw new ConflictError('Pedido já tem motoboy próprio atribuído');
      if (order.entregaDelivery) throw new ConflictError('Pedido já tem uma entrega 99 Entrega despachada');

      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.ninetyNineFoodEntregaActivatedAt) {
        throw new BadRequestError('Ative o 99 Entrega em Integrações > 99Food antes de despachar');
      }

      // specs/0130 T018 (pedido do usuário, 30/11/2026) — antes o operador via o erro técnico cru
      // ("Error: 99Food (POST /v3/entrega/order/estimation) respondeu errno 12051..."); agora uma
      // mensagem que ele entende, e o detalhe técnico fica só no log.
      let updated;
      try {
        updated = await this.dispatchService.dispatch(order, await this.withFreshAuthToken(restaurant));
      } catch (error) {
        throw toEntregaDispatchError(error, order.id);
      }
      res.json(200, updated);
    });

    application.post('/restaurants/me/orders/:id/99food-entrega/cancel', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');
      if (!order.entregaDelivery?.entregaOrderId) throw new BadRequestError('Pedido não tem entrega 99 Entrega ativa');

      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      if (!restaurant?.ninetyNineFoodAuthToken) throw new BadRequestError('Restaurante sem integração 99Food conectada');

      await this.client.cancelEntregaOrder((await this.withFreshAuthToken(restaurant)).ninetyNineFoodAuthToken, { entregaOrderId: order.entregaDelivery.entregaOrderId });
      const updated = await this.orderRepository.updateEntregaDelivery(order.id, { ...order.entregaDelivery, status: 'cancelado' });
      res.json(200, updated);
    });
  }
}

/** errno da cotação do 99 Entrega quando o trajeto não é atendido (coleta e entrega fora da área). */
const ENTREGA_ROUTE_NOT_SERVED_ERRNO = 12051;

/** specs/0130 T018 — traduz a falha do despacho em mensagem pro operador (detalhe técnico só no log). */
export function toEntregaDispatchError(error: unknown, orderId: string): Error {
  console.error(`[99food-entrega] falha ao despachar o pedido ${orderId}:`, error);
  // specs/0130 T018 — o 12051 só significa "trajeto fora da área" na COTAÇÃO (confirmado em homologação:
  // coleta em Goiânia passa); na criação da entrega o mesmo código tem outra causa — mensagem genérica.
  if (error instanceof NinetyNineFoodApiError && error.errno === ENTREGA_ROUTE_NOT_SERVED_ERRNO && error.path.endsWith('/order/estimation')) {
    return new BadRequestError(
      'A 99 Entrega não atende esse trajeto: o endereço do restaurante e o do cliente estão fora da área de atendimento da 99. Confira o endereço do restaurante ou despache por outro meio.',
    );
  }
  if (error instanceof NinetyNineFoodApiError) {
    const step = error.path.endsWith('/order/place') ? 'criar a entrega' : 'a solicitação de entregador';
    return new BadRequestError(`A 99 recusou ${step} (código ${error.errno}). Tente de novo em instantes ou despache por outro meio.`);
  }
  if (error instanceof Error && /endereço/i.test(error.message)) {
    return new BadRequestError(error.message.replace(/ — .*/, '.'));
  }
  return new ServiceUnavailableError('Não foi possível chamar a 99 Entrega agora. Tente de novo em instantes ou despache por outro meio.');
}

