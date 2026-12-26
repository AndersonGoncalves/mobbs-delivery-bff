import type { Request, Response, Server } from 'restify';

import { IAdditionalGroupTemplateRepository } from '../../additional-group-templates/domain/repositories/additional-group-template.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IMenuCategoryRepository } from '../domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../domain/repositories/product.repository.interface';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { CatalogController } from './catalog.controller';
import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & {
  restaurantId?: string;
  operatorRole?: Request['operatorRole'];
  user?: { uid: string };
};
type FakeResponse = Pick<Response, 'json'> & Partial<Pick<Response, 'send' | 'header'>>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => {
      routes[`GET ${path}`] = handlers;
    },
    post: (path: string, ...handlers: RouteHandler[]) => {
      routes[`POST ${path}`] = handlers;
    },
    put: (path: string, ...handlers: RouteHandler[]) => {
      routes[`PUT ${path}`] = handlers;
    },
    patch: (path: string, ...handlers: RouteHandler[]) => {
      routes[`PATCH ${path}`] = handlers;
    },
    del: (path: string, ...handlers: RouteHandler[]) => {
      routes[`DELETE ${path}`] = handlers;
    },
  };
  return { application: application as unknown as Server, routes };
}

// Pula firebaseAuthMiddleware (primeiro da chain) — tem spec própria
// (shared/http/firebase-auth.middleware.spec.ts).
async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

// Rotas /restaurants/me/... passam por firebaseAuthMiddleware + restaurantOperatorMiddleware —
// pula os dois (cada um tem spec própria) e injeta `req.restaurantId` manualmente, como o
// restaurantOperatorMiddleware real faria.
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) {
    await handler(req, res);
  }
}

function buildCategory() {
  return { id: 'c-1', restaurantId: 'r-1', name: 'Lanches', sortOrder: 0, products: [] };
}

function buildProduct(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p-1',
    restaurantId: 'r-1',
    menuCategoryId: 'c-1',
    name: 'Pizza',
    price: 50,
    isAvailable: true,
    additionalGroups: [],
    isFeatured: false,
    featuredOrder: 0,
    availableAsAdditional: false,
    isAlcoholic: false,
    showInTableMenu: true,
    showInDeliveryMenu: true,
    isBestSeller: false,
    bestSellerOrder: 0,
    isSuggestedInCart: false,
    cartSuggestionOrder: 0,
    ...overrides,
  };
}

describe('CatalogController', () => {
  function setup(
    overrides: {
      menuCategoryRepository?: Partial<IMenuCategoryRepository>;
      productRepository?: Partial<IProductRepository>;
      orderRepository?: Partial<IOrderRepository>;
      additionalGroupTemplateRepository?: Partial<IAdditionalGroupTemplateRepository>;
      stockMovementRepository?: Partial<IStockMovementRepository>;
      restaurantRepository?: Partial<IRestaurantRepository>;
    } = {},
  ) {
    const menuCategoryRepository: Partial<IMenuCategoryRepository> = {
      listByRestaurant: jest.fn().mockResolvedValue([buildCategory()]),
      create: jest.fn().mockResolvedValue({ id: 'c-2', restaurantId: 'r-1', name: 'Bebidas', sortOrder: 1 }),
      update: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-1', name: 'Lanches renomeado', sortOrder: 0 }),
      reorder: jest.fn().mockResolvedValue([buildCategory()]),
      findById: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-1', name: 'Lanches', sortOrder: 0 }),
      remove: jest.fn().mockResolvedValue(undefined),
      ...overrides.menuCategoryRepository,
    };
    const productRepository: Partial<IProductRepository> = {
      findById: jest.fn().mockResolvedValue(buildProduct()),
      listByRestaurant: jest.fn().mockResolvedValue([buildProduct()]),
      create: jest.fn().mockResolvedValue(buildProduct({ id: 'p-2' })),
      update: jest.fn().mockResolvedValue(buildProduct({ name: 'Pizza atualizada' })),
      setAvailable: jest.fn().mockResolvedValue(buildProduct({ isAvailable: false })),
      incrementStock: jest.fn().mockResolvedValue(true),
      decrementStockIfAvailable: jest.fn().mockResolvedValue(true),
      remove: jest.fn().mockResolvedValue(undefined),
      findAnyByLinkedProductId: jest.fn().mockResolvedValue([]),
      existsProductWithImageUrl: jest.fn().mockResolvedValue(false),
      // Achado de auditoria (2026-10-31) — por padrão, nenhuma referência estrangeira (mesmo
      // comportamento de antes do fix); testes específicos sobrescrevem pra simular o bloqueio.
      findForeignAdditionalReferences: jest.fn().mockResolvedValue([]),
      // Achado de auditoria (2026-10-31) — só usado quando a requisição manda page/pageSize
      // (ver `resolvePagination`); default devolve 1 produto / total 1, testes específicos
      // sobrescrevem.
      listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildProduct()], total: 1 }),
      ...overrides.productRepository,
    };
    const orderRepository: Partial<IOrderRepository> = {
      countByProduct: jest.fn().mockResolvedValue(0),
      getBestSellingProductIds: jest.fn().mockResolvedValue([]),
      ...overrides.orderRepository,
    };
    const additionalGroupTemplateRepository: Partial<IAdditionalGroupTemplateRepository> = {
      findAnyByLinkedProductId: jest.fn().mockResolvedValue([]),
      ...overrides.additionalGroupTemplateRepository,
    };
    const productImageStorage = { deleteProductImageIfOwned: jest.fn().mockResolvedValue(undefined) };
    const stockMovementRepository: Partial<IStockMovementRepository> = {
      create: jest.fn().mockResolvedValue({}),
      listByProduct: jest.fn().mockResolvedValue([]),
      // Achado de auditoria (2026-10-31) — só usado quando a requisição manda page/pageSize.
      listByProductPage: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      ...overrides.stockMovementRepository,
    };
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: false }),
      findBySlug: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria Teste', slug: 'pizzaria-teste', stockControlEnabled: false }),
      ...overrides.restaurantRepository,
    };
    const restaurantOperatorMiddleware = jest.fn(async () => {});
    const { application, routes } = buildFakeApplication();
    new CatalogController(
      menuCategoryRepository as IMenuCategoryRepository,
      productRepository as IProductRepository,
      restaurantOperatorMiddleware,
      orderRepository as IOrderRepository,
      additionalGroupTemplateRepository as IAdditionalGroupTemplateRepository,
      productImageStorage,
      stockMovementRepository as IStockMovementRepository,
      restaurantRepository as IRestaurantRepository,
    ).initializeRoutes(application);
    return { menuCategoryRepository, productRepository, orderRepository, additionalGroupTemplateRepository, productImageStorage, stockMovementRepository, routes };
  }

  it('AC-1: GET /restaurants/:id/menu-categories retorna as categorias do restaurante', async () => {
    const { menuCategoryRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/menu-categories'], { params: { id: 'r-1' } }, { json });

    expect(menuCategoryRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { pricingAt: undefined });
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'c-1' })]);
  });

  it('specs/0365 REQ-10: ?at= repassa o instante do dia escolhido para o preço de promoção', async () => {
    const { menuCategoryRepository, routes } = setup();
    const at = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
    await runAuthenticatedChain(routes['GET /restaurants/:id/menu-categories'], { params: { id: 'r-1' }, query: { at } }, { json: jest.fn() });

    expect(menuCategoryRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { pricingAt: new Date(at) });
  });

  it('specs/0108 AC-7: registra entrada e movimento para produto rastreado', async () => {
    const { productRepository, stockMovementRepository, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ tracksStock: true, stockQuantity: 4 })) },
      stockMovementRepository: { create: jest.fn().mockResolvedValue({ id: 'mv-1' }) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/products/:id/stock-adjustment'],
      { restaurantId: 'r-1', user: { uid: 'operator-1' }, params: { id: 'p-1' }, body: { type: 'entrada', quantity: 5, reason: 'Compra avulsa' } },
      { json },
    );

    expect(productRepository.incrementStock).toHaveBeenCalledWith('p-1', 5);
    expect(stockMovementRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      restaurantId: 'r-1', productId: 'p-1', type: 'entrada', quantity: 5, reason: 'Compra avulsa', createdBy: 'operator-1',
    }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ movement: expect.objectContaining({ id: 'mv-1' }) }));
  });

  it('specs/0108 AC-8: rejeita saída de produto maior que o saldo sem criar movimento', async () => {
    const { stockMovementRepository, routes } = setup({
      productRepository: {
        findById: jest.fn().mockResolvedValue(buildProduct({ tracksStock: true, stockQuantity: 1 })),
        decrementStockIfAvailable: jest.fn().mockResolvedValue(false),
      },
    });

    await expect(runOperatorChain(
      routes['POST /restaurants/me/products/:id/stock-adjustment'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, body: { type: 'saida', quantity: 2, reason: 'Quebra' } },
      { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 400 });
    expect(stockMovementRepository.create).not.toHaveBeenCalled();
  });

  it('specs/0108 AC-10: lista histórico de produto dentro do restaurante', async () => {
    const { stockMovementRepository, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ tracksStock: true })) },
      stockMovementRepository: { listByProduct: jest.fn().mockResolvedValue([{ id: 'mv-1', productId: 'p-1' }]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/products/:id/movements'],
      { restaurantId: 'r-1', params: { id: 'p-1' } },
      { json },
    );

    expect(stockMovementRepository.listByProduct).toHaveBeenCalledWith('p-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'mv-1' })]);
  });

  // Achado de auditoria pré-produção (31/10/2026) — "listas sem paginação em financeiro,
  // clientes e estoque", mesmo padrão de `/restaurants/me/products`.
  it('achado de auditoria (2026-10-31): .../movements com page/pageSize pagina no servidor e manda o total real no header X-Total-Count', async () => {
    const { stockMovementRepository, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ tracksStock: true })) },
      stockMovementRepository: { listByProductPage: jest.fn().mockResolvedValue({ items: [{ id: 'mv-1', productId: 'p-1' }], total: 61 }) },
    });
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/products/:id/movements'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, query: { page: '1', pageSize: '25' } },
      { json, header },
    );

    expect(stockMovementRepository.listByProduct).not.toHaveBeenCalled();
    expect(stockMovementRepository.listByProductPage).toHaveBeenCalledWith('p-1', { skip: 0, limit: 25 });
    expect(header).toHaveBeenCalledWith('X-Total-Count', '61');
  });

  it('AC-3: GET /products/:id retorna o produto completo', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'p-1' }));
  });

  it('lança 404 quando o produto não existe', async () => {
    const { routes } = setup({ productRepository: { findById: jest.fn().mockResolvedValue(null) } });

    await expect(
      runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'inexistente' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-1: GET /restaurants/me/menu-categories usa o restaurantId do operador (token), não da rota', async () => {
    const { menuCategoryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/menu-categories'], { restaurantId: 'r-1' }, { json });

    expect(menuCategoryRepository.listByRestaurant).toHaveBeenCalledWith('r-1');
  });

  // specs/0165-comanda-eletronica REQ-20 — `garcom` passa a ler cardápio/categorias (pro
  // `mobbs-delivery-comanda` montar o item), mas continua sem poder criar/editar.
  it('REQ-20 (specs/0165): garcom lê GET /restaurants/me/menu-categories e GET /restaurants/me/products, mas não escreve', async () => {
    const { routes } = setup();
    const response = { json: jest.fn() };
    const waiterRequest = { operatorRole: 'garcom' as const };

    await expect(
      routes['GET /restaurants/me/menu-categories'][2](waiterRequest, response),
    ).resolves.toBeUndefined();
    await expect(
      routes['GET /restaurants/me/products'][2](waiterRequest, response),
    ).resolves.toBeUndefined();
    await expect(
      routes['POST /restaurants/me/menu-categories'][2](waiterRequest, response),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      routes['POST /restaurants/me/products'][2](waiterRequest, response),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('REQ-20 (specs/0165): dono/gerente/financeiro continuam lendo GET /restaurants/me/products normalmente', async () => {
    const { routes } = setup();
    const response = { json: jest.fn() };

    await expect(
      routes['GET /restaurants/me/products'][2]({ operatorRole: 'dono' as const }, response),
    ).resolves.toBeUndefined();
    await expect(
      routes['GET /restaurants/me/products'][2]({ operatorRole: 'gerente' as const }, response),
    ).resolves.toBeUndefined();
    await expect(
      routes['GET /restaurants/me/products'][2]({ operatorRole: 'financeiro' as const }, response),
    ).resolves.toBeUndefined();
    await expect(
      routes['GET /restaurants/me/products'][2]({ operatorRole: 'motoboy' as const }, response),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('specs/0108 AC-1: controle global desligado mantém produto rastreado sem saldo no catálogo', async () => {
    const zeroStock = buildProduct({ id: 'p-zero', tracksStock: true, stockQuantity: 0 });
    const { routes } = setup({
      menuCategoryRepository: { listByRestaurant: jest.fn().mockResolvedValue([{ ...buildCategory(), products: [zeroStock] }]) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: false }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/menu-categories'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ products: [expect.objectContaining({ id: 'p-zero' })] })]);
  });

  it('specs/0108 AC-3/AC-4: controle ligado esconde produto sem saldo e opções de adicionais indisponíveis', async () => {
    const product = buildProduct({
      tracksStock: true,
      stockQuantity: 4,
      additionalGroups: [{
        id: 'g-1', productId: 'p-1', name: 'Extras', type: 'adicionar', required: true, minSelections: 1, maxSelections: 2,
        options: [
          { id: 'o-out', groupId: 'g-1', name: 'Queijo', priceDelta: 2, stockAvailable: false },
          { id: 'o-in', groupId: 'g-1', name: 'Bacon', priceDelta: 3, stockAvailable: true },
        ],
      }],
    });
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(product) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      additionalGroups: [expect.objectContaining({ options: [expect.objectContaining({ id: 'o-in' })] })],
    }));
  });

  it('specs/0108 AC-3: não retorna detalhe público de produto rastreado sem saldo com controle ligado', async () => {
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ tracksStock: true, stockQuantity: 0 })) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });

    await expect(runAuthenticatedChain(
      routes['GET /products/:id'],
      { params: { id: 'p-1' } },
      { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 404 });
  });

  it('opção de grupo "remover" sem saldo continua no detalhe (remover um ingrediente não consome estoque)', async () => {
    const product = buildProduct({
      additionalGroups: [{
        id: 'g-1', productId: 'p-1', name: 'Retirar', type: 'remover', required: false, minSelections: 0, maxSelections: 1,
        options: [{ id: 'o-cebola', groupId: 'g-1', name: 'Cebola', priceDelta: 0, stockAvailable: false }],
      }],
    });
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(product) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      additionalGroups: [expect.objectContaining({ options: [expect.objectContaining({ id: 'o-cebola' })] })],
    }));
  });

  it('adicional sem saldo em grupo opcional some do detalhe, mas o produto continua', async () => {
    const product = buildProduct({
      additionalGroups: [{
        id: 'g-1', productId: 'p-1', name: 'Extras', type: 'adicionar', required: false, minSelections: 0, maxSelections: 1,
        options: [{ id: 'o-out', groupId: 'g-1', name: 'Queijo', priceDelta: 2, stockAvailable: false }],
      }],
    });
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(product) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'p-1', additionalGroups: [] }));
  });

  it('grupo obrigatório cuja única opção está sem saldo some, e o produto continua disponível', async () => {
    const product = buildProduct({
      additionalGroups: [{
        id: 'g-1', productId: 'p-1', name: 'Teste', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
        options: [{ id: 'o-queijo', groupId: 'g-1', name: 'Queijo', priceDelta: 2, stockAvailable: false }],
      }],
    });
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(product) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'p-1', additionalGroups: [] }));
  });

  it('grupo com menos opções em estoque do que o mínimo/máximo tem os limites reduzidos à quantidade que sobrou', async () => {
    const product = buildProduct({
      additionalGroups: [{
        id: 'g-1', productId: 'p-1', name: 'Sabores', type: 'adicionar', required: true, minSelections: 2, maxSelections: 2,
        options: [
          { id: 'o-1', groupId: 'g-1', name: 'Calabresa', priceDelta: 0, stockAvailable: true },
          { id: 'o-2', groupId: 'g-1', name: 'Frango', priceDelta: 0, stockAvailable: false },
        ],
      }],
    });
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(product) },
      restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', stockControlEnabled: true }) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /products/:id'], { params: { id: 'p-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      additionalGroups: [expect.objectContaining({ minSelections: 1, maxSelections: 1, options: [expect.objectContaining({ id: 'o-1' })] })],
    }));
  });

  it('AC-1: POST /restaurants/me/menu-categories cria categoria no restaurante do operador', async () => {
    const { menuCategoryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['POST /restaurants/me/menu-categories'],
      { restaurantId: 'r-1', body: { name: 'Bebidas' } },
      { json },
    );

    expect(menuCategoryRepository.create).toHaveBeenCalledWith('r-1', 'Bebidas');
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ name: 'Bebidas' }));
  });

  it('PUT /restaurants/me/menu-categories/:id lança 404 se a categoria é de outro restaurante', async () => {
    const { routes } = setup({
      menuCategoryRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-OUTRO', name: 'Lanches', sortOrder: 0 }),
      },
    });

    await expect(
      runOperatorChain(
        routes['PUT /restaurants/me/menu-categories/:id'],
        { restaurantId: 'r-1', params: { id: 'c-1' }, body: { name: 'Novo nome' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0115-categoria-foto-dias-ativos REQ-1/REQ-4.
  it('PUT /restaurants/me/menu-categories/:id repassa imageUrl/activeDays pro repositório', async () => {
    const { menuCategoryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/menu-categories/:id'],
      {
        restaurantId: 'r-1',
        params: { id: 'c-1' },
        body: { name: 'Lanches', imageUrl: 'https://s3.example.com/categoria.jpg', activeDays: ['monday', 'tuesday'] },
      },
      { json },
    );

    expect(menuCategoryRepository.update).toHaveBeenCalledWith('c-1', {
      name: 'Lanches',
      imageUrl: 'https://s3.example.com/categoria.jpg',
      activeDays: ['monday', 'tuesday'],
    });
  });

  // specs/0061-categoria-ativa-inativa.
  it('PATCH /restaurants/me/menu-categories/:id/active desativa a categoria', async () => {
    const { menuCategoryRepository, routes } = setup({
      menuCategoryRepository: {
        setActive: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-1', name: 'Lanches', sortOrder: 0, isActive: false }),
      },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/menu-categories/:id/active'],
      { restaurantId: 'r-1', params: { id: 'c-1' }, body: { isActive: false } },
      { json },
    );

    expect(menuCategoryRepository.setActive).toHaveBeenCalledWith('c-1', false);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isActive: false }));
  });

  it('PATCH /restaurants/me/menu-categories/:id/active lança 404 se a categoria é de outro restaurante', async () => {
    const { routes } = setup({
      menuCategoryRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-OUTRO', name: 'Lanches', sortOrder: 0 }),
      },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/menu-categories/:id/active'],
        { restaurantId: 'r-1', params: { id: 'c-1' }, body: { isActive: false } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-1: PUT /restaurants/me/menu-categories/reorder reordena as categorias do restaurante', async () => {
    const { menuCategoryRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/menu-categories/reorder'],
      { restaurantId: 'r-1', body: { orderedIds: ['c-2', 'c-1'] } },
      { json },
    );

    expect(menuCategoryRepository.reorder).toHaveBeenCalledWith('r-1', ['c-2', 'c-1']);
  });

  // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-5.
  it('AC-7: DELETE /restaurants/me/menu-categories/:id sem produtos exclui de verdade (204)', async () => {
    const { menuCategoryRepository, routes } = setup({
      productRepository: { countByMenuCategory: jest.fn().mockResolvedValue(0) },
    });
    const send = jest.fn();

    await runOperatorChain(
      routes['DELETE /restaurants/me/menu-categories/:id'],
      { restaurantId: 'r-1', params: { id: 'c-1' } },
      { json: jest.fn(), send },
    );

    expect(menuCategoryRepository.remove).toHaveBeenCalledWith('c-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  it('AC-7: DELETE /restaurants/me/menu-categories/:id bloqueia (409) se tiver produtos', async () => {
    const { menuCategoryRepository, routes } = setup({
      productRepository: { countByMenuCategory: jest.fn().mockResolvedValue(3) },
    });
    const send = jest.fn();

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/menu-categories/:id'],
        { restaurantId: 'r-1', params: { id: 'c-1' } },
        { json: jest.fn(), send },
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(menuCategoryRepository.remove).not.toHaveBeenCalled();
  });

  it('lança 404 ao tentar excluir categoria de outro restaurante', async () => {
    const { routes } = setup({
      menuCategoryRepository: { findById: jest.fn().mockResolvedValue({ id: 'c-1', restaurantId: 'r-OUTRO', name: 'Lanches', sortOrder: 0 }) },
    });

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/menu-categories/:id'],
        { restaurantId: 'r-1', params: { id: 'c-1' } },
        { json: jest.fn(), send: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-2: POST /restaurants/me/products cria produto com additionalGroups no restaurante do operador', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 50,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Sabor',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Calabresa', priceDelta: 0 }],
        },
      ],
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json });

    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ name: 'Pizza' }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'p-2' }));
  });

  // Achado de auditoria (2026-10-31, crítico) — opção de adicional apontando pra recurso de
  // outro restaurante é rejeitada (400) antes de criar o produto.
  it('POST /restaurants/me/products rejeita (400) quando additionalGroups referencia recurso de outro restaurante', async () => {
    const { productRepository, routes } = setup({
      productRepository: { findForeignAdditionalReferences: jest.fn().mockResolvedValue(['prod-outro-restaurante']) },
    });
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 50,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Bebida',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Refri', linkedProductId: 'prod-outro-restaurante' }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(productRepository.create).not.toHaveBeenCalled();
  });

  it('AC-4: POST /restaurants/me/products rejeita produto sem preço', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(
        routes['POST /restaurants/me/products'],
        { restaurantId: 'r-1', body: { menuCategoryId: 'c-1', name: 'Pizza' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('AC-1: POST /restaurants/me/products persiste availableAsAdditional', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = { menuCategoryId: 'c-1', name: 'Coca-Cola 1L', price: 8, availableAsAdditional: true };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json });

    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ availableAsAdditional: true }));
  });

  // specs/0116-ajustes-cadastro-produto.
  it('POST /restaurants/me/products persiste posId/cost/ncmCode/activeDays/isAlcoholic/horário', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Cerveja Artesanal 600ml',
      price: 22,
      posId: 'SKU-123',
      cost: 9.5,
      ncmCode: '2203.00.00',
      activeDays: ['friday', 'saturday'],
      isAlcoholic: true,
      scheduleStartTime: '18:00',
      scheduleEndTime: '23:00',
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json });

    expect(productRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({
        posId: 'SKU-123',
        cost: 9.5,
        ncmCode: '2203.00.00',
        activeDays: ['friday', 'saturday'],
        isAlcoholic: true,
        scheduleStartTime: '18:00',
        scheduleEndTime: '23:00',
      }),
    );
  });

  // specs/0187-kds-cozinha REQ-18 — mesmo padrão de posId/ncmCode acima: texto livre, opcional,
  // round-trip completo (POST cria, PUT atualiza).
  it('specs/0187-kds-cozinha: POST/PUT /restaurants/me/products persiste kitchenStation', async () => {
    const { productRepository, routes } = setup();

    await runOperatorChain(
      routes['POST /restaurants/me/products'],
      { restaurantId: 'r-1', body: { menuCategoryId: 'c-1', name: 'X-Burger', price: 18, kitchenStation: 'Chapa' } },
      { json: jest.fn() },
    );
    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ kitchenStation: 'Chapa' }));

    await runOperatorChain(
      routes['PUT /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, body: { menuCategoryId: 'c-1', name: 'X-Burger', price: 18, kitchenStation: 'Montagem' } },
      { json: jest.fn() },
    );
    expect(productRepository.update).toHaveBeenCalledWith('p-1', expect.objectContaining({ kitchenStation: 'Montagem' }));
  });

  // specs/0116-ajustes-cadastro-produto REQ-12 — horário invertido (fim antes do início) é rejeitado.
  it('POST /restaurants/me/products rejeita scheduleEndTime antes de scheduleStartTime', async () => {
    const { routes } = setup();
    const body = { menuCategoryId: 'c-1', name: 'Pizza', price: 50, scheduleStartTime: '23:00', scheduleEndTime: '18:00' };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0109-galeria-fotos-produto REQ-1/REQ-5.
  it('POST /restaurants/me/products persiste images (até 5 fotos)', async () => {
    const { productRepository, routes } = setup();
    const images = ['https://a.jpg', 'https://b.jpg', 'https://c.jpg'];
    const body = { menuCategoryId: 'c-1', name: 'Pizza', price: 50, images };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() });

    // `imageUrl = images[0]` é sincronizado dentro do repository (`syncPrimaryImage`, só
    // exercitado de verdade pelo Mongoose real — este teste de controller, com o repository
    // mockado, só confere que `images` chega intacto até ele).
    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ images }));
  });

  it('POST /restaurants/me/products rejeita mais de 5 fotos em images', async () => {
    const { routes } = setup();
    const images = ['https://a.jpg', 'https://b.jpg', 'https://c.jpg', 'https://d.jpg', 'https://e.jpg', 'https://f.jpg'];
    const body = { menuCategoryId: 'c-1', name: 'Pizza', price: 50, images };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-2/REQ-7/REQ-8.
  it('POST /restaurants/me/products persiste isBestSeller/isSuggestedInCart', async () => {
    const { productRepository, routes } = setup();
    const body = { menuCategoryId: 'c-1', name: 'Pizza', price: 50, isBestSeller: true, isSuggestedInCart: true };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() });

    expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ isBestSeller: true, isSuggestedInCart: true }));
  });

  it('AC-2: POST /restaurants/me/products aceita opção de adicional com linkedProductId (sem rawMaterialId)', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Combo Família',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Bebidas do combo',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Coca-Cola 1L', linkedProductId: 'prod-coca' }],
        },
      ],
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json });

    expect(productRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({
        additionalGroups: [expect.objectContaining({ options: [expect.objectContaining({ linkedProductId: 'prod-coca' })] })],
      }),
    );
  });

  // specs/0079-adicional-materia-prima-some-sem-estoque REQ-3/REQ-4 — preço de matéria-prima é
  // resolvido do vínculo, nunca digitado (mesma regra de linkedProductId).
  it('specs/0079: aceita opção com rawMaterialId sem priceDelta', async () => {
    const { productRepository, routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Queijos',
          required: false,
          minSelections: 0,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Catupiry', rawMaterialId: 'rm-1' }],
        },
      ],
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() });

    expect(productRepository.create).toHaveBeenCalled();
  });

  it('specs/0079: rejeita opção com rawMaterialId e priceDelta ao mesmo tempo (400)', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Queijos',
          required: false,
          minSelections: 0,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Catupiry', priceDelta: 8, rawMaterialId: 'rm-1' }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejeita opção de adicional com rawMaterialId e linkedProductId ao mesmo tempo (400)', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Combo Família',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Bebidas do combo',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [
            { id: 'o-1', groupId: 'g-1', name: 'Coca-Cola 1L', priceDelta: -2, rawMaterialId: 'rm-1', linkedProductId: 'prod-coca' },
          ],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0044-promocoes-produtos (follow-up) — priceDelta é resolvido do produto vinculado,
  // nunca digitado: mandar os dois junto é rejeitado.
  it('rejeita opção de adicional com priceDelta e linkedProductId ao mesmo tempo (400)', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Combo Família',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Bebidas do combo',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Coca-Cola 1L', priceDelta: -2, linkedProductId: 'prod-coca' }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0044-promocoes-produtos (follow-up) — sem linkedProductId, priceDelta continua
  // obrigatório (preço livre digitado pelo operador).
  it('rejeita opção de adicional sem priceDelta e sem linkedProductId (400)', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Combo Família',
      price: 60,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Bebidas do combo',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Catupiry' }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('PUT /restaurants/me/products/:id lança 404 se o produto é de outro restaurante', async () => {
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['PUT /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' }, body: { name: 'Novo nome' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-3: PATCH /restaurants/me/products/:id/available marca produto indisponível', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/products/:id/available'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, body: { isAvailable: false } },
      { json },
    );

    expect(productRepository.setAvailable).toHaveBeenCalledWith('p-1', false);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isAvailable: false }));
  });

  // specs/0025-adicionais-reutilizaveis-remocao
  it('AC-2: POST /restaurants/me/products aceita um grupo vinculado a um template (referência mínima)', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 50,
      isAvailable: true,
      additionalGroups: [{ id: 'g-1', productId: 'p-2', templateId: 'tpl-1' }],
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json });

    expect(productRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ additionalGroups: [{ id: 'g-1', productId: 'p-2', templateId: 'tpl-1' }] }),
    );
  });

  // Bug real reportado rodando a retaguarda de verdade: `AdditionalGroupBuilder.tsx` manda
  // `templateId` JUNTO com os campos resolvidos (nome/opções/etc — pro preview antes de salvar),
  // não só a referência mínima. Isso derrubava o vínculo no primeiro "Salvar" — o zod caía no
  // schema inline (que não conhece `templateId`) e descartava esse campo.
  it('PUT /restaurants/me/products/:id preserva templateId mesmo quando o payload também traz os campos resolvidos', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const body = {
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-1',
          templateId: 'tpl-1',
          name: 'Bordas',
          type: 'adicionar',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Borda Catupiry', priceDelta: 8 }],
        },
      ],
    };

    await runOperatorChain(routes['PUT /restaurants/me/products/:id'], { restaurantId: 'r-1', params: { id: 'p-1' }, body }, { json });

    expect(productRepository.update).toHaveBeenCalledWith(
      'p-1',
      expect.objectContaining({
        additionalGroups: [expect.objectContaining({ id: 'g-1', productId: 'p-1', templateId: 'tpl-1' })],
      }),
    );
  });

  it('AC-9: POST /restaurants/me/products rejeita grupo inline "remover" com priceDelta diferente de 0', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'McFish Duplo',
      price: 49,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Deseja remover algum ingrediente?',
          type: 'remover',
          required: false,
          minSelections: 0,
          maxSelections: 4,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Molho tártaro', priceDelta: 4 }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('POST /restaurants/me/products rejeita grupo inline obrigatório com Mín. seleções 0', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 49,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Escolha o sabor',
          type: 'adicionar',
          required: true,
          minSelections: 0,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Calabresa', priceDelta: 0 }],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('POST /restaurants/me/products rejeita grupo aninhado (nestedAdditionalGroups) obrigatório com Mín. seleções 0', async () => {
    const { routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 49,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Escolha o sabor',
          type: 'adicionar',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [
            {
              id: 'o-1',
              groupId: 'g-1',
              name: 'Calabresa',
              priceDelta: 0,
              nestedAdditionalGroups: [
                {
                  id: 'g-nested',
                  productId: 'p-2',
                  name: 'Ingredientes extra',
                  type: 'adicionar',
                  required: true,
                  minSelections: 0,
                  maxSelections: 3,
                  options: [{ id: 'o-nested', groupId: 'g-nested', name: 'Bacon', priceDelta: 5 }],
                },
              ],
            },
          ],
        },
      ],
    };

    await expect(
      runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('grupo inline sem "type" assume "adicionar" por padrão (retrocompatibilidade)', async () => {
    const { productRepository, routes } = setup();
    const body = {
      menuCategoryId: 'c-1',
      name: 'Pizza',
      price: 50,
      isAvailable: true,
      additionalGroups: [
        {
          id: 'g-1',
          productId: 'p-2',
          name: 'Sabor',
          required: true,
          minSelections: 1,
          maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Calabresa', priceDelta: 0 }],
        },
      ],
    };

    await runOperatorChain(routes['POST /restaurants/me/products'], { restaurantId: 'r-1', body }, { json: jest.fn() });

    expect(productRepository.create).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ additionalGroups: [expect.objectContaining({ type: 'adicionar' })] }),
    );
  });

  // specs/0026-selecao-clonar-excluir-busca-web
  it('REQ-7: GET /restaurants/me/products repassa name/isAvailable da query pro repositório', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/products'],
      { restaurantId: 'r-1', query: { name: 'piz', isAvailable: 'true' } },
      { json },
    );

    expect(productRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { name: 'piz', isAvailable: true, menu: undefined });
  });

  it('specs/0294 AC-2: GET /restaurants/me/products repassa o filtro de cardápio; valor inválido é recusado', async () => {
    const { productRepository, routes } = setup();

    await runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: { menu: 'salao' } }, { json: jest.fn() });

    expect(productRepository.listByRestaurant).toHaveBeenCalledWith('r-1', { name: undefined, isAvailable: undefined, menu: 'salao' });
    await expect(
      runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: { menu: 'outro' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Achado da auditoria pré-produção (31/10/2026) — "listas carregam tudo de uma vez;
  // paginação só no front".
  it('achado de auditoria (2026-10-31): sem page/pageSize, GET /restaurants/me/products continua devolvendo a lista inteira (sem header de total)', async () => {
    const { productRepository, routes } = setup();
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: {} }, { json, header });

    expect(productRepository.listByRestaurant).toHaveBeenCalledTimes(1);
    expect(productRepository.listByRestaurantPage).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  it('achado de auditoria (2026-10-31): com page/pageSize, pagina no servidor e manda o total real no header X-Total-Count', async () => {
    const { productRepository, routes } = setup({
      productRepository: { listByRestaurantPage: jest.fn().mockResolvedValue({ items: [buildProduct()], total: 142 }) },
    });
    const json = jest.fn();
    const header = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/products'],
      { restaurantId: 'r-1', query: { page: '3', pageSize: '20', name: 'piz' } },
      { json, header },
    );

    expect(productRepository.listByRestaurant).not.toHaveBeenCalled();
    expect(productRepository.listByRestaurantPage).toHaveBeenCalledWith(
      'r-1',
      { name: 'piz', isAvailable: undefined, menu: undefined },
      { skip: 40, limit: 20 },
    );
    expect(header).toHaveBeenCalledWith('X-Total-Count', '142');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'p-1' })]);
  });

  // specs/0249 S40 — foto original (cardápio padrão) exposta na leitura da retaguarda.
  describe('specs/0249 S40: originalImageUrl', () => {
    it('loja antiga (sem defaultImageUrl): deduz a original pelo nome normalizado no cardápio padrão do ramo', async () => {
      const { routes } = setup({
        productRepository: {
          listByRestaurant: jest.fn().mockResolvedValue([
            buildProduct({ id: 'p-1', name: '  PIZZA   mussarela ' }),
            buildProduct({ id: 'p-2', name: 'Pizza da casa' }),
            buildProduct({ id: 'p-3', name: 'Coxinha de Frango' }),
          ]),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', category: 'pizzaria' }) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: {} }, { json });

      const [, body] = json.mock.calls[0];
      expect(body[0].originalImageUrl).toContain('app-imagens/pizza-mussarela.jpeg');
      expect(body[1]).not.toHaveProperty('originalImageUrl');
      expect(body[2].originalImageUrl).toContain('app-imagens/coxinha-frango.jpeg');
    });

    it('loja nova: usa o defaultImageUrl gravado no cadastro, mesmo com ramo desconhecido', async () => {
      const { routes } = setup({
        productRepository: {
          listByRestaurantPage: jest.fn().mockResolvedValue({
            items: [buildProduct({ name: 'Qualquer', defaultImageUrl: 'https://img/original.jpeg' })],
            total: 1,
          }),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1' }) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: { page: '1', pageSize: '20' } }, { json, header: jest.fn() });

      expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ originalImageUrl: 'https://img/original.jpeg' })]);
    });

    it('sem ramo e sem defaultImageUrl não há original', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1' }) } });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/products'], { restaurantId: 'r-1', query: {} }, { json });

      expect(json.mock.calls[0][1][0]).not.toHaveProperty('originalImageUrl');
    });

    it('PUT devolve o produto salvo já com originalImageUrl (a web atualiza o formulário com ele)', async () => {
      const { routes } = setup({
        productRepository: { update: jest.fn().mockResolvedValue(buildProduct({ name: 'Pizza Calabresa' })) },
        // Desde a specs/0325 o cardápio de Restaurante não tem pizza: a loja do teste é uma pizzaria.
        restaurantRepository: { findById: jest.fn().mockResolvedValue({ id: 'r-1', category: 'pizzaria' }) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PUT /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' }, body: { name: 'Pizza Calabresa' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ originalImageUrl: expect.stringContaining('pizza-calabresa.jpeg') }));
    });
  });

  it('AC-3: DELETE /restaurants/me/products/:id sem uso em pedidos exclui de verdade (204)', async () => {
    const { productRepository, routes } = setup();
    const send = jest.fn();

    await runOperatorChain(
      routes['DELETE /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' } },
      { json: jest.fn(), send },
    );

    expect(productRepository.remove).toHaveBeenCalledWith('p-1');
    expect(send).toHaveBeenCalledWith(204);
  });

  // specs/0099-preserva-imagem-compartilhada-s3-exclusao-produto REQ-1/REQ-2/REQ-3.
  it('AC-1/AC-2/AC-3 (specs/0099): DELETE /restaurants/me/products/:id passa a imagem do produto pro storage, depois de remover o registro', async () => {
    const { productRepository, productImageStorage, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ imageUrl: 'https://b.s3.us-east-1.amazonaws.com/restaurants/r-1/products/x.jpg' })) },
    });

    await runOperatorChain(
      routes['DELETE /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' } },
      { json: jest.fn(), send: jest.fn() },
    );

    expect(productRepository.remove).toHaveBeenCalledWith('p-1');
    expect(productImageStorage.deleteProductImageIfOwned).toHaveBeenCalledWith(
      'https://b.s3.us-east-1.amazonaws.com/restaurants/r-1/products/x.jpg',
      'r-1',
    );
  });

  // specs/0109-galeria-fotos-produto REQ-13.
  it('DELETE /restaurants/me/products/:id apaga cada foto da galeria (images), não só imageUrl', async () => {
    const { productImageStorage, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ images: ['https://a.jpg', 'https://b.jpg'] })) },
    });

    await runOperatorChain(
      routes['DELETE /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' } },
      { json: jest.fn(), send: jest.fn() },
    );

    expect(productImageStorage.deleteProductImageIfOwned).toHaveBeenCalledWith('https://a.jpg', 'r-1');
    expect(productImageStorage.deleteProductImageIfOwned).toHaveBeenCalledWith('https://b.jpg', 'r-1');
  });

  it('DELETE /restaurants/me/products/:id não apaga do S3 uma foto que outro produto ainda usa', async () => {
    const { productImageStorage, routes } = setup({
      productRepository: {
        findById: jest.fn().mockResolvedValue(buildProduct({ images: ['https://compartilhada.jpg'] })),
        existsProductWithImageUrl: jest.fn().mockResolvedValue(true),
      },
    });

    await runOperatorChain(
      routes['DELETE /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' } },
      { json: jest.fn(), send: jest.fn() },
    );

    expect(productImageStorage.deleteProductImageIfOwned).not.toHaveBeenCalled();
  });

  // specs/0109-galeria-fotos-produto REQ-4/REQ-13.
  it('PUT /restaurants/me/products/:id apaga do S3 só a foto removida da galeria, não a que ficou', async () => {
    const { productImageStorage, routes } = setup({
      productRepository: {
        findById: jest.fn().mockResolvedValue(buildProduct({ images: ['https://fica.jpg', 'https://sai.jpg'] })),
        update: jest.fn().mockResolvedValue(buildProduct({ images: ['https://fica.jpg'] })),
      },
    });

    await runOperatorChain(
      routes['PUT /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, body: { images: ['https://fica.jpg'] } },
      { json: jest.fn() },
    );

    expect(productImageStorage.deleteProductImageIfOwned).toHaveBeenCalledWith('https://sai.jpg', 'r-1');
    expect(productImageStorage.deleteProductImageIfOwned).not.toHaveBeenCalledWith('https://fica.jpg', 'r-1');
  });

  it('PUT /restaurants/me/products/:id sem `images` no payload não mexe no storage', async () => {
    const { productImageStorage, routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ images: ['https://a.jpg'] })) },
    });

    await runOperatorChain(
      routes['PUT /restaurants/me/products/:id'],
      { restaurantId: 'r-1', params: { id: 'p-1' }, body: { price: 60 } },
      { json: jest.fn() },
    );

    expect(productImageStorage.deleteProductImageIfOwned).not.toHaveBeenCalled();
  });

  it('AC-4: DELETE /restaurants/me/products/:id bloqueia (409) se já apareceu em algum pedido', async () => {
    const { productRepository, routes } = setup({ orderRepository: { countByProduct: jest.fn().mockResolvedValue(1) } });
    const send = jest.fn();

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' } },
        { json: jest.fn(), send },
      ),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(productRepository.remove).not.toHaveBeenCalled();
  });

  it('AC-5: DELETE /restaurants/me/products/:id bloqueia (409) se vinculado como adicional em outro produto', async () => {
    const { productRepository, routes } = setup({
      productRepository: { findAnyByLinkedProductId: jest.fn().mockResolvedValue([{ id: 'p-combo', name: 'Combo Família' }]) },
    });
    const send = jest.fn();

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' } },
        { json: jest.fn(), send },
      ),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('Combo Família') });

    expect(productRepository.remove).not.toHaveBeenCalled();
  });

  it('AC-5: DELETE /restaurants/me/products/:id bloqueia (409) se vinculado num template reutilizável', async () => {
    const { productRepository, routes } = setup({
      additionalGroupTemplateRepository: { findAnyByLinkedProductId: jest.fn().mockResolvedValue([{ id: 'tpl-1', name: 'Bebidas do combo' }]) },
    });
    const send = jest.fn();

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' } },
        { json: jest.fn(), send },
      ),
    ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('Bebidas do combo') });

    expect(productRepository.remove).not.toHaveBeenCalled();
  });

  it('lança 404 ao tentar excluir produto de outro restaurante', async () => {
    const { routes } = setup({
      productRepository: { findById: jest.fn().mockResolvedValue(buildProduct({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['DELETE /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' } },
        { json: jest.fn(), send: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-3 — mesma URL/formato de antes desta
  // spec, mas lendo `productRepository.getBestSellers` (flag manual), não mais calculado.
  it('AC-1: GET /restaurants/:id/best-sellers devolve os produtos marcados isBestSeller na ordem do repositório', async () => {
    const productP2 = buildProduct({ id: 'p-2', isBestSeller: true, bestSellerOrder: 0 });
    const productP1 = buildProduct({ id: 'p-1', isBestSeller: true, bestSellerOrder: 1 });
    const { productRepository, routes } = setup({
      productRepository: { getBestSellers: jest.fn().mockResolvedValue([productP2, productP1]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/best-sellers'], { params: { id: 'r-1' } }, { json });

    expect(productRepository.getBestSellers).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [
      { ...productP2, hasAdditionalGroups: false, hasPricedAdditionals: false },
      { ...productP1, hasAdditionalGroups: false, hasPricedAdditionals: false },
    ]);
  });

  it('GET /restaurants/:id/best-sellers marca hasAdditionalGroups quando o produto tem grupos', async () => {
    const productWithGroups = buildProduct({ id: 'p-1', isBestSeller: true, additionalGroups: [{ id: 'g-1', options: [] }] });
    const { routes } = setup({
      productRepository: { getBestSellers: jest.fn().mockResolvedValue([productWithGroups]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/best-sellers'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, [{ ...productWithGroups, hasAdditionalGroups: true, hasPricedAdditionals: false }]);
  });

  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-4 — endpoint novo, mesmo padrão de
  // `/featured-products`/`/best-sellers`, pro flag manual `isSuggestedInCart`.
  it('GET /restaurants/:id/cart-suggestions devolve os produtos marcados isSuggestedInCart na ordem do repositório', async () => {
    const productP2 = buildProduct({ id: 'p-2', isSuggestedInCart: true, cartSuggestionOrder: 0 });
    const productP1 = buildProduct({ id: 'p-1', isSuggestedInCart: true, cartSuggestionOrder: 1 });
    const { productRepository, routes } = setup({
      productRepository: { getCartSuggestions: jest.fn().mockResolvedValue([productP2, productP1]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/cart-suggestions'], { params: { id: 'r-1' } }, { json });

    expect(productRepository.getCartSuggestions).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [
      { ...productP2, hasAdditionalGroups: false, hasPricedAdditionals: false },
      { ...productP1, hasAdditionalGroups: false, hasPricedAdditionals: false },
    ]);
  });

  // specs/0287 AC-5 — Destaques/Mais pedidos/Peça também são só do app de delivery.
  it('specs/0287 AC-5: Destaques não devolve produto fora do cardápio de delivery', async () => {
    const visible = buildProduct({ id: 'p-1' });
    const hidden = buildProduct({ id: 'p-2', showInDeliveryMenu: false });
    const { routes } = setup({ productRepository: { getFeatured: jest.fn().mockResolvedValue([visible, hidden]) } });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/featured-products'], { params: { id: 'r-1' } }, { json });

    expect(json.mock.calls[0][1].map((product: { id: string }) => product.id)).toEqual(['p-1']);
  });

  // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login — endpoint leve dedicado a
  // "Destaques", reaproveitado pela seção "Peça também" do Carrinho.
  it('GET /restaurants/:id/featured-products devolve os produtos em destaque já na ordem do repositório', async () => {
    const productP2 = buildProduct({ id: 'p-2', featuredOrder: 0 });
    const productP1 = buildProduct({ id: 'p-1', featuredOrder: 1 });
    const { productRepository, routes } = setup({
      productRepository: { getFeatured: jest.fn().mockResolvedValue([productP2, productP1]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/featured-products'], { params: { id: 'r-1' } }, { json });

    expect(productRepository.getFeatured).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [
      { ...productP2, hasAdditionalGroups: false, hasPricedAdditionals: false },
      { ...productP1, hasAdditionalGroups: false, hasPricedAdditionals: false },
    ]);
  });

  // specs/0253 AC-1 — grupo com uma opção paga: "A partir de" no app.
  it('specs/0253 AC-1: GET /restaurants/:id/featured-products marca hasPricedAdditionals quando algum adicional custa mais que zero', async () => {
    const productWithPriced = buildProduct({
      id: 'p-1',
      isFeatured: true,
      additionalGroups: [{ id: 'g-1', options: [{ id: 'op-1', groupId: 'g-1', name: 'Borda', priceDelta: 0 }, { id: 'op-2', groupId: 'g-1', name: 'Bacon', priceDelta: 3 }] }],
    });
    const { routes } = setup({
      productRepository: { getFeatured: jest.fn().mockResolvedValue([productWithPriced]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/featured-products'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'p-1', hasAdditionalGroups: true, hasPricedAdditionals: true })]);
  });

  it('GET /restaurants/:id/featured-products marca hasAdditionalGroups quando o produto tem grupos', async () => {
    const productWithGroups = buildProduct({ id: 'p-1', additionalGroups: [{ id: 'g-1', options: [] }] });
    const { routes } = setup({
      productRepository: { getFeatured: jest.fn().mockResolvedValue([productWithGroups]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/featured-products'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, [{ ...productWithGroups, hasAdditionalGroups: true, hasPricedAdditionals: false }]);
  });

  // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-1/AC-1.
  it('GET /restaurants/:id/purchased-product-ids devolve os ids do cliente logado', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { getPurchasedProductIds: jest.fn().mockResolvedValue(['p-1', 'p-2']) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['GET /restaurants/:id/purchased-product-ids'],
      { params: { id: 'r-1' }, user: { uid: 'cu-1' } },
      { json },
    );

    expect(orderRepository.getPurchasedProductIds).toHaveBeenCalledWith('cu-1', 'r-1');
    expect(json).toHaveBeenCalledWith(200, ['p-1', 'p-2']);
  });

  it('GET /restaurants/:id/best-sellers sem nenhum produto marcado devolve lista vazia', async () => {
    const { routes } = setup({
      productRepository: { getBestSellers: jest.fn().mockResolvedValue([]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/best-sellers'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, []);
  });

  it('GET /restaurants/:id/cart-suggestions sem nenhum produto marcado devolve lista vazia', async () => {
    const { routes } = setup({
      productRepository: { getCartSuggestions: jest.fn().mockResolvedValue([]) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/:id/cart-suggestions'], { params: { id: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, []);
  });

  // specs/0028-destaques-vendidos-banners REQ-3/AC-9.
  it('AC-9: PUT /restaurants/me/products/featured/reorder chama reorderFeatured com a nova ordem', async () => {
    const { productRepository, routes } = setup({
      productRepository: { reorderFeatured: jest.fn().mockResolvedValue([buildProduct({ id: 'p-2' }), buildProduct({ id: 'p-1' })]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/products/featured/reorder'],
      { restaurantId: 'r-1', body: { orderedIds: ['p-2', 'p-1'] } },
      { json },
    );

    expect(productRepository.reorderFeatured).toHaveBeenCalledWith('r-1', ['p-2', 'p-1']);
  });

  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-9.
  it('PUT /restaurants/me/products/best-sellers/reorder chama reorderBestSellers com a nova ordem', async () => {
    const { productRepository, routes } = setup({
      productRepository: { reorderBestSellers: jest.fn().mockResolvedValue([buildProduct({ id: 'p-2' }), buildProduct({ id: 'p-1' })]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/products/best-sellers/reorder'],
      { restaurantId: 'r-1', body: { orderedIds: ['p-2', 'p-1'] } },
      { json },
    );

    expect(productRepository.reorderBestSellers).toHaveBeenCalledWith('r-1', ['p-2', 'p-1']);
  });

  // specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-9.
  it('PUT /restaurants/me/products/cart-suggestions/reorder chama reorderCartSuggestions com a nova ordem', async () => {
    const { productRepository, routes } = setup({
      productRepository: { reorderCartSuggestions: jest.fn().mockResolvedValue([buildProduct({ id: 'p-2' }), buildProduct({ id: 'p-1' })]) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PUT /restaurants/me/products/cart-suggestions/reorder'],
      { restaurantId: 'r-1', body: { orderedIds: ['p-2', 'p-1'] } },
      { json },
    );

    expect(productRepository.reorderCartSuggestions).toHaveBeenCalledWith('r-1', ['p-2', 'p-1']);
  });

  // Pedido explícito do usuário — "QR Code de mesa": cardápio público por slug, sem nenhum
  // middleware de autenticação (a rota tem um único handler na chain, por isso chamada direto,
  // sem passar por `runAuthenticatedChain`/`runOperatorChain`, que pulam os primeiros handlers
  // assumindo uma chain autenticada).
  describe('GET /restaurants/resolve/:slug/table-menu', () => {
    it('restaurante existente: 200 com categorias ativas e produtos disponíveis', async () => {
      const category = {
        id: 'c-1',
        restaurantId: 'r-1',
        name: 'Lanches',
        sortOrder: 0,
        isActive: true,
        products: [
          buildProduct({ id: 'p-1', name: 'Pizza', description: 'Pizza grande', price: 50, imageUrl: 'https://a.jpg', isAvailable: true }),
          buildProduct({ id: 'p-2', name: 'Esgotado', isAvailable: false }),
        ],
      };
      const inactiveCategory = { id: 'c-2', restaurantId: 'r-1', name: 'Sazonal', sortOrder: 1, isActive: false, products: [] };
      const { routes } = setup({
        menuCategoryRepository: { listByRestaurant: jest.fn().mockResolvedValue([category, inactiveCategory]) },
      });
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'pizzaria-teste' } }, { json });

      expect(json).toHaveBeenCalledWith(200, {
        restaurant: { name: 'Pizzaria Teste', slug: 'pizzaria-teste', defaultProductImageUrl: undefined },
        categories: [
          { id: 'c-1', name: 'Lanches', products: [{ id: 'p-1', name: 'Pizza', description: 'Pizza grande', price: 50, imageUrl: 'https://a.jpg' }] },
        ],
      });
    });

    it('specs/0256 AC-2: categoria vazia ou só com produtos indisponíveis não aparece no cardápio da mesa', async () => {
      const withProduct = { id: 'c-1', restaurantId: 'r-1', name: 'Marmitas', sortOrder: 0, isActive: true, products: [buildProduct({ id: 'p-1', name: 'Marmita', price: 20, isAvailable: true })] };
      const empty = { id: 'c-2', restaurantId: 'r-1', name: 'Lanches', sortOrder: 1, isActive: true, products: [] };
      const allUnavailable = { id: 'c-3', restaurantId: 'r-1', name: 'Bebidas', sortOrder: 2, isActive: true, products: [buildProduct({ id: 'p-2', name: 'Refri', isAvailable: false })] };
      const { routes } = setup({
        menuCategoryRepository: { listByRestaurant: jest.fn().mockResolvedValue([withProduct, empty, allUnavailable]) },
      });
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'pizzaria-teste' } }, { json });

      expect(json.mock.calls[0][1].categories.map((category: { name: string }) => category.name)).toEqual(['Marmitas']);
    });

    it('specs/0287 AC-2: produto com "Mostrar no cardápio de mesa" desligado não aparece (e a categoria que fica vazia some)', async () => {
      const mixed = {
        id: 'c-1', restaurantId: 'r-1', name: 'Bolos', sortOrder: 0, isActive: true,
        products: [buildProduct({ id: 'p-1', name: 'Bolo de cenoura', isAvailable: true }), buildProduct({ id: 'p-2', name: 'Kit delivery', isAvailable: true, showInTableMenu: false })],
      };
      const onlyHidden = { id: 'c-2', restaurantId: 'r-1', name: 'Combos delivery', sortOrder: 1, isActive: true, products: [buildProduct({ id: 'p-3', name: 'Combo', isAvailable: true, showInTableMenu: false })] };
      const { routes } = setup({
        menuCategoryRepository: { listByRestaurant: jest.fn().mockResolvedValue([mixed, onlyHidden]) },
      });
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'pizzaria-teste' } }, { json });

      const categories = json.mock.calls[0][1].categories as Array<{ name: string; products: Array<{ name: string }> }>;
      expect(categories.map((category) => category.name)).toEqual(['Bolos']);
      expect(categories[0].products.map((product) => product.name)).toEqual(['Bolo de cenoura']);
    });

    it('não expõe campos sensíveis (custo/estoque interno) do produto', async () => {
      const category = {
        id: 'c-1',
        restaurantId: 'r-1',
        name: 'Lanches',
        sortOrder: 0,
        isActive: true,
        products: [buildProduct({ id: 'p-1', name: 'Pizza', price: 50, isAvailable: true, cost: 20, stockQuantity: 3, tracksStock: true })],
      };
      const { routes } = setup({
        menuCategoryRepository: { listByRestaurant: jest.fn().mockResolvedValue([category]) },
      });
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'pizzaria-teste' } }, { json });

      const body = json.mock.calls[0][1];
      expect(body.categories[0].products[0]).toEqual({ id: 'p-1', name: 'Pizza', description: undefined, price: 50, imageUrl: undefined });
    });

    it('restaurante inexistente: 404, sem exigir token de autenticação', async () => {
      const { routes } = setup({ restaurantRepository: { findBySlug: jest.fn().mockResolvedValue(null) } });

      await expect(
        routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'nao-existe' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    // specs/0175-cobranca-assinatura-asaas REQ-25/REQ-30 — cardápio de mesa por QR Code nunca
    // expõe o cardápio pra visitante de restaurante bloqueado por inadimplência.
    it('restaurante bloqueado devolve { blocked: true }, nunca o cardápio', async () => {
      const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked' as const, cycle: 'monthly' as const };
      const { routes, menuCategoryRepository } = setup({
        restaurantRepository: { findBySlug: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria Teste', slug: 'pizzaria-teste', stockControlEnabled: false, billing }) },
      });
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug/table-menu'][0]({ params: { slug: 'pizzaria-teste' } }, { json });

      expect(json).toHaveBeenCalledWith(200, { blocked: true });
      expect(menuCategoryRepository.listByRestaurant).not.toHaveBeenCalled();
    });
  });

  // specs/0241 T007 — registro de atividades (quem fez o quê).
  describe('specs/0241: registro de atividades', () => {
    const auditCreate = jest.fn().mockResolvedValue(undefined);
    const operator = { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Gerente Teste' };
    beforeEach(() => {
      auditCreate.mockClear();
      configureAuditRecorder({ create: auditCreate, list: jest.fn() });
    });
    afterEach(() => configureAuditRecorder(null));

    it('AC-3: mudar o preço grava "Preço: R$ 50,00 → R$ 35,00" com o autor', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PUT /restaurants/me/products/:id'],
        { ...operator, params: { id: 'p-1' }, body: { name: 'Pizza', price: 35 } } as FakeRequest,
        { json: jest.fn() },
      );
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({
        restaurantId: 'r-1',
        area: 'cardapio',
        action: 'product.updated',
        actor: expect.objectContaining({ operatorId: 'op-1', name: 'Gerente Teste', role: 'gerente' }),
        changes: [expect.objectContaining({ label: 'Preço', from: expect.stringMatching(/^R\$\s50,00$/), to: expect.stringMatching(/^R\$\s35,00$/) })],
      }));
    });

    it('REQ-5: salvar o produto sem mudar nada não grava registro', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PUT /restaurants/me/products/:id'],
        { ...operator, params: { id: 'p-1' }, body: { name: 'Pizza', price: 50 } } as FakeRequest,
        { json: jest.fn() },
      );
      expect(auditCreate).not.toHaveBeenCalled();
    });

    it('excluir o produto grava "Excluiu o produto"', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['DELETE /restaurants/me/products/:id'],
        { ...operator, operatorRole: 'dono', params: { id: 'p-1' } } as FakeRequest,
        { json: jest.fn(), send: jest.fn() },
      );
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({
        action: 'product.deleted', description: 'Excluiu o produto "Pizza"', target: { type: 'product', id: 'p-1', label: 'Pizza' },
      }));
    });

    it('desligar o produto grava "Desligou o produto"', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PATCH /restaurants/me/products/:id/available'],
        { ...operator, params: { id: 'p-1' }, body: { isAvailable: false } } as FakeRequest,
        { json: jest.fn() },
      );
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({ action: 'product.disabled', description: 'Desligou o produto "Pizza"' }));
    });

    it('sem operador na requisição (ex. plataforma), nada é gravado', async () => {
      const { routes } = setup();
      await runOperatorChain(
        routes['PUT /restaurants/me/products/:id'],
        { restaurantId: 'r-1', params: { id: 'p-1' }, body: { price: 35 } },
        { json: jest.fn() },
      );
      expect(auditCreate).not.toHaveBeenCalled();
    });
  });

  // specs/0371 — importação do cardápio por planilha.
  describe('specs/0371: POST /restaurants/me/catalog-import', () => {
    const operator = { restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'gerente', operatorName: 'Gerente Teste' };
    const templates = { listByRestaurant: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({ id: 't-1' }) };
    const auditCreate = jest.fn().mockResolvedValue(undefined);
    beforeEach(() => {
      auditCreate.mockClear();
      configureAuditRecorder({ create: auditCreate, list: jest.fn() });
    });
    afterEach(() => configureAuditRecorder(null));

    it('AC-1: só dono e gerente importam', async () => {
      const { routes } = setup({ additionalGroupTemplateRepository: templates });
      for (const role of ['garcom', 'financeiro', 'motoboy'] as const) {
        await expect(routes['POST /restaurants/me/catalog-import'][2]({ operatorRole: role }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 403 });
      }
      await expect(routes['POST /restaurants/me/catalog-import'][2]({ operatorRole: 'dono' }, { json: jest.fn() })).resolves.toBeUndefined();
    });

    it('prévia (dryRun) devolve o resumo sem gravar nem registrar no histórico', async () => {
      const { routes, productRepository } = setup({ additionalGroupTemplateRepository: templates });
      const response = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/catalog-import'], {
        ...operator, body: { dryRun: true, products: [{ row: 2, category: 'Lanches', name: 'X-Tudo', price: '35,00' }], additionals: [] },
      } as FakeRequest, response);

      expect(response.json).toHaveBeenCalledWith(200, expect.objectContaining({ applied: false, errors: [], products: { created: 1, updated: 0 } }));
      expect(productRepository.create).not.toHaveBeenCalled();
      expect(auditCreate).not.toHaveBeenCalled();
    });

    it('importação sem erros grava e registra no histórico', async () => {
      const { routes, productRepository } = setup({ additionalGroupTemplateRepository: templates });
      const response = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/catalog-import'], {
        ...operator, body: { dryRun: false, products: [{ row: 2, category: 'Lanches', name: 'X-Tudo', price: 35 }] },
      } as FakeRequest, response);

      expect(productRepository.create).toHaveBeenCalledWith('r-1', expect.objectContaining({ menuCategoryId: 'c-1', name: 'X-Tudo', price: 35 }));
      expect(response.json).toHaveBeenCalledWith(200, expect.objectContaining({ applied: true }));
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({ area: 'cardapio', action: 'catalog.imported' }));
    });

    it('AC-6: corpo inválido enviado direto à API é recusado com 400', async () => {
      const { routes, productRepository } = setup({ additionalGroupTemplateRepository: templates });
      await expect(runOperatorChain(routes['POST /restaurants/me/catalog-import'], {
        ...operator, body: { dryRun: false, products: 'tudo' },
      } as FakeRequest, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
      expect(productRepository.create).not.toHaveBeenCalled();
    });
  });
});
