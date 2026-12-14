import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { RappiAuthService } from '../infra/rappi-auth.service';
import { RAPPI_WEBHOOK_EVENTS, RappiClient } from '../infra/rappi-client';

export const RAPPI_PLATFORM_CREDENTIAL_MISSING_MESSAGE =
  'Integração com a Rappi ainda não configurada nesta instância (sem a credencial de integradora da plataforma).';
export const RAPPI_STORE_NOT_IN_INTEGRATION_MESSAGE =
  'Esse Store ID não está associado à integração BsDelivery na Rappi. Peça à Rappi para associar a loja e tente de novo.';
export const RAPPI_STORE_ALREADY_LINKED_MESSAGE = 'Esse Store ID já está vinculado a outro restaurante.';

export class RappiBindingError extends Error {
  constructor(
    readonly kind: 'not-configured' | 'store-not-found' | 'store-taken' | 'rappi-unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'RappiBindingError';
  }
}

/**
 * specs/0308-integracao-rappi REQ-2/REQ-3/REQ-14 — vínculo do restaurante com a loja Rappi, usado
 * pela tela do dono e pelo painel de suporte. Valida o Store ID contra as lojas associadas à
 * integração (`stores-pa`; aceita `rappiId` ou `integrationId` até a Q-4 responder), recusa
 * duplicado e põe/tira a loja dos webhooks. Falha ao mexer no webhook não desfaz o vínculo (o
 * polling cobre); só loga.
 */
export class RappiStoreBindingService {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly authService: RappiAuthService,
    private readonly client: RappiClient,
  ) {}

  async bind(restaurantId: string, rawStoreId: string): Promise<IRestaurant> {
    const storeId = rawStoreId.trim();
    if (!this.authService.isConfigured()) throw new RappiBindingError('not-configured', RAPPI_PLATFORM_CREDENTIAL_MISSING_MESSAGE);

    let stores;
    try {
      stores = await this.authService.withToken((token) => this.client.listStores(token));
    } catch (error) {
      console.error('[rappi-integration] erro listando as lojas da integração:', error);
      throw new RappiBindingError('rappi-unavailable', 'Não foi possível consultar a Rappi agora. Tente de novo em alguns minutos.');
    }
    const store = stores.find((candidate) => candidate.rappiId === storeId || candidate.integrationId === storeId);
    if (!store) throw new RappiBindingError('store-not-found', RAPPI_STORE_NOT_IN_INTEGRATION_MESSAGE);

    const owner = await this.restaurantRepository.findByRappiStoreId(storeId);
    if (owner && owner.id !== restaurantId) throw new RappiBindingError('store-taken', RAPPI_STORE_ALREADY_LINKED_MESSAGE);

    const current = await this.restaurantRepository.findById(restaurantId);
    const saved = await this.restaurantRepository.saveRappiBinding(restaurantId, { storeId, storeName: store.name });
    if (current?.rappiStoreId && current.rappiStoreId !== storeId) await this.updateWebhookStores('remove', current.rappiStoreId);
    await this.updateWebhookStores('add', storeId);
    return saved;
  }

  async unbind(restaurantId: string): Promise<void> {
    const current = await this.restaurantRepository.findById(restaurantId);
    if (current?.rappiStoreId && this.authService.isConfigured()) await this.updateWebhookStores('remove', current.rappiStoreId);
    await this.restaurantRepository.disconnectRappi(restaurantId);
  }

  private async updateWebhookStores(action: 'add' | 'remove', storeId: string): Promise<void> {
    for (const event of RAPPI_WEBHOOK_EVENTS) {
      try {
        await this.authService.withToken((token) =>
          action === 'add' ? this.client.addStoresToWebhook(token, event, [storeId]) : this.client.removeStoresFromWebhook(token, event, [storeId]),
        );
      } catch (error) {
        console.error(`[rappi-integration] erro ao ${action === 'add' ? 'incluir' : 'tirar'} a loja ${storeId} no webhook ${event}:`, error);
      }
    }
  }
}

/** Visão pública do vínculo (sem segredo nenhum — a credencial é só da plataforma). */
export function toRappiBindingView(restaurant: Pick<IRestaurant, 'rappiStoreId' | 'rappiStoreName' | 'rappiConnectedAt'> | null) {
  return {
    connected: Boolean(restaurant?.rappiStoreId),
    rappiStoreId: restaurant?.rappiStoreId ?? null,
    rappiStoreName: restaurant?.rappiStoreName ?? null,
    rappiConnectedAt: restaurant?.rappiConnectedAt ?? null,
  };
}
