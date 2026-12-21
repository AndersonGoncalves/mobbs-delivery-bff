import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IIntegrationHealth, IntegrationHealthKey, IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { MercadoPagoApiError } from '../../payments-mercadopago/infra/mercado-pago-client';
import { NinetyNineFoodApiError, NinetyNineFoodHttpError } from '../../ninety-nine-food-integration/infra/ninety-nine-food-client';
import { KeetaApiError } from '../../keeta-integration/infra/keeta-client';
import { RappiApiError, RappiStore } from '../../rappi-integration/infra/rappi-client';

type CheckResult = Omit<IIntegrationHealth, 'at'>;

/** specs/0350 REQ-1 — o que o verificador precisa de cada integração (só as configuradas na plataforma). */
export interface IntegrationHealthChecks {
  mercadoPago?: { getMe(accessToken: string): Promise<unknown> };
  ninetyNineFood?: { getAuthtokenForNewBinding(appShopId: string): Promise<unknown> };
  keeta?: {
    ensureFreshAccessToken(current: { accessToken: string; refreshToken: string; tokenExpiresAt?: string }): Promise<{
      accessToken: string;
      refreshed?: { accessToken: string; refreshToken: string; tokenExpiresAt: string };
    }>;
    getAuthorizedShops(accessToken: string): Promise<{ shops: { id: string }[] }>;
  };
  /** `isEnabled` = switch global da Rappi (com ele desligado, nada da Rappi roda; não há o que avisar). */
  rappi?: { isEnabled(): Promise<boolean>; listStores(): Promise<RappiStore[]> };
}

const OK: CheckResult = { status: 'ok' };
const DENIED: CheckResult = { status: 'sem-permissao' };

const PLATFORM_NAMES = {
  mercadoPago: { subject: 'O Mercado Pago', from: 'do Mercado Pago' },
  ninetyNineFood: { subject: 'A 99Food', from: 'da 99Food' },
  keeta: { subject: 'A Keeta', from: 'da Keeta' },
  rappi: { subject: 'A Rappi', from: 'da Rappi' },
} as const;

/** Mensagem curta, só com o status HTTP (REQ-6: nunca o corpo da resposta). */
function failure(status: number | undefined, key: IntegrationHealthKey): CheckResult {
  const names = PLATFORM_NAMES[key];
  return { status: 'erro', error: status ? `${names.subject} respondeu ${status}.` : `Sem resposta ${names.from}.` };
}

/** Mercado Pago: 401/403 = autorização vencida ou revogada. */
export function classifyMercadoPagoError(error: unknown): CheckResult {
  if (error instanceof MercadoPagoApiError) return error.status === 401 || error.status === 403 ? DENIED : failure(error.status, 'mercadoPago');
  return failure(undefined, 'mercadoPago');
}

/** 99Food: erro de negócio (`errno`) na consulta do token = a loja não está mais autorizada. */
export function classifyNinetyNineFoodError(error: unknown): CheckResult {
  if (error instanceof NinetyNineFoodApiError) return DENIED;
  if (error instanceof NinetyNineFoodHttpError) return error.status === 401 || error.status === 403 ? DENIED : failure(error.status, 'ninetyNineFood');
  return failure(undefined, 'ninetyNineFood');
}

/** Keeta: erro de negócio (`code`) ou 401/403 = autorização vencida ou revogada. */
export function classifyKeetaError(error: unknown): CheckResult {
  if (error instanceof KeetaApiError) {
    if (error.code !== undefined || error.httpStatus === 401 || error.httpStatus === 403) return DENIED;
    return failure(error.httpStatus, 'keeta');
  }
  return failure(undefined, 'keeta');
}

/** Rappi: a credencial é da plataforma; falha aqui é técnica para todas as lojas vinculadas. */
export function classifyRappiError(error: unknown): CheckResult {
  return failure(error instanceof RappiApiError ? error.status : undefined, 'rappi');
}

/**
 * specs/0350 REQ-1/REQ-2 — confere, a cada rodada, se a autorização de cada integração vinculada ainda vale e
 * grava o resultado em `integrationHealth` só quando muda. 99Food, Keeta e Mercado Pago só falam com a
 * plataforma quando há pedido: sem este verificador, uma autorização caída ficava invisível (specs/0349 fez o
 * mesmo para o iFood, pelo próprio polling). Cada loja e cada integração falham isoladas (só log).
 */
export class IntegrationHealthWorker {
  constructor(
    private readonly restaurantRepository: Pick<IRestaurantRepository, 'listAll' | 'updateIntegrationHealth' | 'saveKeetaBinding'>,
    private readonly checks: IntegrationHealthChecks,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async run(): Promise<void> {
    const restaurants = await this.restaurantRepository.listAll();

    let rappiStores: RappiStore[] | undefined;
    let rappiFailure: CheckResult | undefined;
    if (this.checks.rappi && restaurants.some((restaurant) => restaurant.rappiStoreId) && (await this.checks.rappi.isEnabled())) {
      try {
        rappiStores = await this.checks.rappi.listStores();
      } catch (error) {
        console.error('[integration-health] erro listando as lojas da integração Rappi:', error);
        rappiFailure = classifyRappiError(error);
      }
    }

    for (const restaurant of restaurants) {
      if (restaurant.mercadoPagoAccessToken && this.checks.mercadoPago) {
        await this.check(restaurant, 'mercadoPago', () => this.checkMercadoPago(restaurant));
      }
      if (restaurant.ninetyNineFoodAppShopId && restaurant.ninetyNineFoodAuthToken && this.checks.ninetyNineFood) {
        await this.check(restaurant, 'ninetyNineFood', () => this.checkNinetyNineFood(restaurant));
      }
      if (restaurant.keetaShopId && restaurant.keetaAccessToken && restaurant.keetaRefreshToken && this.checks.keeta) {
        await this.check(restaurant, 'keeta', () => this.checkKeeta(restaurant));
      }
      if (restaurant.rappiStoreId && (rappiStores || rappiFailure)) {
        const storeId = restaurant.rappiStoreId;
        const result = rappiFailure ?? (rappiStores!.some((store) => store.rappiId === storeId || store.integrationId === storeId) ? OK : DENIED);
        await this.record(restaurant, 'rappi', result, false);
      }
    }
  }

  private async check(restaurant: IRestaurant, key: IntegrationHealthKey, run: () => Promise<{ result: CheckResult; force?: boolean }>): Promise<void> {
    let outcome: { result: CheckResult; force?: boolean };
    try {
      outcome = await run();
    } catch (error) {
      console.error(`[integration-health] erro verificando ${key} do restaurante ${restaurant.id}:`, error);
      return;
    }
    await this.record(restaurant, key, outcome.result, outcome.force ?? false);
  }

  private async checkMercadoPago(restaurant: IRestaurant): Promise<{ result: CheckResult }> {
    const expiresAt = restaurant.mercadoPagoTokenExpiresAt ? new Date(restaurant.mercadoPagoTokenExpiresAt).getTime() : undefined;
    if (expiresAt !== undefined && !Number.isNaN(expiresAt) && expiresAt <= this.now().getTime()) return { result: DENIED };
    try {
      await this.checks.mercadoPago!.getMe(restaurant.mercadoPagoAccessToken!);
      return { result: OK };
    } catch (error) {
      return { result: classifyMercadoPagoError(error) };
    }
  }

  private async checkNinetyNineFood(restaurant: IRestaurant): Promise<{ result: CheckResult }> {
    try {
      await this.checks.ninetyNineFood!.getAuthtokenForNewBinding(restaurant.ninetyNineFoodAppShopId!);
      return { result: OK };
    } catch (error) {
      return { result: classifyNinetyNineFoodError(error) };
    }
  }

  /** O refresh token da Keeta é de uso único: renovado aqui, o novo par é gravado antes de seguir (AC-2). */
  private async checkKeeta(restaurant: IRestaurant): Promise<{ result: CheckResult; force?: boolean }> {
    let accessToken: string;
    let force = false;
    try {
      const fresh = await this.checks.keeta!.ensureFreshAccessToken({
        accessToken: restaurant.keetaAccessToken!,
        refreshToken: restaurant.keetaRefreshToken!,
        tokenExpiresAt: restaurant.keetaTokenExpiresAt,
      });
      accessToken = fresh.accessToken;
      if (fresh.refreshed) {
        // `saveKeetaBinding` apaga `integrationHealth.keeta` (REQ-3): grava de novo mesmo sem mudança.
        await this.restaurantRepository.saveKeetaBinding(restaurant.id, {
          shopId: restaurant.keetaShopId!,
          brandId: restaurant.keetaBrandId,
          ...fresh.refreshed,
        });
        force = true;
      }
    } catch (error) {
      return { result: classifyKeetaError(error) };
    }
    try {
      const { shops } = await this.checks.keeta!.getAuthorizedShops(accessToken);
      return { result: shops.some((shop) => shop.id === restaurant.keetaShopId) ? OK : DENIED, force };
    } catch (error) {
      return { result: classifyKeetaError(error), force };
    }
  }

  private async record(restaurant: IRestaurant, key: IntegrationHealthKey, result: CheckResult, force: boolean): Promise<void> {
    const current = restaurant.integrationHealth?.[key];
    if (!force && current?.status === result.status && current.error === result.error) return;
    try {
      await this.restaurantRepository.updateIntegrationHealth(restaurant.id, key, {
        status: result.status,
        at: this.now().toISOString(),
        ...(result.error ? { error: result.error } : {}),
      });
    } catch (error) {
      console.error(`[integration-health] não foi possível gravar a situação de ${key} do restaurante ${restaurant.id}:`, error);
    }
  }
}
