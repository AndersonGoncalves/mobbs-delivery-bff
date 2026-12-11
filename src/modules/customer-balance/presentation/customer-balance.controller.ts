import type { Request, Response, Server } from 'restify';
import { NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { CustomerBalanceService } from '../domain/services/customer-balance.service';
import { IRewardScope } from '../domain/reward-scope';

/**
 * specs/0131-cashback-app REQ-3 / specs/0132-programa-fidelidade-app REQ-4 — leitura do cliente
 * logado (nunca de operador): saldo + progresso de fidelidade do restaurante, numa chamada só
 * (o app sempre precisa dos dois conjuntos de dado na mesma tela — `CustomerBalanceBanner`).
 */
export class CustomerBalanceController extends BaseRouter {
  constructor(
    private readonly customerBalanceService: CustomerBalanceService,
    private readonly restaurantRepository: IRestaurantRepository,
    /** specs/0290 — opcionais: sem eles, as listas de participantes saem vazias (= todos). */
    private readonly productRepository?: IProductRepository,
    private readonly menuCategoryRepository?: IMenuCategoryRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.get('/restaurants/:id/customer-balance', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.params.id);
      if (!restaurant) throw new NotFoundError('Restaurante não encontrado');

      const balance = await this.customerBalanceService.getOrCreate(req.user!.uid, restaurant.id);
      res.json(200, {
        balance: balance.balance,
        loyaltyStampCount: balance.loyaltyStampCount,
        cashbackPercent: restaurant.cashbackPercent,
        loyaltyGoalOrders: restaurant.loyaltyGoalOrders,
        loyaltyRewardValue: restaurant.loyaltyRewardValue,
        // specs/0290 REQ-7 — nomes do que participa de cada benefício (categorias primeiro, depois
        // produtos avulsos). Vazio = vale para todos os produtos, e o app não mostra aviso nenhum.
        ...(await this.participantNames(restaurant)),
      });
    });
  }

  private async participantNames(restaurant: IRestaurant): Promise<{ cashbackParticipants: string[]; loyaltyParticipants: string[] }> {
    const cashbackScope: IRewardScope = { productIds: restaurant.cashbackProductIds, categoryIds: restaurant.cashbackCategoryIds };
    const loyaltyScope: IRewardScope = { productIds: restaurant.loyaltyProductIds, categoryIds: restaurant.loyaltyCategoryIds };
    const productIds = [...new Set([...(cashbackScope.productIds ?? []), ...(loyaltyScope.productIds ?? [])])];
    const categoryIds = [...new Set([...(cashbackScope.categoryIds ?? []), ...(loyaltyScope.categoryIds ?? [])])];

    const productNames = new Map<string, string>();
    if (productIds.length > 0 && this.productRepository) {
      for (const product of await this.productRepository.findManyByIds(productIds)) {
        // Produto de outro restaurante nunca entra (id forjado/colado errado).
        if (product.restaurantId === restaurant.id) productNames.set(product.id, product.name);
      }
    }
    const categoryNames = new Map<string, string>();
    if (categoryIds.length > 0 && this.menuCategoryRepository) {
      const categories = await Promise.all(categoryIds.map((id) => this.menuCategoryRepository!.findById(id)));
      for (const category of categories) {
        if (category && category.restaurantId === restaurant.id) categoryNames.set(category.id, category.name);
      }
    }

    // Excluídos somem da lista (REQ-2: escolha que não existe mais é ignorada).
    const names = (scope: IRewardScope) => [
      ...(scope.categoryIds ?? []).flatMap((id) => (categoryNames.has(id) ? [categoryNames.get(id)!] : [])),
      ...(scope.productIds ?? []).flatMap((id) => (productNames.has(id) ? [productNames.get(id)!] : [])),
    ];
    return { cashbackParticipants: restaurant.cashbackPercent ? names(cashbackScope) : [], loyaltyParticipants: restaurant.loyaltyGoalOrders ? names(loyaltyScope) : [] };
  }
}
