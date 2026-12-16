import type { Request, Response, Server } from 'restify';

import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { OnboardingChecklistController } from './onboarding-checklist.controller';

type FakeRequest = Partial<Pick<Request, 'restaurantId'>>;
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), put: register('PUT'), patch: register('PATCH'), post: register('POST'), del: register('DEL') };
  return { application: application as unknown as Server, routes };
}

async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

const passthroughOperatorMiddleware = async (req: FakeRequest) => {
  req.restaurantId = 'r-1';
};

function buildRestaurant(overrides: Partial<Record<string, unknown>> = {}) {
  return { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', isActive: true, businessHours: [], minimumOrderValue: 0, ...overrides };
}

describe('OnboardingChecklistController', () => {
  function setup(
    restaurantOverrides: Partial<IRestaurantRepository> = {},
    catalogOverrides: { categories?: unknown[]; products?: unknown[] } = {},
    hasOrders = false,
  ) {
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest.fn().mockResolvedValue(buildRestaurant()),
      ...restaurantOverrides,
    };
    const menuCategoryRepository = { listByRestaurant: jest.fn().mockResolvedValue(catalogOverrides.categories ?? []) } as unknown as IMenuCategoryRepository;
    const productRepository = { listByRestaurant: jest.fn().mockResolvedValue(catalogOverrides.products ?? []) } as unknown as IProductRepository;
    const { application, routes } = buildFakeApplication();
    new OnboardingChecklistController(
      restaurantRepository as IRestaurantRepository,
      menuCategoryRepository,
      productRepository,
      { hasAnyOrder: jest.fn().mockResolvedValue(hasOrders) },
      passthroughOperatorMiddleware,
    ).initializeRoutes(application);
    return { routes };
  }

  it('AC-3: restaurante recém-criado (sem endereço/catálogo/horário revisado/Pix) mostra todos os itens pendentes', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, {
      items: [
        { key: 'profile', done: false },
        { key: 'catalog', done: false },
        { key: 'businessHours', done: false },
        { key: 'pix', done: false },
        { key: 'whatsapp', done: false },
        { key: 'customerApp', done: false },
      ],
      allDone: false,
      visitedItems: [],
      hasOrders: false,
    });
  });

  it('AC-4: com tudo completo (endereço, catálogo, horário revisado, Pix), allDone vem true', async () => {
    const { routes } = setup(
      {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({
            address: { street: 'Rua 1', number: '10', neighborhood: 'Centro', city: 'Fortaleza', state: 'CE', zipCode: '60000000' },
            businessHoursReviewedAt: new Date('2026-09-17'),
            pixKey: 'chave-pix',
            whatsappConnected: true,
            logoUrl: 'https://exemplo.com/logo.png',
          }),
        ),
      },
      { categories: [{ id: 'c-1' }], products: [{ id: 'p-1' }] },
    );
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, {
      items: [
        { key: 'profile', done: true },
        { key: 'catalog', done: true },
        { key: 'businessHours', done: true },
        { key: 'pix', done: true },
        { key: 'whatsapp', done: true },
        { key: 'customerApp', done: true },
      ],
      allDone: true,
      visitedItems: [],
      hasOrders: false,
    });
  });

  it('catálogo com categoria mas sem produto ainda conta como pendente', async () => {
    const { routes } = setup({}, { categories: [{ id: 'c-1' }], products: [] });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ items: expect.arrayContaining([{ key: 'catalog', done: false }]) }));
  });

  it('lança 404 quando o restaurante da sessão não existe', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(null) });

    await expect(
      runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0070.
  it('specs/0070 AC-1: whatsapp fica done só com whatsappConnected true', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ whatsappConnected: true })) });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    const [, payload] = json.mock.calls[0] as [number, { items: { key: string; done: boolean }[]; allDone: boolean }];
    expect(payload.items.find((item) => item.key === 'whatsapp')).toEqual({ key: 'whatsapp', done: true });
    expect(payload.items.find((item) => item.key === 'customerApp')).toEqual({ key: 'customerApp', done: false });
    expect(payload.allDone).toBe(false);
  });

  it('specs/0070 AC-2: customerApp fica done com logo OU cor primária', async () => {
    for (const branding of [{ logoUrl: 'https://exemplo.com/logo.png' }, { primaryColor: '#ff0000' }]) {
      const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant(branding)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

      const [, payload] = json.mock.calls[0] as [number, { items: { key: string; done: boolean }[] }];
      expect(payload.items.find((item) => item.key === 'customerApp')?.done).toBe(true);
    }
  });

  // specs/0185 AC-1 — itens opcionais visitados valem para o restaurante, não para um computador.
  it('specs/0185: devolve os itens visitados já gravados para o restaurante', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ onboardingVisitedItems: ['tables', 'products'] })) });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ visitedItems: ['tables', 'products'] }));
  });

  it('specs/0185: POST visited grava a chave no restaurante da sessão e responde 204', async () => {
    const markOnboardingItemVisited = jest.fn().mockResolvedValue(undefined);
    const { routes } = setup({ markOnboardingItemVisited });
    const send = jest.fn();

    await runAuthenticatedChain(routes['POST /restaurants/me/onboarding-checklist/visited'], { body: { key: 'rawMaterials' } } as FakeRequest, { send } as unknown as FakeResponse);

    expect(markOnboardingItemVisited).toHaveBeenCalledWith('r-1', 'rawMaterials');
    expect(send).toHaveBeenCalledWith(204);
  });

  it('specs/0185: POST visited rejeita chave desconhecida ou campos extras sem gravar', async () => {
    const markOnboardingItemVisited = jest.fn();
    const { routes } = setup({ markOnboardingItemVisited });
    const chain = routes['POST /restaurants/me/onboarding-checklist/visited'];

    for (const body of [{ key: 'profile' }, { key: 'tables', extra: 1 }, {}]) {
      await expect(runAuthenticatedChain(chain, { body } as FakeRequest, { send: jest.fn() } as unknown as FakeResponse)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(markOnboardingItemVisited).not.toHaveBeenCalled();
  });

  // ---- specs/0230 — Pix e WhatsApp opcionais: concluídos ao abrir a página ----
  it('specs/0230 AC-1: sem chave Pix e sem WhatsApp, mas com as páginas visitadas → os dois concluídos', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ onboardingVisitedItems: ['pix', 'whatsapp'] })) });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    const payload = json.mock.calls[0][1] as { items: Array<{ key: string; done: boolean }> };
    expect(payload.items.find((item) => item.key === 'pix')).toEqual({ key: 'pix', done: true });
    expect(payload.items.find((item) => item.key === 'whatsapp')).toEqual({ key: 'whatsapp', done: true });
  });

  it('specs/0230 AC-1: sem visita e sem dado → Pix e WhatsApp continuam pendentes', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ onboardingVisitedItems: ['tables'] })) });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    const payload = json.mock.calls[0][1] as { items: Array<{ key: string; done: boolean }> };
    expect(payload.items.find((item) => item.key === 'pix')).toEqual({ key: 'pix', done: false });
    expect(payload.items.find((item) => item.key === 'whatsapp')).toEqual({ key: 'whatsapp', done: false });
  });

  it('specs/0230 AC-3: POST visited aceita pix e whatsapp', async () => {
    const markOnboardingItemVisited = jest.fn().mockResolvedValue(undefined);
    const { routes } = setup({ markOnboardingItemVisited });

    for (const key of ['pix', 'whatsapp']) {
      await runAuthenticatedChain(routes['POST /restaurants/me/onboarding-checklist/visited'], { body: { key } } as FakeRequest, { send: jest.fn() } as unknown as FakeResponse);
    }

    expect(markOnboardingItemVisited).toHaveBeenNthCalledWith(1, 'r-1', 'pix');
    expect(markOnboardingItemVisited).toHaveBeenNthCalledWith(2, 'r-1', 'whatsapp');
  });

  // ---- specs/0249 S18 — "Personalizar o app" só conclui ao abrir a tela (ou com personalização de verdade) ----
  it('specs/0249 S18: cor padrão da plataforma (gravada no autocadastro) não marca "Personalizar o app"', async () => {
    const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ primaryColor: '#3e44e8' })) });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    const payload = json.mock.calls[0][1] as { items: Array<{ key: string; done: boolean }> };
    expect(payload.items.find((item) => item.key === 'customerApp')).toEqual({ key: 'customerApp', done: false });
  });

  it('specs/0249 S18: com a tela visitada, "Personalizar o app" fica concluído mesmo com a cor padrão', async () => {
    const { routes } = setup({
      findById: jest.fn().mockResolvedValue(buildRestaurant({ primaryColor: '#3E44E8', onboardingVisitedItems: ['customerApp'] })),
    });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    const payload = json.mock.calls[0][1] as { items: Array<{ key: string; done: boolean }> };
    expect(payload.items.find((item) => item.key === 'customerApp')).toEqual({ key: 'customerApp', done: true });
  });

  // ---- specs/0324 REQ-2 — a cor padrão do ramo (gravada no autocadastro) não conta como personalização ----
  it('specs/0324 AC-2: pizzaria com o vermelho do ramo não marca "Personalizar o app"; com outra cor, marca', async () => {
    for (const [primaryColor, done] of [['#eb0031', false], ['#3E44E8', true]] as const) {
      const { routes } = setup({ findById: jest.fn().mockResolvedValue(buildRestaurant({ category: 'pizzaria', primaryColor })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

      const payload = json.mock.calls[0][1] as { items: Array<{ key: string; done: boolean }> };
      expect(payload.items.find((item) => item.key === 'customerApp')).toEqual({ key: 'customerApp', done });
    }
  });

  it('specs/0249 S18: POST visited aceita customerApp', async () => {
    const markOnboardingItemVisited = jest.fn().mockResolvedValue(undefined);
    const { routes } = setup({ markOnboardingItemVisited });

    await runAuthenticatedChain(routes['POST /restaurants/me/onboarding-checklist/visited'], { body: { key: 'customerApp' } } as FakeRequest, { send: jest.fn() } as unknown as FakeResponse);

    expect(markOnboardingItemVisited).toHaveBeenCalledWith('r-1', 'customerApp');
  });

  // ---- specs/0249 S60 — `hasOrders`: a Home mostra o painel do dia a partir do primeiro pedido ----
  it('specs/0249 S60: devolve hasOrders true quando o restaurante já tem pedido', async () => {
    const { routes } = setup({}, {}, true);
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /restaurants/me/onboarding-checklist'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ hasOrders: true }));
  });
});
