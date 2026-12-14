import type { ILalamoveConfig } from '../entities/lalamove-config.entity';

export type SaveLalamoveConfigInput = Omit<ILalamoveConfig, 'restaurantId' | 'createdAt' | 'updatedAt'>;

export interface ILalamoveConfigRepository {
  findByRestaurantId(restaurantId: string): Promise<ILalamoveConfig | null>;
  /** REQ-7/plan — o webhook é um só por conta Lalamove: acha as lojas pelo `apiKey` do aviso. */
  findAllByApiKey(apiKey: string): Promise<ILalamoveConfig[]>;
  upsert(restaurantId: string, input: SaveLalamoveConfigInput): Promise<ILalamoveConfig>;
  delete(restaurantId: string): Promise<void>;
}
