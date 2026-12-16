import type { Request, Response, Server } from 'restify';
import { z } from 'zod';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { defaultPrimaryColorFor } from '../domain/default-primary-color';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

// specs/0185 — itens opcionais do checklist (os que o BFF não deriva do estado do restaurante).
// specs/0230 REQ-2 — `pix`/`whatsapp` também: opcionais, concluem ao abrir a página.
// specs/0249 S18 — `customerApp` também: conclui ao abrir a tela "App do cliente".
const visitedItemSchema = z.object({
  key: z.enum(['catalog', 'products', 'tables', 'operators', 'rawMaterials', 'onboardingLink', 'pix', 'whatsapp', 'customerApp']),
}).strict();

/**
 * specs/0039-onboarding-primeiro-acesso REQ-3/REQ-4/REQ-5 — checklist sempre derivado do estado
 * real (sem flag "onboarding concluído" persistida): cada item reflete uma condição que já
 * existe em algum lugar do restaurante, então mesmo um restaurante criado fora do autocadastro
 * (seed manual, por exemplo) recebe um checklist coerente com o que ele realmente tem.
 */
export class OnboardingChecklistController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly menuCategoryRepository: IMenuCategoryRepository,
    private readonly productRepository: IProductRepository,
    // specs/0249 S60 — `hasOrders`: a Home mostra o painel do dia a partir do primeiro pedido.
    private readonly orderRepository: Pick<IOrderRepository, 'hasAnyOrder'>,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const authenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware];

    application.get('/restaurants/me/onboarding-checklist', ...authenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      const found = this.render(restaurant);

      const [categories, products, hasOrders] = await Promise.all([
        this.menuCategoryRepository.listByRestaurant(req.restaurantId!),
        this.productRepository.listByRestaurant(req.restaurantId!),
        this.orderRepository.hasAnyOrder(req.restaurantId!),
      ]);

      // specs/0230 REQ-3 — Pix e WhatsApp são opcionais: concluídos ao configurar OU só de abrir a página.
      const visitedItems = found.onboardingVisitedItems ?? [];
      const items = [
        { key: 'profile', done: !!found.address },
        { key: 'catalog', done: categories.length > 0 && products.length > 0 },
        { key: 'businessHours', done: !!found.businessHoursReviewedAt },
        { key: 'pix', done: !!found.pixKey || visitedItems.includes('pix') },
        // specs/0070 — WhatsApp conectado é o que envia as mensagens automáticas pro cliente; e o
        // app do cliente é considerado personalizado quando tem logo ou cor primária (nenhum dos
        // dois nasce preenchido no autocadastro).
        { key: 'whatsapp', done: !!found.whatsappConnected || visitedItems.includes('whatsapp') },
        // specs/0249 S18 — o autocadastro grava a cor padrão da plataforma (`DEFAULT_PRIMARY_COLOR`),
        // então "tem cor primária" deixava o item marcado sem o dono ter feito nada. Agora conclui
        // ao abrir a tela (mesma regra de produtos/cardápio), ou com logo / cor diferente da padrão
        // (lojas que já personalizaram antes desta regra continuam concluídas).
        {
          key: 'customerApp',
          done:
            visitedItems.includes('customerApp') ||
            !!found.logoUrl ||
            // specs/0324 REQ-2 — compara com a cor padrão do ramo da loja (o autocadastro grava
            // a cor do ramo), não só com o azul da plataforma.
            (!!found.primaryColor && found.primaryColor.toUpperCase() !== defaultPrimaryColorFor(found.category).toUpperCase()),
        },
      ];

      res.json(200, { items, allDone: items.every((item) => item.done), visitedItems, hasOrders });
    });

    application.post('/restaurants/me/onboarding-checklist/visited', ...authenticated, async (req: Request, res: Response) => {
      const { key } = parseBody(visitedItemSchema, req.body);
      this.render(await this.restaurantRepository.findById(req.restaurantId!));
      await this.restaurantRepository.markOnboardingItemVisited(req.restaurantId!, key);
      res.send(204);
    });
  }
}
