import { IPromotion, PromotionSchedule } from '../entities/promotion.entity';

/** REQ-1/REQ-7 — mesmo shape usado pra criar e editar (`PromotionsController`, POST/PUT). */
/** specs/0249 S22 — `PromotionSchedule` ausente no corpo = sem agendamento (apaga o anterior). */
export interface PromotionInput extends PromotionSchedule {
  name: string;
  discountPercentage: number;
  productIds: string[];
  isActive: boolean;
  startDate: string;
  /** specs/0084-promocao-sem-data-fim — ausente/undefined = promoção sem data de fim. */
  endDate?: string;
}

export interface IPromotionRepository {
  /** Todas as promoções do restaurante (retaguarda, REQ-1), mais recente primeiro. */
  findByRestaurantId(restaurantId: string): Promise<IPromotion[]>;

  /**
   * Só `isActive: true` (sem filtro de janela de datas — quem chama aplica
   * `isPromotionCurrentlyActive`, `promotion-pricing.ts`, quando precisa do preço/tag). Usado
   * tanto na resolução do cardápio quanto na validação de conflito (REQ-1/AC-5).
   */
  findActiveByRestaurantId(restaurantId: string): Promise<IPromotion[]>;

  findById(id: string): Promise<IPromotion | null>;

  create(restaurantId: string, input: PromotionInput): Promise<IPromotion>;

  update(id: string, input: PromotionInput): Promise<IPromotion>;

  /** REQ-6 — toggle dedicado, mesmo padrão de `Restaurant.isActive`/`setActive`. */
  setActive(id: string, isActive: boolean): Promise<IPromotion>;

  /** specs/0306 REQ-5 — exclui de vez. */
  delete(id: string): Promise<void>;
}
