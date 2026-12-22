import { isRestaurantBlocked } from '../../billing/domain/billing';
import { resolveNeighborhoodFeeCents } from '../domain/find-delivery-fee-zone';
import type { Request, Response, Server } from 'restify';
import { ConflictError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { environment } from '../../../shared/config/environment';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { changedOwnerOnlyFields } from '../domain/owner-only-restaurant-fields';
import { pendingOpeningMessage, pendingOpeningSteps } from '../domain/opening-confirmation';
import { diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';
import { RESTAURANT_AUDIT_FIELDS, diffBusinessHours, diffScheduledOrders } from './restaurant-audit-fields';
import { buildSchedulingSlots, filterSchedulingDaysForProducts, isSchedulingEnabled, ProductOnSaleRules } from '../domain/scheduled-orders';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { toOperatorRestaurant, toPublicRestaurant } from './restaurant-serializers';
import {
  restaurantProfileSchema,
  businessHoursSchema,
  setActiveSchema,
  updateSlugSchema,
} from './restaurants.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** specs/0029 T048 — origem pública das lojas no ambiente atual, sem barra no fim. */
function publicAppOrigin(): string {
  return environment.publicApp.baseUrl.replace(/\/+$/, '');
}

/**
 * `/restaurants/resolve/:slug` é público (specs/0009-resolucao-restaurante REQ-1) — usado antes
 * do cliente logar/resolver o restaurante, nos dois canais (web e nativo). As demais rotas
 * (`/restaurants/me/...`, specs/0010-configuracao-restaurante) passam por
 * `firebaseAuthMiddleware` + `restaurantOperatorMiddleware` (injetado por fora, ver `main.ts`)
 * antes do handler de negócio.
 *
 * Todo handler/middleware da chain é `async (req, res)`, sem `next` — Restify exige essa
 * assinatura pra handlers assíncronos (sem exceção pra middlewares no meio da chain): a Promise
 * retornada já faz o papel de `next()`/`next(error)` automaticamente (erro lançado ->
 * `next(error)`, resolve normal -> `next()`), confirmado rodando o BFF de verdade — arity 3 (com
 * `next`) e `async` juntos lançam `AssertionError` na inicialização do servidor
 * (`node_modules/restify/lib/chain.js`).
 */
export class RestaurantsController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // specs/0365 REQ-9 — `?productIds=` da lista de horários (opcionais só pelos testes antigos).
    private readonly productRepository?: IProductRepository,
    private readonly menuCategoryRepository?: IMenuCategoryRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // specs/0046-abrir-fechar-restaurante-manual REQ-3 (bug, specs/0054) — 404 só quando o slug
    // não corresponde a NENHUM restaurante; `isActive: false` (fechado manualmente ou "de
    // férias") ainda resolve normalmente com 200, pro cliente entrar no cardápio e ver o banner
    // de fechado (`Restaurant.isOpenNow`) — não uma tela de "restaurante não encontrado".
    application.get('/restaurants/resolve/:slug', async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findBySlug(req.params.slug);
      // specs/0042 REQ-7 — restaurante inadimplente: o app mostra a tela de bloqueio em vez do cardápio.
      if (restaurant && isRestaurantBlocked(restaurant)) {
        res.json(200, { blocked: true });
        return;
      }
      const resolved = this.render(restaurant);
      res.json(200, toPublicRestaurant(resolved));
    });

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-10 — pública (igual a `/resolve/:slug`):
    // o app precisa calcular a taxa antes/durante o checkout, sem sessão de operador nenhuma.
    // 404 só quando o restaurante não existe; bairro sem zona cadastrada (ou modo `fixed`) volta
    // 200 com `feeCents: null` — casos diferentes, o app trata cada um com uma mensagem própria.
    application.get('/restaurants/:id/delivery-fee', async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.params.id);
      this.render(restaurant);
      // specs/0275 REQ-2 — bairro fora da tabela usa a "taxa dos demais bairros", quando configurada.
      res.json(200, { feeCents: resolveNeighborhoodFeeCents(restaurant!, String(req.query.neighborhood ?? '')) ?? null });
    });

    // specs/0360 REQ-5 — pública (como `/delivery-fee`): horários que o cliente pode escolher, calculados no fuso da
    // loja (o app usaria a hora do aparelho). Agendamento desligado = lista vazia.
    application.get('/restaurants/:id/scheduling-slots', async (req: Request, res: Response) => {
      const restaurant = this.render(await this.restaurantRepository.findById(req.params.id));
      if (isRestaurantBlocked(restaurant) || !isSchedulingEnabled(restaurant)) {
        res.json(200, { days: [] });
        return;
      }
      const days = buildSchedulingSlots(restaurant);
      res.json(200, { days: filterSchedulingDaysForProducts(days, await this.findProductsOnSaleRules(restaurant.id, req.query?.productIds)) });
    });

    const authenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware];
    // specs/0162-topbar-busca-breadcrumb REQ-5 — revoga, só pra este botão, a exceção
    // "somente Dono" da specs/0161: dono, gerente e financeiro ("Caixa") podem abrir/fechar o
    // restaurante manualmente agora.
    const openCloseAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];
    const ownerOrManagerAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];

    application.get('/restaurants/me', ...authenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      res.json(200, toOperatorRestaurant(this.render(restaurant)));
    });

    application.put('/restaurants/me', ...authenticated, async (req: Request, res: Response) => {
      const patch = parseBody(restaurantProfileSchema, req.body);
      const fields = Object.keys(patch);
      const autoPrintFields = new Set([
        'autoPrintEnabled',
        'autoPrintIntervalSeconds',
        'autoPrintMaxAgeMinutes',
      ]);
      // specs/0131 REQ-9 + specs/0240 — campos só do dono (cashback/fidelidade, chave Pix, controle de estoque,
      // CNPJ, telefone): exige `dono` quando o VALOR muda (gerente com "Acesso total" passa pelo próprio
      // `requireOperatorRole`). Os demais campos do perfil seguem dono/gerente.
      const current = await this.restaurantRepository.findById(req.restaurantId!);
      if (changedOwnerOnlyFields(patch, current).length > 0) {
        await requireOperatorRole('dono')(req);
      } else if (fields.length > 0 && fields.every((field) => autoPrintFields.has(field))) {
        await requireOperatorRole('dono', 'gerente', 'financeiro')(req);
      } else {
        await requireOperatorRole('dono', 'gerente')(req);
      }
      // specs/0249 S12 — salvar o Perfil com endereço confirma o passo "Confirmar endereço" da loja
      // do autocadastro (sem efeito nas demais). Antes do `updateProfile`, pra resposta já vir com
      // o passo marcado.
      if (patch.address) {
        await this.restaurantRepository.confirmOpeningStep(req.restaurantId!, 'address');
      }
      const restaurant = await this.restaurantRepository.updateProfile(req.restaurantId!, patch);
      // specs/0241 — cada campo alterado (antes → depois); salvar sem mudar nada não gera registro (REQ-5).
      const { scheduledOrders: scheduledOrdersPatch, ...plainPatch } = patch;
      const changes = [
        ...diffFields(current as unknown as Record<string, unknown>, plainPatch as Record<string, unknown>, RESTAURANT_AUDIT_FIELDS),
        // specs/0360 REQ-3 — campo a campo, não o objeto inteiro.
        ...(scheduledOrdersPatch ? diffScheduledOrders(current?.scheduledOrders, scheduledOrdersPatch) : []),
      ];
      recordAudit(req, {
        area: 'configuracoes',
        action: 'restaurant.settings_updated',
        description: `Alterou as configurações do restaurante (${changes.map((change) => change.label).join(', ')})`,
        changes,
        onlyIfChanged: true,
      });
      res.json(200, toOperatorRestaurant(restaurant));
    });

    application.put(
      '/restaurants/me/business-hours',
      ...ownerOrManagerAuthenticated,
      async (req: Request, res: Response) => {
        const businessHours = parseBody(businessHoursSchema, req.body);
        const before = await this.restaurantRepository.findById(req.restaurantId!);
        // specs/0249 S12 — salvar Horários confirma o passo "Confirmar horário" (só autocadastro).
        await this.restaurantRepository.confirmOpeningStep(req.restaurantId!, 'businessHours');
        const restaurant = await this.restaurantRepository.updateBusinessHours(req.restaurantId!, businessHours);
        recordAudit(req, {
          area: 'configuracoes',
          action: 'restaurant.business_hours_updated',
          description: 'Alterou o horário de funcionamento',
          changes: diffBusinessHours(before?.businessHours, businessHours),
          onlyIfChanged: true,
        });
        res.json(200, toOperatorRestaurant(restaurant));
      },
    );

    application.patch('/restaurants/me/active', ...openCloseAuthenticated, async (req: Request, res: Response) => {
      const { isActive } = parseBody(setActiveSchema, req.body);
      // specs/0249 S12 — loja do autocadastro só abre depois de confirmar endereço e horário
      // (fechar é sempre permitido; lojas sem `openingConfirmation` não têm trava).
      if (isActive) {
        const current = this.render(await this.restaurantRepository.findById(req.restaurantId!));
        const pending = pendingOpeningSteps(current);
        if (pending.length > 0) throw new ConflictError(pendingOpeningMessage(pending));
      }
      const restaurant = await this.restaurantRepository.setActive(req.restaurantId!, isActive);
      recordAudit(req, {
        area: 'configuracoes',
        action: isActive ? 'restaurant.opened' : 'restaurant.closed',
        description: isActive ? 'Abriu a loja' : 'Fechou a loja',
      });
      res.json(200, toOperatorRestaurant(restaurant));
    });

    application.get('/restaurants/me/onboarding', ...authenticated, async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      const found = this.render(restaurant);
      res.json(200, {
        slug: found.slug,
        // specs/0037-roteamento-por-caminho — canal web resolve por caminho, não mais subdomínio.
        // specs/0029 T048 — origem do ambiente (`PUBLIC_APP_BASE_URL`); antes era o domínio de produção
        // fixo, e a homologação mostrava o endereço de produção no onboarding.
        webUrl: `${publicAppOrigin()}/${found.slug}`,
        nativeLink: `${publicAppOrigin()}/r/${found.slug}`,
      });
    });

    // specs/0240 REQ-2 — trocar o código invalida todos os links e QR Codes já impressos: só o dono.
    application.put('/restaurants/me/slug', ...authenticated, async (req: Request, res: Response) => {
      await requireOperatorRole('dono')(req);
      const { slug } = parseBody(updateSlugSchema, req.body);
      const before = await this.restaurantRepository.findById(req.restaurantId!);
      const restaurant = await this.restaurantRepository.updateSlug(req.restaurantId!, slug);
      recordAudit(req, {
        area: 'configuracoes',
        action: 'restaurant.slug_changed',
        description: `Trocou o código do restaurante para "${slug}"`,
        changes: diffFields({ slug: before?.slug }, { slug }, { slug: 'Código do restaurante' }),
        onlyIfChanged: true,
      });
      res.json(200, toOperatorRestaurant(restaurant));
    });
  }

  /** specs/0365 REQ-9 — `productIds` ("a,b,c") com as regras de venda; ids de outro restaurante são ignorados. */
  private async findProductsOnSaleRules(restaurantId: string, rawProductIds: unknown): Promise<ProductOnSaleRules[]> {
    if (!this.productRepository || typeof rawProductIds !== 'string') return [];
    const ids = [...new Set(rawProductIds.split(',').map((id) => id.trim()).filter(Boolean))].slice(0, 100);
    if (ids.length === 0) return [];
    const products = (await this.productRepository.findManyByIds(ids)).filter((product) => product.restaurantId === restaurantId);
    const categoryIds = [...new Set(products.map((product) => product.menuCategoryId).filter(Boolean))];
    const categories = this.menuCategoryRepository ? await Promise.all(categoryIds.map((id) => this.menuCategoryRepository!.findById(id))) : [];
    const activeDaysByCategoryId = new Map(categories.filter((category) => category !== null).map((category) => [category.id, category.activeDays]));
    return products.map((product) => ({
      activeDays: product.activeDays,
      scheduleStartTime: product.scheduleStartTime,
      scheduleEndTime: product.scheduleEndTime,
      categoryActiveDays: activeDaysByCategoryId.get(product.menuCategoryId),
    }));
  }
}
