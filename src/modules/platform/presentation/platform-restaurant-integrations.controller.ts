import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError, ServiceUnavailableError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IFiscalConfigRepository } from '../../fiscal-integration/domain/repositories/fiscal-config.repository.interface';
import { saveFiscalConfigSchema, setFiscalAutoEmitEnabledSchema, setFiscalProductionEnabledSchema } from '../../fiscal-integration/presentation/fiscal-config.schemas';
import type { IPaymentRepository } from '../../orders/domain/repositories/payment.repository.interface';
import type { NinetyNineFoodEntregaActivationService } from '../../ninety-nine-food-integration/domain/services/ninety-nine-food-entrega-activation.service';
import { NinetyNineFoodApiError } from '../../ninety-nine-food-integration/infra/ninety-nine-food-client';
import { toPublicView as toPublicFiscalView } from '../../fiscal-integration/presentation/fiscal-config.controller';
import { IUberDeliveryConfigRepository } from '../../uber-direct-integration/domain/repositories/uber-delivery-config.repository.interface';
import { saveUberDeliveryConfigSchema } from '../../uber-direct-integration/presentation/uber-delivery-config.schemas';
import { toPublicView as toPublicUberDirectView } from '../../uber-direct-integration/presentation/uber-delivery-config.controller';
import { IFOOD_PLATFORM_APP_MISSING_MESSAGE, saveIFoodCredentialsSchema } from '../../ifood-integration/presentation/ifood-onboarding.schemas';
import { isIFoodPlatformAppConfigured } from '../../ifood-integration/domain/ifood-credentials';
import {
  adminOverrideAsaasSchema,
  adminOverrideMercadoPagoSchema,
  adminOverrideNinetyNineFoodSchema,
} from './platform-restaurant-integrations.schemas';
import type { RappiStoreBindingService } from '../../rappi-integration/domain/rappi-store-binding.service';
import { toRappiBindingView } from '../../rappi-integration/domain/rappi-store-binding.service';
import { saveRappiStoreSchema } from '../../rappi-integration/presentation/rappi-onboarding.schemas';
import { toRappiBindingHttpError } from '../../rappi-integration/presentation/rappi-binding-errors';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * Pedido explícito do usuário (18/11/2026) — "tela de suporte": o admin da plataforma edita, de
 * qualquer restaurante, as mesmas credenciais de integração que hoje só o dono do restaurante
 * edita (`IFoodOnboardingController`/`FiscalConfigController`/`UberDeliveryConfigController`/
 * `NinetyNineFoodOnboardingController`/`MercadoPagoOAuthController`/`AsaasOnboardingController`),
 * sem precisar logar como o restaurante. Reaproveita os MESMOS repositórios/métodos de domínio
 * que essas rotas — a única diferença real é de onde vem o `restaurantId` (`:id` da URL, não da
 * sessão do operador) e quem pode chamar (`platformAdminMiddleware`, não
 * `requireOperatorRole('dono')`).
 *
 * iFood/FocusNFe/Uber Direct já são digitados à mão pelo próprio operador normalmente — aqui é
 * o mesmo formulário, só que preenchido pelo suporte. 99Food/Mercado Pago/Asaas normalmente só
 * recebem credencial via fluxo OAuth/criação de subconta (nunca digitados) — aqui o suporte
 * grava manualmente o resultado de uma autorização feita fora do mobbs (ver
 * `platform-restaurant-integrations.schemas.ts`).
 *
 * Pedido explícito do usuário (18/11/2026, 2ª leva) — Instagram entrou também, mas só com DEL
 * (forçar desconexão): é 100% OAuth (consentimento do próprio dono da conta Instagram), nunca
 * teve nem terá um campo pra digitar à mão, então não tem PUT igual aos outros.
 *
 * Sem log de auditoria nesta primeira versão (quem mexeu, quando, em qual campo) — fica como
 * follow-up razoável; combinado nesta sessão não ser escopo desta tarefa.
 */
export class PlatformRestaurantIntegrationsController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly fiscalConfigRepository: IFiscalConfigRepository,
    private readonly uberDeliveryConfigRepository: IUberDeliveryConfigRepository,
    private readonly platformAdminMiddleware: AsyncHandler,
    // specs/0237 — opcionais só para os testes antigos; em produção sempre injetados (`main.ts`).
    private readonly paymentRepository?: Pick<IPaymentRepository, 'findOpenOrderNumbersWithPendingMercadoPagoPayment'>,
    private readonly ninetyNineFoodEntregaActivation?: Pick<NinetyNineFoodEntregaActivationService, 'activate' | 'deactivate'>,
    // specs/0308-integracao-rappi REQ-14 — mesma validação do dono (Store ID contra a integração).
    private readonly rappiStoreBinding?: Pick<RappiStoreBindingService, 'bind' | 'unbind'>,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const adminAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.platformAdminMiddleware];

    async function requireRestaurant(restaurantRepository: IRestaurantRepository, id: string) {
      const restaurant = await restaurantRepository.findById(id);
      if (!restaurant) throw new NotFoundError('Restaurante não encontrado');
      return restaurant;
    }

    application.get('/platform/restaurants/:id/integrations', ...adminAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await requireRestaurant(this.restaurantRepository, req.params.id);
      const [fiscalConfig, uberDeliveryConfig] = await Promise.all([
        this.fiscalConfigRepository.findByRestaurantId(restaurant.id),
        this.uberDeliveryConfigRepository.findByRestaurantId(restaurant.id),
      ]);

      // Mesma máscara de `toOperatorRestaurant` (nenhum segredo bruto volta, só confirmação de
      // vínculo) — ver `restaurant-serializers.ts`.
      res.json(200, {
        restaurantName: restaurant.name,
        restaurantSlug: restaurant.slug,
        ifood: {
          connected: Boolean(restaurant.ifoodConnectedAt),
          ifoodMerchantId: restaurant.ifoodMerchantId ?? null,
          ifoodClientId: restaurant.ifoodClientId ?? null,
          // specs/0236 — sem credenciais próprias, o restaurante usa o app centralizado da plataforma.
          usesPlatformApp: !restaurant.ifoodClientId,
          // specs/0237 — há Secret próprio gravado (o painel permite trocar só o Merchant ID sem redigitar o Secret).
          hasOwnClientSecret: Boolean(restaurant.ifoodClientSecret),
          ifoodConnectedAt: restaurant.ifoodConnectedAt ?? null,
        },
        fiscal: toPublicFiscalView(fiscalConfig),
        uberDirect: toPublicUberDirectView(uberDeliveryConfig),
        ninetyNineFood: {
          connected: Boolean(restaurant.ninetyNineFoodConnectedAt),
          ninetyNineFoodAppShopId: restaurant.ninetyNineFoodAppShopId ?? null,
          // specs/0237 — estado do 99 Entrega (o suporte pode ativar/desativar, como o dono).
          ninetyNineFoodEntregaActivatedAt: restaurant.ninetyNineFoodEntregaActivatedAt ?? null,
          // specs/0237 — validade do token (não é segredo), para o campo "Token expira em" já vir preenchido.
          ninetyNineFoodTokenExpiresAt: restaurant.ninetyNineFoodTokenExpiresAt ?? null,
          ninetyNineFoodConnectedAt: restaurant.ninetyNineFoodConnectedAt ?? null,
          ninetyNineFoodAuthorizationPendingAt: restaurant.ninetyNineFoodAuthorizationPendingAt ?? null,
        },
        mercadoPago: {
          connected: Boolean(restaurant.mercadoPagoAccessToken),
          mercadoPagoUserId: restaurant.mercadoPagoUserId ?? null,
          mercadoPagoTokenExpiresAt: restaurant.mercadoPagoTokenExpiresAt ?? null,
        },
        asaas: {
          connected: Boolean(restaurant.asaasAccountId),
          onlinePaymentsEnabled: restaurant.onlinePaymentsEnabled ?? false,
          asaasAccountId: restaurant.asaasAccountId ?? null,
          asaasWalletId: restaurant.asaasWalletId ?? null,
        },
        // Pedido explícito do usuário (18/11/2026, 2ª leva) — mesma lógica de "força a
        // desconexão pra restaurante poder reconectar" já usada pra iFood/99Food/Asaas: a
        // credencial em si (`instagramAccessToken`) é só via OAuth (nunca digitada, nem pelo
        // próprio dono) — sem outro campo seguro pra expor aqui além do status e do username
        // decorativo (`instagramAccessToken` nunca sai numa resposta de API, mesma regra de
        // `toOperatorRestaurant`).
        instagram: {
          connected: Boolean(restaurant.instagramAccountId),
          instagramUsername: restaurant.instagramUsername ?? null,
        },
        // specs/0237 — Keeta: vínculo só pelo link de autorização do dono; o suporte vê o status e pode desconectar.
        keeta: {
          connected: Boolean(restaurant.keetaConnectedAt),
          keetaShopId: restaurant.keetaShopId ?? null,
          keetaConnectedAt: restaurant.keetaConnectedAt ?? null,
        },
        // specs/0308-integracao-rappi REQ-14 — vínculo pelo Store ID (sem segredo por restaurante).
        rappi: toRappiBindingView(restaurant),
      });
    });

    application.put('/platform/restaurants/:id/integrations/ifood', ...adminAuthenticated, async (req: Request, res: Response) => {
      const restaurant = await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(saveIFoodCredentialsSchema, req.body);
      // specs/0236 REQ-3/REQ-5 — sem credenciais próprias, depende do app da plataforma.
      if (!input.ifoodClientId && !isIFoodPlatformAppConfigured()) throw new BadRequestError(IFOOD_PLATFORM_APP_MISSING_MESSAGE);
      // specs/0237 — Client ID sem Secret: mantém o Secret já gravado, desde que seja o MESMO Client ID.
      if (input.ifoodClientId && !input.ifoodClientSecret) {
        if (restaurant.ifoodClientId !== input.ifoodClientId || !restaurant.ifoodClientSecret) {
          throw new BadRequestError('Informe o Client Secret (só dá para mantê-lo ao salvar o mesmo Client ID já gravado).');
        }
        input.ifoodClientSecret = restaurant.ifoodClientSecret;
      }
      await this.restaurantRepository.saveIFoodCredentials(req.params.id, input);
      res.json(200, { ifoodMerchantId: input.ifoodMerchantId, connected: true });
    });

    application.del('/platform/restaurants/:id/integrations/ifood', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.restaurantRepository.disconnectIFood(req.params.id);
      res.send(204);
    });

    application.put('/platform/restaurants/:id/integrations/fiscal', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(saveFiscalConfigSchema, req.body);
      const config = await this.fiscalConfigRepository.upsert(req.params.id, input);
      res.json(200, toPublicFiscalView(config));
    });

    application.del('/platform/restaurants/:id/integrations/fiscal', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.fiscalConfigRepository.delete(req.params.id);
      res.send(204);
    });

    // specs/0237 — mesmos botões do dono ("Ativar produção" e "Emissão automática"), ações separadas do PUT acima.
    application.put('/platform/restaurants/:id/integrations/fiscal/production', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      if (!(await this.fiscalConfigRepository.findByRestaurantId(req.params.id))) throw new BadRequestError('Configure o Fiscal antes');
      const { productionEnabled } = parseBody(setFiscalProductionEnabledSchema, req.body);
      res.json(200, toPublicFiscalView(await this.fiscalConfigRepository.setProductionEnabled(req.params.id, productionEnabled)));
    });

    application.put('/platform/restaurants/:id/integrations/fiscal/auto-emit', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      if (!(await this.fiscalConfigRepository.findByRestaurantId(req.params.id))) throw new BadRequestError('Configure o Fiscal antes');
      const { autoEmitEnabled } = parseBody(setFiscalAutoEmitEnabledSchema, req.body);
      res.json(200, toPublicFiscalView(await this.fiscalConfigRepository.setAutoEmitEnabled(req.params.id, autoEmitEnabled)));
    });

    application.put('/platform/restaurants/:id/integrations/uber-direct', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(saveUberDeliveryConfigSchema, req.body);
      const config = await this.uberDeliveryConfigRepository.upsert(req.params.id, input);
      res.json(200, toPublicUberDirectView(config));
    });

    application.del('/platform/restaurants/:id/integrations/uber-direct', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.uberDeliveryConfigRepository.delete(req.params.id);
      res.send(204);
    });

    application.put('/platform/restaurants/:id/integrations/99food', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(adminOverrideNinetyNineFoodSchema, req.body);
      await this.restaurantRepository.saveNinetyNineFoodBinding(req.params.id, input);
      res.json(200, { ninetyNineFoodAppShopId: input.appShopId, connected: true });
    });

    application.del('/platform/restaurants/:id/integrations/99food', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.restaurantRepository.disconnectNinetyNineFood(req.params.id);
      res.send(204);
    });

    // specs/0237 — ativar/desativar o 99 Entrega pelo suporte, com o mesmo serviço do dono (renova o token antes).
    for (const action of ['activate', 'deactivate'] as const) {
      application.post(`/platform/restaurants/:id/integrations/99food/entrega/${action}`, ...adminAuthenticated, async (req: Request, res: Response) => {
        await requireRestaurant(this.restaurantRepository, req.params.id);
        if (!this.ninetyNineFoodEntregaActivation) throw new ServiceUnavailableError('99 Entrega indisponível nesta instância');
        try {
          res.json(200, await this.ninetyNineFoodEntregaActivation[action](req.params.id));
        } catch (error) {
          if (error instanceof NinetyNineFoodApiError) {
            throw new ServiceUnavailableError(`A 99 recusou ${action === 'activate' ? 'ativar' : 'desativar'} o 99 Entrega (código ${error.errno ?? 'desconhecido'}).`);
          }
          throw error;
        }
      });
    }

    // specs/0237 — "Desconectar" do Mercado Pago, com a mesma trava do dono (`DEL /restaurants/me/mercadopago`):
    // recusa se houver pedido aberto com pagamento do Mercado Pago pendente (senão ele não confirmaria nem cancelaria).
    application.del('/platform/restaurants/:id/integrations/mercadopago', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const pending = (await this.paymentRepository?.findOpenOrderNumbersWithPendingMercadoPagoPayment(req.params.id)) ?? [];
      if (pending.length > 0) {
        throw new ConflictError(
          `Há pedidos com pagamento pelo Mercado Pago ainda pendente (${pending.map((n) => `#${n}`).join(', ')}). Aguarde o pagamento ou cancele esses pedidos antes de desconectar.`,
        );
      }
      await this.restaurantRepository.disconnectMercadoPago(req.params.id);
      res.send(204);
    });

    application.put('/platform/restaurants/:id/integrations/mercadopago', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(adminOverrideMercadoPagoSchema, req.body);
      await this.restaurantRepository.saveMercadoPagoTokens(req.params.id, input);
      res.json(200, { mercadoPagoUserId: input.mercadoPagoUserId, connected: true });
    });

    application.put('/platform/restaurants/:id/integrations/asaas', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      const input = parseBody(adminOverrideAsaasSchema, req.body);
      await this.restaurantRepository.adminOverrideAsaasCredentials(req.params.id, input);
      res.json(200, { asaasAccountId: input.asaasAccountId, connected: true });
    });

    application.del('/platform/restaurants/:id/integrations/asaas', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.restaurantRepository.disconnectAsaasSubaccount(req.params.id);
      res.send(204);
    });

    // Sem PUT — Instagram só conecta via OAuth de verdade (consentimento do próprio dono da
    // conta Instagram), nunca por credencial digitada; o único override seguro é forçar a
    // desconexão pra ele reconectar do zero.
    application.del('/platform/restaurants/:id/integrations/instagram', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.restaurantRepository.clearInstagramConnection(req.params.id);
      res.send(204);
    });

    // specs/0237 — Keeta: só forçar a desconexão (o vínculo é pelo link de autorização do próprio dono).
    application.del('/platform/restaurants/:id/integrations/keeta', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      await this.restaurantRepository.disconnectKeeta(req.params.id);
      res.send(204);
    });

    // specs/0308-integracao-rappi REQ-14 — o suporte edita o Store ID (mesma validação do dono) e força a desconexão.
    application.put('/platform/restaurants/:id/integrations/rappi', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      if (!this.rappiStoreBinding) throw new ServiceUnavailableError('Integração Rappi indisponível.');
      const input = parseBody(saveRappiStoreSchema, req.body);
      try {
        const restaurant = await this.rappiStoreBinding.bind(req.params.id, input.storeId);
        res.json(200, toRappiBindingView(restaurant));
      } catch (error) {
        throw toRappiBindingHttpError(error);
      }
    });

    application.del('/platform/restaurants/:id/integrations/rappi', ...adminAuthenticated, async (req: Request, res: Response) => {
      await requireRestaurant(this.restaurantRepository, req.params.id);
      if (this.rappiStoreBinding) await this.rappiStoreBinding.unbind(req.params.id);
      else await this.restaurantRepository.disconnectRappi(req.params.id);
      res.send(204);
    });
  }
}
