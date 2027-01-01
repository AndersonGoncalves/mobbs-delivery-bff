import { hasPricedAdditionals } from '../domain/has-priced-additionals';
import { normalizeSoldByWeightProduct } from '../domain/sold-by-weight-product';
import { parsePricingAt } from '../../../shared/utils/parse-pricing-at';
import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, NotFoundError } from 'restify-errors';

import { isRestaurantBlocked } from '../../billing/domain/billing';
import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { diffFields, recordAudit } from '../../audit-log/domain/audit-recorder';
import { IAuditChange } from '../../audit-log/domain/entities/audit-event.entity';
import { MENU_CATEGORY_AUDIT_FIELDS, PRODUCT_AUDIT_FIELDS, stripIds } from './catalog-audit-fields';
import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IMenuCategory } from '../domain/entities/menu-category.entity';
import { IProduct, IProductAdditionalGroupInput } from '../domain/entities/product.entity';
import { IMenuCategoryRepository } from '../domain/repositories/menu-category.repository.interface';
import { IProductImageStorage } from '../domain/product-image-storage';
import { IProductRepository } from '../domain/repositories/product.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { resolveOriginalImageUrl } from '../../restaurants/domain/default-product-original-image';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { stockAdjustmentSchema } from '../../raw-materials/presentation/raw-material.schemas';
import { paginationQuerySchema, resolvePagination } from '../../../shared/http/pagination';
import { describeImport, importCatalog } from '../domain/import-catalog';
import {
  importCatalogSchema,
  listProductsQuerySchema,
  menuCategoryNameSchema,
  menuCategoryUpdateSchema,
  reorderBestSellersSchema,
  reorderCartSuggestionsSchema,
  reorderFeaturedProductsSchema,
  reorderMenuCategoriesSchema,
  saveProductSchema,
  setMenuCategoryActiveSchema,
  setProductAvailableSchema,
  updateProductSchema,
} from './catalog.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

// specs/0155-app-totem-autoatendimento — `export` nestas (eram só locais ao módulo) pra
// `TotemController` reaproveitar exatamente a mesma filtragem de estoque das rotas públicas de
// cardápio (`filterPublicCategories` abaixo), em vez de reimplementar a lógica em paralelo.
export function hasStock(item: { tracksStock?: boolean; stockQuantity?: number }, enabled: boolean): boolean {
  return !enabled || !item.tracksStock || (item.stockQuantity ?? 0) > 0;
}

// Opção sem saldo sai do detalhe e o grupo se ajusta ao que sobrou (grupo vazio some; mínimo/máximo
// nunca passam da quantidade de opções) — o produto em si continua disponível.
export function filterStockGroups(groups: IProduct['additionalGroups']): IProduct['additionalGroups'] {
  return groups.flatMap((group) => {
    // "Sem X" não consome o ingrediente: remoção continua disponível mesmo com o saldo zerado.
    if (group.type === 'remover') return [group];
    const options = group.options
      .filter((option) => option.stockAvailable !== false)
      .map((option) => ({ ...option, nestedAdditionalGroups: filterStockGroups(option.nestedAdditionalGroups ?? []) }));
    if (options.length === 0) return [];
    return [{
      ...group,
      options,
      minSelections: Math.min(group.minSelections, options.length),
      maxSelections: Math.min(group.maxSelections, options.length),
    }];
  });
}

export function filterProductStock<T extends { tracksStock?: boolean; stockQuantity?: number }>(products: T[], enabled: boolean): T[] {
  return products.filter((product) => hasStock(product, enabled));
}

export function stripInventoryFields<T extends { tracksStock?: boolean; stockQuantity?: number; minimumStockAlert?: number }>(item: T) {
  const publicItem = { ...item };
  delete publicItem.tracksStock;
  delete publicItem.stockQuantity;
  delete publicItem.minimumStockAlert;
  return publicItem;
}

export function stripOptionStockAvailability(groups: IProduct['additionalGroups']): IProduct['additionalGroups'] {
  return groups.map((group) => ({
    ...group,
    options: (group.options ?? []).map((option) => {
      const publicOption = { ...option };
      delete publicOption.stockAvailable;
      return { ...publicOption, nestedAdditionalGroups: stripOptionStockAvailability(option.nestedAdditionalGroups ?? []) };
    }),
  }));
}

export function toPublicProduct(product: IProduct) {
  const { additionalGroups, ...publicFields } = product;
  return {
    ...stripInventoryFields(publicFields),
    additionalGroups: stripOptionStockAvailability(additionalGroups),
  };
}

/**
 * REQ-1/REQ-3 (`specs/0003-catalogo-navegacao`) — leitura do cardápio do restaurante já resolvido
 * pelo cliente (`specs/0009`). Autenticado (`firebaseAuthMiddleware`, plan.md — "autenticadas via
 * 0002"), mas **sem** `restaurantOperatorMiddleware`: qualquer `Customer` logado pode ver o
 * cardápio de qualquer restaurante (não é uma rota de retaguarda) — `restaurantId` vem do próprio
 * path (`:id`), o restaurante já resolvido no app/web, nunca da identidade do operador.
 *
 * `specs/0007-cadastro-produtos` adiciona as rotas de escrita (`/restaurants/me/...`) — essas
 * sim são de retaguarda, com `restaurantOperatorMiddleware` (mesmo padrão de `0010`):
 * `restaurantId` vem sempre do token do operador, nunca de parâmetro de rota.
 *
 * Handlers `async (req, res)`, sem `next` — mesma regra de arity do Restify já documentada em
 * `RestaurantsController` (specs/0009 T008).
 */
export class CatalogController extends BaseRouter {
  constructor(
    private readonly menuCategoryRepository: IMenuCategoryRepository,
    private readonly productRepository: IProductRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    // specs/0026-selecao-clonar-excluir-busca-web REQ-5 — checa se o produto já apareceu em
    // algum pedido (qualquer status) antes de permitir a exclusão real.
    private readonly orderRepository: IOrderRepository,
    // specs/0041-item-adicional-vinculado-produto REQ-4 — checa, junto do próprio
    // `productRepository`, se o produto está vinculado (`linkedProductId`) em algum template
    // reutilizável antes de permitir a exclusão real.
    private readonly additionalGroupTemplateRepository: IAdditionalGroupTemplateRepository,
    // specs/0099-preserva-imagem-compartilhada-s3-exclusao-produto — apaga do bucket só a foto
    // enviada pelo próprio restaurante, depois do registro removido.
    private readonly productImageStorage: IProductImageStorage,
    private readonly stockMovementRepository: IStockMovementRepository,
    private readonly restaurantRepository: IRestaurantRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.get(
      '/restaurants/:id/menu-categories',
      firebaseAuthMiddleware,
      async (req: Request, res: Response) => {
        // specs/0365 REQ-10 — `?at=`: preço de promoção do dia escolhido para o pedido agendado.
        const categories = await this.menuCategoryRepository.listByRestaurant(req.params.id, { pricingAt: parsePricingAt(req.query?.at) });
        res.json(200, await this.filterPublicCategories(req.params.id, categories));
      },
    );

    application.get('/products/:id', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const product = this.render(await this.productRepository.findById(req.params.id, { pricingAt: parsePricingAt(req.query?.at) }));
      if (!(await this.isStockControlEnabled(product.restaurantId))) {
        res.json(200, toPublicProduct(product));
        return;
      }
      if (!hasStock(product, true)) throw new NotFoundError('Produto indisponível');
      const filtered = filterStockGroups(product.additionalGroups);
      res.json(200, toPublicProduct({ ...product, additionalGroups: filtered }));
    });

    // specs/0028-destaques-vendidos-banners REQ-2 — pública (mesmo padrão de
    // `/restaurants/:id/menu-categories`): qualquer `Customer` logado pode ver "Mais pedidos".
    //
    // specs/0117-vitrine-manual-e-ajustes-formularios REQ-3/REQ-5 — mesma URL/formato de
    // resposta de antes desta spec, só troca a origem dos dados: de um cálculo por volume de
    // pedidos (`orderRepository.getBestSellingProductIds`) para o flag manual `isBestSeller`
    // (mesmo mecanismo de Destaques) — transparente pra quem consome este endpoint.
    application.get(
      '/restaurants/:id/best-sellers',
      firebaseAuthMiddleware,
      async (req: Request, res: Response) => {
        const products = await this.productRepository.getBestSellers(req.params.id);
        // specs/0287 REQ-5 — listas só do app de delivery: fora quem não aparece no cardápio de delivery.
        const filtered = await this.filterPublicProducts(req.params.id, products.filter((product) => product.showInDeliveryMenu !== false));
        res.json(200, filtered.map((product) => ({ ...toPublicProduct(product), hasAdditionalGroups: product.additionalGroups.length > 0, hasPricedAdditionals: hasPricedAdditionals(product.additionalGroups) })));
      },
    );

    // specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-4 — mesmo padrão de
    // `/restaurants/:id/best-sellers`/`/restaurants/:id/featured-products`, pro flag manual
    // `isSuggestedInCart` ("Peça também" do carrinho do app, antes uma união de Destaques+Mais
    // vendidos calculados, agora sua própria lista curada).
    application.get(
      '/restaurants/:id/cart-suggestions',
      firebaseAuthMiddleware,
      async (req: Request, res: Response) => {
        const products = await this.productRepository.getCartSuggestions(req.params.id);
        // specs/0287 REQ-5 — listas só do app de delivery: fora quem não aparece no cardápio de delivery.
        const filtered = await this.filterPublicProducts(req.params.id, products.filter((product) => product.showInDeliveryMenu !== false));
        res.json(200, filtered.map((product) => ({ ...toPublicProduct(product), hasAdditionalGroups: product.additionalGroups.length > 0, hasPricedAdditionals: hasPricedAdditionals(product.additionalGroups) })));
      },
    );

    // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login — pública (mesmo padrão de
    // `/restaurants/:id/best-sellers`): endpoint leve dedicado a "Destaques", reaproveitado
    // tanto pelo cardápio quanto pela seção "Peça também" do Carrinho.
    application.get(
      '/restaurants/:id/featured-products',
      firebaseAuthMiddleware,
      async (req: Request, res: Response) => {
        const products = await this.productRepository.getFeatured(req.params.id);
        // specs/0287 REQ-5 — listas só do app de delivery: fora quem não aparece no cardápio de delivery.
        const filtered = await this.filterPublicProducts(req.params.id, products.filter((product) => product.showInDeliveryMenu !== false));
        res.json(200, filtered.map((product) => ({ ...toPublicProduct(product), hasAdditionalGroups: product.additionalGroups.length > 0, hasPricedAdditionals: hasPricedAdditionals(product.additionalGroups) })));
      },
    );

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-1 — customer-scoped (não é retaguarda):
    // decide o badge "Peça novamente" no `HighlightsSection` do app, comparado contra os
    // produtos exibidos em Destaques/Mais Vendidos.
    application.get(
      '/restaurants/:id/purchased-product-ids',
      firebaseAuthMiddleware,
      async (req: Request, res: Response) => {
        const productIds = await this.orderRepository.getPurchasedProductIds(req.user!.uid, req.params.id);
        res.json(200, productIds);
      },
    );

    // Pedido explícito do usuário — "QR Code de mesa": cardápio público pra exibição em página
    // web simples (sem app/login), aberto ao escanear o QR colado na mesa. Diferente das rotas
    // públicas acima (`/restaurants/:id/menu-categories` etc.), que exigem `Customer` logado
    // (`firebaseAuthMiddleware`) — aqui o cliente na mesa não tem sessão nenhuma, por isso
    // resolve direto pelo `slug` (mesmo padrão de `GET /restaurants/resolve/:slug`,
    // `RestaurantsController`) em vez de receber `restaurantId` já resolvido. Reaproveita
    // `filterPublicCategories` (mesma filtragem de estoque das rotas públicas de cima), e só
    // expõe os campos necessários pra exibir o cardápio (nome/descrição/preço/foto) — nunca
    // custo, estoque interno ou qualquer outro campo de retaguarda.
    application.get('/restaurants/resolve/:slug/table-menu', async (req: Request, res: Response) => {
      const restaurant = await this.restaurantRepository.findBySlug(req.params.slug);
      if (!restaurant) throw new NotFoundError('Restaurante não encontrado');
      // specs/0175-cobranca-assinatura-asaas REQ-25 — "cardápio de mesa" por QR Code (sem
      // login/sessão), mesmo sentinela já usado por `GET /restaurants/resolve/:slug`: nunca
      // expõe o cardápio pra visitante de restaurante bloqueado (REQ-30).
      if (isRestaurantBlocked(restaurant)) {
        res.json(200, { blocked: true });
        return;
      }

      const categories = await this.menuCategoryRepository.listByRestaurant(restaurant.id);
      const filtered = await this.filterPublicCategories(restaurant.id, categories);
      const tableMenuCategories = filtered
        .filter((category) => category.isActive)
        .map((category) => ({
          id: category.id,
          name: category.name,
          products: category.products
            // specs/0287 REQ-2 — produto marcado para não aparecer no cardápio de mesa fica de fora.
            .filter((product) => product.isAvailable && product.showInTableMenu !== false)
            .map(({ id, name, description, price, imageUrl }) => ({ id, name, description, price, imageUrl })),
        }))
        // specs/0256 REQ-2 — categoria sem nenhum produto disponível não aparece no cardápio da mesa.
        .filter((category) => category.products.length > 0);

      res.json(200, {
        restaurant: {
          name: restaurant.name,
          slug: restaurant.slug,
          defaultProductImageUrl: restaurant.defaultProductImageUrl,
        },
        categories: tableMenuCategories,
      });
    });

    // specs/0021-papeis-operador REQ-3/T005 — cardápio é `dono`/`gerente` (sem `financeiro`).
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
    ];
    const showcaseAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];
    // specs/0165-comanda-eletronica REQ-20 — só estas duas leituras (GET) ganham `garcom`, pra
    // ele montar o item no `mobbs-delivery-comanda`; criar/editar cardápio continua restrito a
    // `dono`/`gerente` (`authenticated` acima, inalterado nos POST/PUT abaixo). Array dedicado
    // (em vez de adicionar `garcom` direto em `authenticated`/`showcaseAuthenticated`) porque
    // essas duas constantes também protegem rotas de escrita (criar categoria/produto, reordenar
    // destaques/mais vendidos) que devem continuar sem `garcom`.
    const catalogReadWithWaiterAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro', 'garcom'),
    ];

    // REQ-1 (retaguarda): mesmo cardápio de cima, mas escopado pelo token do operador.
    application.get('/restaurants/me/menu-categories', ...catalogReadWithWaiterAuthenticated, async (req: Request, res: Response) => {
      const categories = await this.menuCategoryRepository.listByRestaurant(req.restaurantId!);
      res.json(200, categories);
    });

    application.post('/restaurants/me/menu-categories', ...authenticated, async (req: Request, res: Response) => {
      const { name } = parseBody(menuCategoryNameSchema, req.body);
      const category = await this.menuCategoryRepository.create(req.restaurantId!, name);
      recordAudit(req, {
        area: 'cardapio', action: 'menu_category.created', description: `Criou a categoria "${category.name}"`,
        target: { type: 'menu_category', id: category.id, label: category.name },
      });
      res.json(201, category);
    });

    application.put(
      '/restaurants/me/menu-categories/:id',
      ...authenticated,
      async (req: Request, res: Response) => {
        const input = parseBody(menuCategoryUpdateSchema, req.body);
        const before = await this.findOwnedMenuCategory(req.params.id, req.restaurantId!);
        const category = await this.menuCategoryRepository.update(req.params.id, input);
        recordAudit(req, {
          area: 'cardapio', action: 'menu_category.updated', description: `Editou a categoria "${category.name}"`,
          target: { type: 'menu_category', id: category.id, label: category.name },
          changes: diffFields(before as unknown as Record<string, unknown>, input, MENU_CATEGORY_AUDIT_FIELDS),
          onlyIfChanged: true,
        });
        res.json(200, category);
      },
    );

    // specs/0061-categoria-ativa-inativa — mesmo padrão de `PATCH .../products/:id/available`.
    application.patch(
      '/restaurants/me/menu-categories/:id/active',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { isActive } = parseBody(setMenuCategoryActiveSchema, req.body);
        const before = await this.findOwnedMenuCategory(req.params.id, req.restaurantId!);
        const category = await this.menuCategoryRepository.setActive(req.params.id, isActive);
        if (before.isActive !== isActive) {
          recordAudit(req, {
            area: 'cardapio', action: isActive ? 'menu_category.activated' : 'menu_category.deactivated',
            description: `${isActive ? 'Ativou' : 'Desativou'} a categoria "${before.name}"`,
            target: { type: 'menu_category', id: before.id, label: before.name },
          });
        }
        res.json(200, category);
      },
    );

    application.put(
      '/restaurants/me/menu-categories/reorder',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { orderedIds } = parseBody(reorderMenuCategoriesSchema, req.body);
        const categories = await this.menuCategoryRepository.reorder(req.restaurantId!, orderedIds);
        res.json(200, categories);
      },
    );

    // specs/0371 — importação do cardápio por planilha (dono/gerente). `dryRun: true` só devolve a prévia; sem `dryRun` e
    // sem erros, grava. Com erro, nada é gravado (REQ-5) e a resposta traz a lista de erros por aba e linha.
    application.post('/restaurants/me/catalog-import', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(importCatalogSchema, req.body);
      const summary = await importCatalog(req.restaurantId!, payload, {
        menuCategoryRepository: this.menuCategoryRepository,
        productRepository: this.productRepository,
        additionalGroupTemplateRepository: this.additionalGroupTemplateRepository,
      });
      if (summary.applied) {
        recordAudit(req, { area: 'cardapio', action: 'catalog.imported', description: describeImport(summary) });
      }
      res.json(200, summary);
    });

    // REQ-2 (retaguarda): produtos completos (com `additionalGroups`) do restaurante do operador.
    // specs/0026-selecao-clonar-excluir-busca-web REQ-7 — `name`/`isAvailable` filtram no servidor.
    // Achado da auditoria pré-produção (31/10/2026) — "listas carregam tudo de uma vez;
    // paginação só no front": `page`/`pageSize` OPCIONAIS (ver `resolvePagination`) — omitidos,
    // devolve a lista inteira exatamente como antes (as outras ~20 telas da retaguarda que
    // consomem este mesmo endpoint sem paginar nunca quebram); só a tela de lista de produtos
    // manda os dois, e aí o total real vai no header `X-Total-Count` (nunca no corpo, que
    // continua sendo só o array — contrato igual nos dois casos).
    application.get('/restaurants/me/products', ...catalogReadWithWaiterAuthenticated, async (req: Request, res: Response) => {
      const query = parseBody(listProductsQuerySchema, req.query ?? {});
      const filters = { name: query.name, isAvailable: query.isAvailable === undefined ? undefined : query.isAvailable === 'true', menu: query.menu };
      const pagination = resolvePagination(query);
      if (!pagination) {
        res.json(200, await this.withOriginalImages(req.restaurantId!, await this.productRepository.listByRestaurant(req.restaurantId!, filters)));
        return;
      }
      const { items, total } = await this.productRepository.listByRestaurantPage(req.restaurantId!, filters, pagination);
      res.header('X-Total-Count', String(total));
      res.json(200, await this.withOriginalImages(req.restaurantId!, items));
    });

    application.post('/restaurants/me/products', ...authenticated, async (req: Request, res: Response) => {
      const payload = normalizeSoldByWeightProduct(parseBody(saveProductSchema, req.body));
      await this.rejectForeignAdditionalReferences(req.restaurantId!, payload.additionalGroups);
      const product = await this.productRepository.create(req.restaurantId!, payload);
      recordAudit(req, {
        area: 'cardapio', action: 'product.created', description: `Criou o produto "${product.name}"`,
        target: { type: 'product', id: product.id, label: product.name },
      });
      res.json(201, product);
    });

    application.put('/restaurants/me/products/:id', ...authenticated, async (req: Request, res: Response) => {
      const payload = normalizeSoldByWeightProduct(parseBody(updateProductSchema, req.body));
      const existing = await this.findOwnedProduct(req.params.id, req.restaurantId!);
      await this.rejectForeignAdditionalReferences(req.restaurantId!, payload.additionalGroups);
      const product = await this.productRepository.update(req.params.id, payload);
      recordAudit(req, {
        area: 'cardapio', action: 'product.updated', description: `Editou o produto "${product.name}"`,
        target: { type: 'product', id: product.id, label: product.name },
        changes: await this.productAuditChanges(existing, payload, Object.keys((req.body ?? {}) as object)),
        onlyIfChanged: true,
      });
      // specs/0109-galeria-fotos-produto REQ-13 — foto removida da galeria só é apagada do S3 se
      // nenhum outro produto do restaurante ainda a referencia (checado antes de cada exclusão).
      if (payload.images !== undefined) {
        const removedUrls = (existing.images ?? (existing.imageUrl ? [existing.imageUrl] : [])).filter((url) => !payload.images!.includes(url));
        await Promise.all(removedUrls.map((url) => this.deleteProductImageIfUnused(url, req.restaurantId!, product.id)));
      }
      res.json(200, (await this.withOriginalImages(req.restaurantId!, [product]))[0]);
    });

    // specs/0028-destaques-vendidos-banners REQ-3 — mesmo padrão de
    // `/restaurants/me/menu-categories/reorder`.
    application.put(
      '/restaurants/me/products/featured/reorder',
      ...showcaseAuthenticated,
      async (req: Request, res: Response) => {
        const { orderedIds } = parseBody(reorderFeaturedProductsSchema, req.body);
        const products = await this.productRepository.reorderFeatured(req.restaurantId!, orderedIds);
        res.json(200, products);
      },
    );

    // specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-9 — mesmo padrão de
    // `.../products/featured/reorder`.
    application.put(
      '/restaurants/me/products/best-sellers/reorder',
      ...showcaseAuthenticated,
      async (req: Request, res: Response) => {
        const { orderedIds } = parseBody(reorderBestSellersSchema, req.body);
        const products = await this.productRepository.reorderBestSellers(req.restaurantId!, orderedIds);
        res.json(200, products);
      },
    );

    // specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-9 — mesmo padrão de
    // `.../products/featured/reorder`.
    application.put(
      '/restaurants/me/products/cart-suggestions/reorder',
      ...showcaseAuthenticated,
      async (req: Request, res: Response) => {
        const { orderedIds } = parseBody(reorderCartSuggestionsSchema, req.body);
        const products = await this.productRepository.reorderCartSuggestions(req.restaurantId!, orderedIds);
        res.json(200, products);
      },
    );

    application.patch(
      '/restaurants/me/products/:id/available',
      ...authenticated,
      async (req: Request, res: Response) => {
        const { isAvailable } = parseBody(setProductAvailableSchema, req.body);
        const before = await this.findOwnedProduct(req.params.id, req.restaurantId!);
        const product = await this.productRepository.setAvailable(req.params.id, isAvailable);
        if (before.isAvailable !== isAvailable) {
          recordAudit(req, {
            area: 'cardapio', action: isAvailable ? 'product.enabled' : 'product.disabled',
            description: `${isAvailable ? 'Ligou' : 'Desligou'} o produto "${before.name}"`,
            target: { type: 'product', id: before.id, label: before.name },
          });
        }
        res.json(200, product);
      },
    );

    application.post('/restaurants/me/products/:id/stock-adjustment', ...authenticated, async (req: Request, res: Response) => {
      const { type, quantity, reason } = parseBody(stockAdjustmentSchema, req.body);
      const product = await this.findOwnedProduct(req.params.id, req.restaurantId!);
      if (!product.tracksStock) throw new ConflictError('Ative o controle de estoque do produto antes de ajustar o saldo');

      if (type === 'entrada') {
        if (!(await this.productRepository.incrementStock(product.id, quantity))) throw new NotFoundError('Produto não encontrado');
      } else if (!(await this.productRepository.decrementStockIfAvailable(product.id, quantity))) {
        throw new BadRequestError(`Estoque insuficiente. Saldo atual: ${product.stockQuantity ?? 0}`);
      }

      const movement = await this.stockMovementRepository.create({
        restaurantId: req.restaurantId!,
        productId: product.id,
        type,
        quantity,
        reason,
        createdBy: req.user?.uid,
      });
      const updatedProduct = await this.findOwnedProduct(product.id, req.restaurantId!);
      recordAudit(req, {
        area: 'cardapio', action: 'product.stock_adjusted',
        description: `Ajustou o estoque de "${product.name}" (${type} de ${quantity}): ${product.stockQuantity ?? 0} → ${updatedProduct.stockQuantity ?? 0}`,
        target: { type: 'product', id: product.id, label: product.name },
        reason,
      });
      res.json(201, { product: updatedProduct, movement });
    });

    // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
    // clientes e estoque": `page`/`pageSize` OPCIONAIS, mesmo padrão de `/restaurants/me/products`.
    application.get('/restaurants/me/products/:id/movements', ...authenticated, async (req: Request, res: Response) => {
      const product = await this.findOwnedProduct(req.params.id, req.restaurantId!);
      if (!product.tracksStock) throw new ConflictError('Produto não controla estoque');
      const query = parseBody(paginationQuerySchema, req.query ?? {});
      const pagination = resolvePagination(query);
      if (!pagination) {
        res.json(200, await this.stockMovementRepository.listByProduct(product.id));
        return;
      }
      const { items, total } = await this.stockMovementRepository.listByProductPage(product.id, pagination);
      res.header('X-Total-Count', String(total));
      res.json(200, items);
    });

    // specs/0026-selecao-clonar-excluir-busca-web REQ-4/REQ-5/REQ-6 — exclusão REAL (diferente
    // de `available`), só pra "dono", bloqueada sem confirmação possível se já foi usado alguma
    // vez em algum pedido (qualquer status).
    const ownerOnly: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];
    application.del('/restaurants/me/products/:id', ...ownerOnly, async (req: Request, res: Response) => {
      const product = await this.findOwnedProduct(req.params.id, req.restaurantId!);
      const usageCount = await this.orderRepository.countByProduct(req.restaurantId!, product.id);
      if (usageCount > 0) {
        throw new ConflictError('Produto já foi usado em algum pedido e não pode ser excluído');
      }
      // specs/0041-item-adicional-vinculado-produto REQ-4 — varre os dois lugares onde um
      // `linkedProductId` pode existir: grupos inline de outros produtos e templates
      // reutilizáveis (`specs/0025`), listando os nomes na mensagem de bloqueio.
      const [linkingProducts, linkingTemplates] = await Promise.all([
        this.productRepository.findAnyByLinkedProductId(req.restaurantId!, product.id),
        this.additionalGroupTemplateRepository.findAnyByLinkedProductId(req.restaurantId!, product.id),
      ]);
      if (linkingProducts.length > 0 || linkingTemplates.length > 0) {
        const names = [...linkingProducts, ...linkingTemplates].map((item) => item.name).join(', ');
        throw new ConflictError(`Produto usado como adicional em: ${names} — não pode ser excluído`);
      }
      await this.productRepository.remove(product.id);
      // specs/0109-galeria-fotos-produto REQ-13 — apaga toda a galeria (não só `imageUrl`),
      // cada foto checada individualmente contra uso por outro produto antes de apagar do S3.
      const allImages = product.images ?? (product.imageUrl ? [product.imageUrl] : []);
      await Promise.all(allImages.map((url) => this.deleteProductImageIfUnused(url, req.restaurantId!, product.id)));
      recordAudit(req, {
        area: 'cardapio', action: 'product.deleted', description: `Excluiu o produto "${product.name}"`,
        target: { type: 'product', id: product.id, label: product.name },
      });
      res.send(204);
    });

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-5 — mesmo padrão de exclusão de
    // produto acima: só "dono", bloqueada se a categoria ainda tiver produtos.
    application.del('/restaurants/me/menu-categories/:id', ...ownerOnly, async (req: Request, res: Response) => {
      const category = await this.findOwnedMenuCategory(req.params.id, req.restaurantId!);
      const productCount = await this.productRepository.countByMenuCategory(req.restaurantId!, category.id);
      if (productCount > 0) {
        throw new ConflictError('Categoria tem produtos cadastrados e não pode ser excluída');
      }
      await this.menuCategoryRepository.remove(category.id);
      recordAudit(req, {
        area: 'cardapio', action: 'menu_category.deleted', description: `Excluiu a categoria "${category.name}"`,
        target: { type: 'menu_category', id: category.id, label: category.name },
      });
      res.send(204);
    });
  }

  /**
   * specs/0241 — campos alterados do produto (antes → depois). Grupos de adicionais ficam fora (estrutura grande, só
   * vira "alterado"); a categoria aparece pelo nome, não pelo id.
   */
  private async productAuditChanges(before: IProduct, parsed: Record<string, unknown>, sentKeys: string[]): Promise<IAuditChange[]> {
    // Só o que veio no corpo: o schema completa defaults (`tracksStock`, `unit`) que não são alteração do operador.
    const payload = Object.fromEntries(Object.entries(parsed).filter(([key]) => sentKeys.includes(key)));
    const { additionalGroups, images, ...simple } = payload;
    const changes = diffFields(before as unknown as Record<string, unknown>, simple, PRODUCT_AUDIT_FIELDS);
    const categoryChange = changes.find((change) => change.field === 'menuCategoryId');
    if (categoryChange) {
      const [from, to] = await Promise.all([
        this.menuCategoryRepository.findById(before.menuCategoryId),
        this.menuCategoryRepository.findById(String(simple.menuCategoryId)),
      ]);
      categoryChange.from = from?.name ?? categoryChange.from;
      categoryChange.to = to?.name ?? categoryChange.to;
    }
    if (images !== undefined) {
      const beforeImages = before.images ?? (before.imageUrl ? [before.imageUrl] : []);
      const afterImages = images as string[];
      if (JSON.stringify(beforeImages) !== JSON.stringify(afterImages)) {
        changes.push({ field: 'images', label: 'Fotos', from: `${beforeImages.length} foto(s)`, to: `${afterImages.length} foto(s)` });
      }
    }
    if (additionalGroups !== undefined && JSON.stringify(stripIds(before.additionalGroups)) !== JSON.stringify(stripIds(additionalGroups))) {
      changes.push({ field: 'additionalGroups', label: 'Grupos de adicionais', from: `${before.additionalGroups?.length ?? 0} grupo(s)`, to: `${(additionalGroups as unknown[]).length} grupo(s) (alterados)` });
    }
    return changes;
  }

  private async findOwnedMenuCategory(id: string, restaurantId: string): Promise<IMenuCategory> {
    const category = await this.menuCategoryRepository.findById(id);
    if (!category || category.restaurantId !== restaurantId) {
      throw new NotFoundError('Categoria não encontrada');
    }
    return category;
  }

  private async findOwnedProduct(id: string, restaurantId: string): Promise<IProduct> {
    const product = await this.productRepository.findById(id);
    if (!product || product.restaurantId !== restaurantId) {
      throw new NotFoundError('Produto não encontrado');
    }
    return product;
  }

  /**
   * Achado de auditoria (2026-10-31, crítico) — chamado antes de `create`/`update` de produto:
   * rejeita (400) se algum `rawMaterialId`/`linkedProductId`/`templateId` referenciado em
   * `additionalGroups` (recursivo) pertencer a OUTRO restaurante. Sem isso, um operador podia
   * vincular adicional ao produto/matéria-prima/template de outro restaurante (ids descobertos
   * via rota pública de cardápio), vazando nome/preço/disponibilidade de quem não é dono.
   */
  private async rejectForeignAdditionalReferences(restaurantId: string, groups: IProductAdditionalGroupInput[] | undefined): Promise<void> {
    if (!groups || groups.length === 0) return;
    const foreign = await this.productRepository.findForeignAdditionalReferences(restaurantId, groups);
    if (foreign.length > 0) {
      throw new BadRequestError(`additionalGroups referencia recurso que não pertence a este restaurante: ${foreign.join(', ')}`);
    }
  }

  /** specs/0249 S40 — acrescenta `originalImageUrl` (foto do cardápio padrão) nos produtos da retaguarda; resolvida
   * a cada leitura, nunca gravada nos produtos de lojas antigas. Uma leitura do restaurante por resposta. */
  private async withOriginalImages(restaurantId: string, products: IProduct[]): Promise<IProduct[]> {
    if (products.length === 0) return products;
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    return products.map((product) => {
      const originalImageUrl = resolveOriginalImageUrl(product, restaurant?.category);
      return originalImageUrl ? { ...product, originalImageUrl } : product;
    });
  }

  private async isStockControlEnabled(restaurantId: string): Promise<boolean> {
    const restaurant = await this.restaurantRepository.findById(restaurantId);
    return restaurant?.stockControlEnabled ?? false;
  }

  private async filterPublicProducts(restaurantId: string, products: IProduct[]): Promise<IProduct[]> {
    return filterProductStock(products, await this.isStockControlEnabled(restaurantId));
  }

  private async filterPublicCategories(restaurantId: string, categories: Awaited<ReturnType<IMenuCategoryRepository['listByRestaurant']>>) {
    const enabled = await this.isStockControlEnabled(restaurantId);
    if (!enabled) return categories;
    return categories.map((category) => ({
      ...category,
      products: filterProductStock(category.products, true).map(stripInventoryFields),
    }));
  }

  /** specs/0109-galeria-fotos-produto REQ-13 — só apaga do S3 (`deleteProductImageIfOwned`, que
   * já restringe ao prefixo do próprio restaurante) depois de confirmar que nenhum outro produto
   * do restaurante ainda referencia essa URL. */
  private async deleteProductImageIfUnused(url: string, restaurantId: string, excludingProductId: string): Promise<void> {
    const stillUsed = await this.productRepository.existsProductWithImageUrl(restaurantId, url, excludingProductId);
    if (stillUsed) return;
    await this.productImageStorage.deleteProductImageIfOwned(url, restaurantId);
  }
}
