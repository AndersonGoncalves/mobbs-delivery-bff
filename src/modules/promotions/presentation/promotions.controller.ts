import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { AuditFieldSpec, diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';
import { findConflictingProductIds } from '../domain/find-conflicting-product-ids';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IPromotion } from '../domain/entities/promotion.entity';
import { IPromotionRepository } from '../domain/repositories/promotion.repository.interface';
import { savePromotionSchema, setPromotionActiveSchema } from './promotions.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0044-promocoes-produtos — gestão de promoções pela retaguarda (`/restaurants/me/promotions`,
 * mesmo padrão `restaurantOperatorMiddleware` de `CouponsController`); `dono`/`gerente`, mesmo
 * grupo de papel de cupons/cardápio (`specs/0021-papeis-operador` REQ-3).
 */
/** specs/0241 — rótulos do registro de atividades. */
const PROMOTION_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  name: 'Nome',
  discountPercentage: { label: 'Desconto', format: 'percent' },
  productIds: 'Produtos',
  isActive: 'Ativa',
  startDate: 'Início',
  endDate: 'Fim',
  // specs/0249 S22
  activeDays: 'Dias da semana',
  scheduleStartTime: 'Horário de início',
  scheduleEndTime: 'Horário de fim',
};

export class PromotionsController extends BaseRouter {
  constructor(
    private readonly promotionRepository: IPromotionRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    /** specs/0306 REQ-2 — nomes dos produtos na mensagem de conflito. */
    private readonly productRepository: Pick<IProductRepository, 'findManyByIds'>,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];

    // AC-1
    application.get('/restaurants/me/promotions', ...authenticated, async (req: Request, res: Response) => {
      const promotions = await this.promotionRepository.findByRestaurantId(req.restaurantId!);
      res.json(200, promotions);
    });

    // AC-1/AC-5
    application.post('/restaurants/me/promotions', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(savePromotionSchema, req.body);
      if (payload.isActive) await this.assertNoConflict(req.restaurantId!, payload.productIds);
      const promotion = await this.promotionRepository.create(req.restaurantId!, payload);
      recordAudit(req, {
        area: 'marketing', action: 'promotion.created', description: `Criou a promoção "${promotion.name}" (${promotion.discountPercentage}%)`,
        target: { type: 'promotion', id: promotion.id, label: promotion.name },
      });
      res.json(201, promotion);
    });

    // REQ-1/AC-5 (editar — `isActive` faz parte do mesmo corpo, mesmo padrão de cupons).
    application.put('/restaurants/me/promotions/:id', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(savePromotionSchema, req.body);
      const before = await this.findOwnedPromotion(req.params.id, req.restaurantId!);
      if (payload.isActive) await this.assertNoConflict(req.restaurantId!, payload.productIds, req.params.id);
      const promotion = await this.promotionRepository.update(req.params.id, payload);
      const changes = diffFields(before as unknown as Record<string, unknown>, payload as unknown as Record<string, unknown>, PROMOTION_AUDIT_FIELDS);
      const productsChange = changes.find((change) => change.field === 'productIds');
      if (productsChange) {
        productsChange.from = `${before.productIds.length} produto(s)`;
        productsChange.to = `${payload.productIds.length} produto(s)`;
      }
      recordAudit(req, {
        area: 'marketing', action: 'promotion.updated', description: `Editou a promoção "${promotion.name}"`,
        target: { type: 'promotion', id: promotion.id, label: promotion.name },
        changes,
        onlyIfChanged: true,
      });
      res.json(200, promotion);
    });

    // REQ-6/AC-5 — reativar uma promoção antes inativa também precisa da checagem de conflito
    // (a promoção pode ter sido criada inativa, ou desativada e agora reativada depois de outra
    // promoção já ter assumido algum dos mesmos produtos nesse meio-tempo).
    application.patch('/restaurants/me/promotions/:id/active', ...authenticated, async (req: Request, res: Response) => {
      const { isActive } = parseBody(setPromotionActiveSchema, req.body);
      const existing = await this.findOwnedPromotion(req.params.id, req.restaurantId!);
      if (isActive) await this.assertNoConflict(req.restaurantId!, existing.productIds, req.params.id);
      const promotion = await this.promotionRepository.setActive(req.params.id, isActive);
      if (existing.isActive !== isActive) {
        recordAudit(req, {
          area: 'marketing', action: isActive ? 'promotion.activated' : 'promotion.deactivated',
          description: `${isActive ? 'Ativou' : 'Desativou'} a promoção "${existing.name}"`,
          target: { type: 'promotion', id: existing.id, label: existing.name },
        });
      }
      res.json(200, promotion);
    });

    // specs/0306 REQ-5 — excluir a promoção (os pedidos já guardam o preço cobrado; nada aponta para ela).
    application.del('/restaurants/me/promotions/:id', ...authenticated, async (req: Request, res: Response) => {
      const existing = await this.findOwnedPromotion(req.params.id, req.restaurantId!);
      await this.promotionRepository.delete(existing.id);
      recordAudit(req, {
        area: 'marketing', action: 'promotion.deleted', description: `Excluiu a promoção "${existing.name}"`,
        target: { type: 'promotion', id: existing.id, label: existing.name },
      });
      res.send(204);
    });
  }

  /** REQ-1/AC-5 — `excludePromotionId` evita a promoção conflitar com ela mesma ao editar/reativar. */
  private async assertNoConflict(restaurantId: string, productIds: string[], excludePromotionId?: string): Promise<void> {
    const activePromotions = await this.promotionRepository.findActiveByRestaurantId(restaurantId);
    const otherActivePromotions = activePromotions.filter((promotion) => promotion.id !== excludePromotionId);
    const conflicting = findConflictingProductIds(productIds, otherActivePromotions);
    if (conflicting.length > 0) {
      // specs/0306 REQ-2 — nomes, não ids; produto apagado (sem nome) vira "produto removido".
      const products = await this.productRepository.findManyByIds(conflicting);
      const names = conflicting.map((id) => products.find((product) => product.id === id)?.name ?? 'produto removido');
      throw new ConflictError(`Produto(s) já em outra promoção ativa: ${names.join(', ')}`);
    }
  }

  private async findOwnedPromotion(id: string, restaurantId: string): Promise<IPromotion> {
    const promotion = await this.promotionRepository.findById(id);
    if (!promotion || promotion.restaurantId !== restaurantId) {
      throw new NotFoundError('Promoção não encontrada');
    }
    return promotion;
  }
}
