import type { Request, Response, Server } from 'restify';
import { BadRequestError, ForbiddenError, UnprocessableEntityError } from 'restify-errors';

import { environment } from '../../../shared/config/environment';
import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { ILalamoveConfig } from '../domain/entities/lalamove-config.entity';
import type { ILalamoveConfigRepository } from '../domain/repositories/lalamove-config.repository.interface';
import type { IGeocodingService } from '../infra/geocoding.service';
import { LalamoveApiError, LalamoveCity, LalamoveClient, lalamoveEnvironmentFromKey } from '../infra/lalamove-client';
import { saveLalamoveConfigSchema } from './lalamove-config.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

export const LALAMOVE_WEBHOOK_PATH = '/webhooks/lalamove';
export const LALAMOVE_DISABLED_MESSAGE = 'Integração com a Lalamove indisponível no momento.';

/** Comparação de cidade sem acento e sem caixa (Q-1: a fonte da verdade é `GET /v3/cities`). */
export function normalizeCityName(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

export function findCity(cities: LalamoveCity[], cityName: string): LalamoveCity | undefined {
  const wanted = normalizeCityName(cityName);
  if (!wanted) return undefined;
  return cities.find((city) => normalizeCityName(city.name ?? '') === wanted);
}

/** REQ-13 — nunca devolve o secret. */
export function toLalamovePublicView(config: ILalamoveConfig | null) {
  if (!config) return { connected: false };
  return {
    connected: true,
    apiKey: config.apiKey,
    environment: config.environment,
    pickup: config.pickup,
    serviceType: config.serviceType,
    city: config.city,
    cityServed: config.cityServed,
    webhookRegistered: config.webhookRegistered,
    webhookUrl: `${environment.server.publicBaseUrl}${LALAMOVE_WEBHOOK_PATH}`,
  };
}

/**
 * specs/0307-integracao-lalamove REQ-1/REQ-12/REQ-13/REQ-14 — cadastro da conta Lalamove do
 * restaurante. Mesma divisão de acesso de `UberDeliveryConfigController`: leitura para dono/gerente
 * (o kanban decide se mostra "Despachar via Lalamove"), escrita só para o dono. Com o switch global
 * desligado, a leitura devolve "não conectado" (o card esconde o botão) e a escrita é recusada.
 */
/** specs/0307 T023 — veículo padrão ao conectar: moto (documentos, pacotes pequenos e comida). */
const DEFAULT_LALAMOVE_SERVICE = 'LALAGO';

export class LalamoveConfigController extends BaseRouter {
  constructor(
    private readonly configRepository: ILalamoveConfigRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly platformConfigRepository: IPlatformConfigRepository,
    private readonly geocodingService: IGeocodingService,
    private readonly client: LalamoveClient,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    private readonly allowProduction: boolean = environment.lalamove.allowProduction,
  ) {
    super();
  }

  private async assertEnabled(): Promise<void> {
    if (!(await this.platformConfigRepository.isLalamoveIntegrationEnabled())) throw new ForbiddenError(LALAMOVE_DISABLED_MESSAGE);
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware, requireOperatorRole('dono', 'gerente')];
    const configAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware, requireOperatorRole('dono')];

    application.get('/restaurants/me/lalamove-config', ...operatorAuthenticated, async (req: Request, res: Response) => {
      if (!(await this.platformConfigRepository.isLalamoveIntegrationEnabled())) {
        res.json(200, { connected: false });
        return;
      }
      res.json(200, toLalamovePublicView(await this.configRepository.findByRestaurantId(req.restaurantId!)));
    });

    // REQ-1 — veículos que a Lalamove informa para a cidade do restaurante (seletor da tela).
    application.get('/restaurants/me/lalamove-config/services', ...configAuthenticated, async (req: Request, res: Response) => {
      await this.assertEnabled();
      const config = await this.configRepository.findByRestaurantId(req.restaurantId!);
      if (!config) throw new BadRequestError('Conecte a conta da Lalamove antes de escolher o veículo');
      try {
        const cities = await this.client.getCities({ apiKey: config.apiKey, apiSecret: config.apiSecret });
        const city = findCity(cities, config.city);
        res.json(200, {
          city: config.city,
          cityServed: !!city,
          services: (city?.services ?? []).map((service) => ({ key: service.key, description: service.description })),
        });
      } catch (error) {
        throw this.toConfigError(error);
      }
    });

    application.put('/restaurants/me/lalamove-config', ...configAuthenticated, async (req: Request, res: Response) => {
      await this.assertEnabled();
      const input = parseBody(saveLalamoveConfigSchema, req.body);
      const restaurantId = req.restaurantId!;

      // REQ-14 — o ambiente sai do prefixo da chave; hml pode bloquear chave de produção.
      const lalamoveEnvironment = lalamoveEnvironmentFromKey(input.apiKey);
      if (!lalamoveEnvironment) throw new BadRequestError('A API key da Lalamove começa com pk_test (sandbox) ou pk_prod (produção).');
      if (lalamoveEnvironment === 'production' && !this.allowProduction) {
        throw new BadRequestError('Este ambiente aceita só chave de sandbox da Lalamove (pk_test).');
      }

      const existing = await this.configRepository.findByRestaurantId(restaurantId);
      const apiSecret = input.apiSecret || (existing?.apiKey === input.apiKey ? existing.apiSecret : '');
      if (!apiSecret) throw new BadRequestError('Informe o API secret da Lalamove');
      const credentials = { apiKey: input.apiKey, apiSecret };

      // REQ-1 — testa as credenciais e descobre se a cidade do restaurante é atendida.
      let cities: LalamoveCity[];
      try {
        cities = await this.client.getCities(credentials);
      } catch (error) {
        throw this.toConfigError(error);
      }
      const restaurant = await this.restaurantRepository.findById(restaurantId);
      const cityName = restaurant?.address?.city ?? '';
      const city = findCity(cities, cityName);

      const restaurantAddress = restaurant?.address
        ? `${restaurant.address.street}, ${restaurant.address.number} - ${restaurant.address.neighborhood}, ${restaurant.address.city} - ${restaurant.address.state}, ${restaurant.address.zipCode}`
        : '';
      const pickupAddress = input.pickupAddress || existing?.pickup.address || restaurantAddress;
      if (!pickupAddress) throw new BadRequestError('Informe o endereço de coleta (o restaurante ainda não tem endereço cadastrado)');
      const samePickup = existing && existing.pickup.address === pickupAddress;
      const point = samePickup ? existing.pickup : await this.geocodingService.geocode(pickupAddress);
      if (!point) throw new UnprocessableEntityError('Não foi possível localizar o endereço de coleta. Confira o endereço.');

      const availableKeys = (city?.services ?? []).map((service) => service.key);
      // specs/0307 T023 (30/12/2026) — ao conectar, a moto (LALAGO) vem marcada quando a cidade tem; senão o 1º da lista.
      // Antes era sempre o 1º da Lalamove (em Fortaleza, CAR).
      const defaultServiceType = availableKeys.includes(DEFAULT_LALAMOVE_SERVICE) ? DEFAULT_LALAMOVE_SERVICE : availableKeys[0];
      const serviceType = input.serviceType || (existing?.apiKey === input.apiKey ? existing.serviceType : '') || defaultServiceType || DEFAULT_LALAMOVE_SERVICE;
      if (city && input.serviceType && !availableKeys.includes(input.serviceType)) {
        throw new BadRequestError('Esse veículo não está disponível na cidade do restaurante');
      }

      // Registro automático do webhook; se falhar, a tela mostra a URL para colar no portal.
      let webhookRegistered = true;
      try {
        await this.client.setWebhook(credentials, `${environment.server.publicBaseUrl}${LALAMOVE_WEBHOOK_PATH}`);
      } catch (error) {
        webhookRegistered = false;
        console.error(`[lalamove-integration] não foi possível registrar o webhook do restaurante ${restaurantId}:`, error instanceof Error ? error.message : error);
      }

      const config = await this.configRepository.upsert(restaurantId, {
        apiKey: input.apiKey,
        apiSecret,
        environment: lalamoveEnvironment,
        pickup: { address: pickupAddress, lat: point.lat, lng: point.lng },
        serviceType,
        city: city?.name ?? cityName,
        cityServed: !!city,
        webhookRegistered,
      });
      res.json(200, toLalamovePublicView(config));
    });

    application.del('/restaurants/me/lalamove-config', ...configAuthenticated, async (req: Request, res: Response) => {
      await this.configRepository.delete(req.restaurantId!);
      res.send(204);
    });
  }

  private toConfigError(error: unknown): unknown {
    if (error instanceof LalamoveApiError) {
      if (error.status === 401 || error.status === 403) return new BadRequestError('Credenciais da Lalamove recusadas. Confira a API key e o secret.');
      if (error.status === 429) return new UnprocessableEntityError('Muitas chamadas à Lalamove. Tente de novo em instantes.');
      if (error.status >= 400 && error.status < 500) return new BadRequestError(`A Lalamove recusou as credenciais: ${error.detail ?? error.errorId ?? `código ${error.status}`}`);
    }
    return error;
  }
}
