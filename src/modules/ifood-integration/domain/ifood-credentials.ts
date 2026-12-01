import { environment } from '../../../shared/config/environment';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

export interface IFoodAppCredentials {
  clientId: string;
  clientSecret: string;
}

export interface IFoodPlatformApp {
  clientId?: string;
  clientSecret?: string;
}

/** specs/0236 REQ-1 — o app centralizado da plataforma está configurado no ambiente? */
export function isIFoodPlatformAppConfigured(platform: IFoodPlatformApp = environment.ifood): boolean {
  return Boolean(platform.clientId && platform.clientSecret);
}

/**
 * specs/0236 REQ-4 — credenciais usadas para falar com o iFood em nome do restaurante: as próprias do
 * restaurante (legado/teste) quando gravadas; senão as do app da plataforma. Sem Merchant ID (não
 * vinculado) ou sem nenhuma das duas → `null`.
 */
export function resolveIFoodCredentials(
  restaurant: Pick<IRestaurant, 'ifoodMerchantId' | 'ifoodClientId' | 'ifoodClientSecret'> | null | undefined,
  platform: IFoodPlatformApp = environment.ifood,
): IFoodAppCredentials | null {
  if (!restaurant?.ifoodMerchantId) return null;
  if (restaurant.ifoodClientId && restaurant.ifoodClientSecret) {
    return { clientId: restaurant.ifoodClientId, clientSecret: restaurant.ifoodClientSecret };
  }
  if (platform.clientId && platform.clientSecret) {
    return { clientId: platform.clientId, clientSecret: platform.clientSecret };
  }
  return null;
}
