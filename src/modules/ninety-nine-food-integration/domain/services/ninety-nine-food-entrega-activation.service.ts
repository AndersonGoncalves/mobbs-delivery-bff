import { BadRequestError } from 'restify-errors';
import type { IRestaurant } from '../../../restaurants/domain/entities/restaurant.entity';
import type { IRestaurantRepository } from '../../../restaurants/domain/repositories/restaurant.repository.interface';
import type { NinetyNineFoodClient } from '../../infra/ninety-nine-food-client';
import type { NinetyNineFoodAuthService } from '../../infra/ninety-nine-food-auth.service';

/**
 * specs/0130 REQ-1 + T016/T019 — ativar/desativar o 99 Entrega de uma loja (renovando o `auth_token` antes).
 * Extraído de `NinetyNineFoodEntregaController` (01/12/2026, specs/0237) para a tela de suporte da plataforma usar
 * exatamente o mesmo código do dono. Desativar: só limpa a marca local se a 99 aceitar.
 */
export class NinetyNineFoodEntregaActivationService {
  constructor(
    private readonly restaurantRepository: Pick<IRestaurantRepository, 'findById' | 'saveNinetyNineFoodBinding' | 'activateNinetyNineFoodEntrega' | 'deactivateNinetyNineFoodEntrega'>,
    private readonly client: Pick<NinetyNineFoodClient, 'activateEntregaService' | 'deactivateEntregaService'>,
    private readonly authService?: Pick<NinetyNineFoodAuthService, 'ensureFreshAuthToken'>,
  ) {}

  /** specs/0130 T019 — renova o `auth_token` perto de expirar e persiste; devolve o restaurante com o token válido. */
  async withFreshAuthToken(restaurant: IRestaurant): Promise<IRestaurant & { ninetyNineFoodAuthToken: string }> {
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

  async activate(restaurantId: string): Promise<{ activated: boolean }> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant?.ninetyNineFoodAuthToken) throw new BadRequestError('Conecte a integração 99Food antes de ativar o 99 Entrega');
    await this.client.activateEntregaService((await this.withFreshAuthToken(restaurant)).ninetyNineFoodAuthToken);
    const updated = await this.restaurantRepository.activateNinetyNineFoodEntrega(restaurantId);
    return { activated: Boolean(updated.ninetyNineFoodEntregaActivatedAt) };
  }

  async deactivate(restaurantId: string): Promise<{ activated: boolean }> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant?.ninetyNineFoodAuthToken) throw new BadRequestError('Conecte a integração 99Food antes de desativar o 99 Entrega');
    await this.client.deactivateEntregaService((await this.withFreshAuthToken(restaurant)).ninetyNineFoodAuthToken);
    const updated = await this.restaurantRepository.deactivateNinetyNineFoodEntrega(restaurantId);
    return { activated: Boolean(updated.ninetyNineFoodEntregaActivatedAt) };
  }
}
