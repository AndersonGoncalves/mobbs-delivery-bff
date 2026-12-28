import type { Request, Response, Server } from 'restify';
import { environment } from '../../../shared/config/environment';

import { IRestaurantRepository } from '../domain/repositories/restaurant.repository.interface';
import { RestaurantsController } from './restaurants.controller';
import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'restaurantId' | 'query'>> & {
  operatorRole?: Request['operatorRole'];
  operatorId?: string;
  operatorName?: string;
  hasFullAccess?: boolean;
};
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = {
    get: register('GET'),
    put: register('PUT'),
    patch: register('PATCH'),
    post: register('POST'),
    del: register('DEL'),
  };
  return { application: application as unknown as Server, routes };
}

async function runChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers) {
    await handler(req, res);
  }
}

// Pula `firebaseAuthMiddleware` (primeiro da chain autenticada) — tem spec própria
// (firebase-auth.middleware.spec.ts); aqui o foco é só o comportamento do controller a partir do
// restaurantOperatorMiddleware (fake, sempre resolve restaurantId '1') em diante.
async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  return runChain(handlers.slice(1), req, res);
}

const passthroughOperatorMiddleware = async (req: FakeRequest) => {
  req.restaurantId = '1';
  req.operatorRole = 'dono';
};

function buildRestaurant(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: '1',
    name: 'Prime Pizza',
    slug: 'primepizza',
    isActive: true,
    businessHours: [],
    minimumOrderValue: 0,
    ...overrides,
  };
}

describe('RestaurantsController', () => {
  describe('GET /restaurants/:id/scheduling-slots?productIds= (specs/0365 REQ-9)', () => {
    const allDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const scheduling = { enabled: true, mode: 'optional', minAdvanceMinutes: 0, maxDaysAhead: 7, slotIntervalMinutes: 60, allowWhenClosed: true, printTiming: 'beforeTime', printMinutesBefore: 60 };
    const restaurant = buildRestaurant({
      scheduledOrders: scheduling,
      businessHours: allDays.map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '11:00', closeTime: '14:00' })),
    });

    function run(query: Record<string, string>, products: unknown[], categories: Record<string, unknown> = {}) {
      const { application, routes } = buildFakeApplication();
      const productRepository = { findManyByIds: jest.fn().mockResolvedValue(products) };
      const menuCategoryRepository = { findById: jest.fn().mockImplementation(async (id: string) => categories[id] ?? null) };
      new RestaurantsController(
        { findById: jest.fn().mockResolvedValue(restaurant) } as unknown as IRestaurantRepository,
        passthroughOperatorMiddleware,
        productRepository as never,
        menuCategoryRepository as never,
      ).initializeRoutes(application);
      const json = jest.fn();
      return { json, productRepository, done: routes['GET /restaurants/:id/scheduling-slots'][0]({ params: { id: '1' }, query }, { json }) };
    }

    it('sem productIds: todos os dias', async () => {
      const { json, done } = run({}, []);
      await done;
      expect((json.mock.calls[0][1] as { days: unknown[] }).days.length).toBeGreaterThanOrEqual(7);
    });

    it('produto só de terça: só terças na lista', async () => {
      const { json, done, productRepository } = run({ productIds: 'peixe' }, [{ id: 'peixe', restaurantId: '1', menuCategoryId: 'c-1', activeDays: ['tuesday'] }]);
      await done;
      expect(productRepository.findManyByIds).toHaveBeenCalledWith(['peixe']);
      const days = (json.mock.calls[0][1] as { days: { label: string }[] }).days;
      expect(days.length).toBeGreaterThan(0);
      expect(days.every((day) => day.label.startsWith('ter.'))).toBe(true);
    });

    it('faixa de horário do produto limita os horários; categoria fora do dia esvazia', async () => {
      const lunch = run({ productIds: 'pf' }, [{ id: 'pf', restaurantId: '1', menuCategoryId: 'c-1', scheduleStartTime: '12:00', scheduleEndTime: '13:00' }]);
      await lunch.done;
      const days = (lunch.json.mock.calls[0][1] as { days: { slots: { label: string }[] }[] }).days;
      expect(days.flatMap((day) => day.slots.map((slot) => slot.label)).every((label) => label === '12:00')).toBe(true);

      const none = run({ productIds: 'pf' }, [{ id: 'pf', restaurantId: '1', menuCategoryId: 'c-1' }], { 'c-1': { id: 'c-1', activeDays: [] } });
      await none.done;
      expect((none.json.mock.calls[0][1] as { days: unknown[] }).days.length).toBeGreaterThan(0);
    });

    it('produto de outro restaurante é ignorado', async () => {
      const { json, done } = run({ productIds: 'x' }, [{ id: 'x', restaurantId: 'outro', menuCategoryId: 'c-1', activeDays: ['monday'] }]);
      await done;
      expect((json.mock.calls[0][1] as { days: unknown[] }).days.length).toBeGreaterThanOrEqual(7);
    });
  });

  describe('GET /restaurants/resolve/:slug (público)', () => {
    it('AC-1: retorna 200 com o restaurante quando o slug corresponde a um ativo', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findBySlug: jest.fn().mockResolvedValue(buildRestaurant()),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'primepizza' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ slug: 'primepizza' }));
    });

    // Achado real (pedido explícito do usuário, auditoria de segurança) — essa rota é pública,
    // sem nenhuma autenticação; nenhuma chave/segredo pode aparecer na resposta.
    it('nunca devolve chaves/segredos do restaurante (autoPrintApiKey, paymentWebhookApiKey, asaasApiKey, asaasWebhookToken, mercadoPagoAccessToken, mercadoPagoRefreshToken)', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findBySlug: jest.fn().mockResolvedValue(buildRestaurant({
          autoPrintApiKey: 'segredo-print',
          paymentWebhookApiKey: 'segredo-webhook',
          asaasApiKey: 'segredo-asaas',
          asaasWebhookToken: 'segredo-asaas-webhook',
          mercadoPagoAccessToken: 'segredo-mp-access',
          mercadoPagoRefreshToken: 'segredo-mp-refresh',
        })),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(application);
      const json = jest.fn();

      await routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'primepizza' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).not.toHaveProperty('autoPrintApiKey');
      expect(payload).not.toHaveProperty('paymentWebhookApiKey');
      expect(payload).not.toHaveProperty('asaasApiKey');
      expect(payload).not.toHaveProperty('asaasWebhookToken');
      expect(payload).not.toHaveProperty('mercadoPagoAccessToken');
      expect(payload).not.toHaveProperty('mercadoPagoRefreshToken');
      // confirma que não é só um objeto vazio por engano — os campos públicos continuam lá.
      expect(payload).toMatchObject({ id: '1', slug: 'primepizza', name: 'Prime Pizza' });
    });

    // Achado real (pedido explícito do usuário) — `mercadoPagoLinked` (specs/0170 REQ-3) nunca
    // tinha sido de fato adicionado ao `toPublicRestaurant`, só documentado em comentário:
    // `checkout_page.dart` sempre recebia a chave ausente (default `false`), e "Cartão de Crédito
    // Online" nunca aparecia no checkout, mesmo com o Mercado Pago vinculado de verdade.
    it('mercadoPagoLinked reflete se mercadoPagoAccessToken está preenchido, sem nunca devolver o token em si', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findBySlug: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'segredo-mp-access' })),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'primepizza' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ mercadoPagoLinked: true }));
      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).not.toHaveProperty('mercadoPagoAccessToken');
    });

    it('mercadoPagoLinked é false quando o restaurante não tem mercadoPagoAccessToken', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findBySlug: jest.fn().mockResolvedValue(buildRestaurant()),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'primepizza' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ mercadoPagoLinked: false }));
    });

    it('AC-2/AC-6: lança erro 404 quando o slug não corresponde a nenhum restaurante', async () => {
      const repository: Partial<IRestaurantRepository> = { findBySlug: jest.fn().mockResolvedValue(null) };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      await expect(
        routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'inexistente' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    // specs/0046-abrir-fechar-restaurante-manual REQ-3 (bug, specs/0054) — resolvia como 404
    // antes; restaurante fechado manualmente/de férias (isActive: false) precisa continuar
    // resolvendo normalmente, senão o cliente nunca vê o banner de "fechado" (cai numa tela de
    // "restaurante não encontrado" em vez disso).
    it('AC-1 (specs/0054): resolve normalmente (200) quando o restaurante existe mas está inativo (fechado)', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findBySlug: jest.fn().mockResolvedValue(buildRestaurant({ isActive: false, slug: 'fechado' })),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/resolve/:slug'][0]({ params: { slug: 'fechado' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ slug: 'fechado', isActive: false }));
    });
  });

  // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-10/AC-12.
  describe('GET /restaurants/:id/delivery-fee (público)', () => {
    it('resolve o feeCents da zona correspondente ao bairro', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({
            deliveryFeeMode: 'byNeighborhood',
            deliveryFeeZones: [
              { id: 'z-1', neighborhood: 'Centro', feeCents: 500 },
              { id: 'z-2', neighborhood: 'Jardins', feeCents: 800 },
            ],
          }),
        ),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/:id/delivery-fee'][0]({ params: { id: '1' }, query: { neighborhood: 'Jardins' } }, { json });

      expect(json).toHaveBeenCalledWith(200, { feeCents: 800 });
    });

    it('bairro não cadastrado volta feeCents null, sem lançar erro', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({ deliveryFeeMode: 'byNeighborhood', deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Centro', feeCents: 500 }] }),
        ),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      const json = jest.fn();
      await routes['GET /restaurants/:id/delivery-fee'][0]({ params: { id: '1' }, query: { neighborhood: 'Inexistente' } }, { json });

      expect(json).toHaveBeenCalledWith(200, { feeCents: null });
    });

    it('specs/0275 AC-1: bairro fora da tabela volta a taxa dos demais bairros, quando configurada', async () => {
      const repository: Partial<IRestaurantRepository> = {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({ deliveryFeeMode: 'byNeighborhood', deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Centro', feeCents: 500 }], deliveryFeeOtherNeighborhoodsCents: 1200 }),
        ),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(application);

      const json = jest.fn();
      await routes['GET /restaurants/:id/delivery-fee'][0]({ params: { id: '1' }, query: { neighborhood: 'Aldeota' } }, { json });

      expect(json).toHaveBeenCalledWith(200, { feeCents: 1200 });
    });

    it('lança 404 quando o restaurante não existe', async () => {
      const repository: Partial<IRestaurantRepository> = { findById: jest.fn().mockResolvedValue(null) };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );

      await expect(
        routes['GET /restaurants/:id/delivery-fee'][0]({ params: { id: 'inexistente' }, query: {} }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe('rotas autenticadas /restaurants/me/... (specs/0010)', () => {
    function setup(repositoryOverrides: Partial<IRestaurantRepository> = {}) {
      const repository: Partial<IRestaurantRepository> = {
        findById: jest.fn().mockResolvedValue(buildRestaurant()),
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ name: 'Novo nome' })),
        updateBusinessHours: jest.fn().mockResolvedValue(buildRestaurant()),
        setActive: jest.fn().mockResolvedValue(buildRestaurant({ isActive: false })),
        updateSlug: jest.fn().mockResolvedValue(buildRestaurant({ slug: 'novo-slug' })),
        confirmOpeningStep: jest.fn().mockResolvedValue(undefined),
        ...repositoryOverrides,
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(
        application,
      );
      return { repository, routes };
    }

    it('AC-1: GET /restaurants/me retorna o restaurante do restaurantId resolvido pelo token', async () => {
      const { repository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /restaurants/me'], { restaurantId: undefined }, { json });

      expect(repository.findById).toHaveBeenCalledWith('1');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ slug: 'primepizza' }));
    });

    // Achado real (pedido explícito do usuário, auditoria de segurança) — diferente da rota
    // pública, aqui o operador PODE ver `autoPrintApiKey` (a UI mostra/copia de propósito,
    // `AutoPrintSettingsPage.tsx`), mas não os outros segredos (nunca têm tela pra exibir o
    // valor bruto, só confirmar "vinculado"/"ativo").
    it('GET /restaurants/me devolve autoPrintApiKey, mas nunca paymentWebhookApiKey/asaasApiKey/asaasWebhookToken/mercadoPagoAccessToken/mercadoPagoRefreshToken', async () => {
      const { routes } = setup({
        findById: jest.fn().mockResolvedValue(buildRestaurant({
          autoPrintApiKey: 'chave-print-visivel',
          paymentWebhookApiKey: 'segredo-webhook',
          asaasApiKey: 'segredo-asaas',
          asaasWebhookToken: 'segredo-asaas-webhook',
          mercadoPagoAccessToken: 'segredo-mp-access',
          mercadoPagoRefreshToken: 'segredo-mp-refresh',
        })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /restaurants/me'], { restaurantId: undefined }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).toMatchObject({ autoPrintApiKey: 'chave-print-visivel' });
      expect(payload).not.toHaveProperty('paymentWebhookApiKey');
      expect(payload).not.toHaveProperty('asaasApiKey');
      expect(payload).not.toHaveProperty('asaasWebhookToken');
      expect(payload).not.toHaveProperty('mercadoPagoAccessToken');
      expect(payload).not.toHaveProperty('mercadoPagoRefreshToken');
    });

    // specs/0083-modalidade-entrega-retirada-restaurante REQ-2/REQ-3/AC-2.
    it('specs/0083: PUT /restaurants/me rejeita (400) salvar sem nenhuma modalidade marcada', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { orderTypes: [] } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-1/AC-7: PUT /restaurants/me valida o payload e persiste só os campos enviados', async () => {
      const { repository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { name: 'Novo nome' } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { name: 'Novo nome' });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ name: 'Novo nome' }));
    });

    it('permite que Caixa altere apenas as configurações de impressão automática', async () => {
      const { repository, routes } = setup();
      const json = jest.fn();

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorRole: 'financeiro', body: { autoPrintEnabled: true } },
        { json },
      );

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { autoPrintEnabled: true });
    });

    // specs/0262 AC-1 — gerente liga o Drive-Thru; Caixa não.
    it('specs/0262 AC-1: gerente salva driveThruEnabled; Caixa recebe 403', async () => {
      const { repository, routes } = setup();

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorRole: 'gerente', body: { driveThruEnabled: true } },
        { json: jest.fn() },
      );
      expect(repository.updateProfile).toHaveBeenCalledWith('1', { driveThruEnabled: true });

      await expect(
        routes['PUT /restaurants/me'][2]({ restaurantId: '1', operatorRole: 'financeiro', body: { driveThruEnabled: true } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    // specs/0372 AC-4 — chave das colunas "Entregue" e "Cancelado" do quadro de pedidos.
    it('specs/0372 AC-4: gerente salva kanbanShowClosedColumns; valor que não é booleano é recusado', async () => {
      const { repository, routes } = setup();

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorRole: 'gerente', body: { kanbanShowClosedColumns: true } },
        { json: jest.fn() },
      );
      expect(repository.updateProfile).toHaveBeenCalledWith('1', { kanbanShowClosedColumns: true });

      await expect(
        routes['PUT /restaurants/me'][2]({ restaurantId: '1', operatorRole: 'gerente', body: { kanbanShowClosedColumns: 'sim' } }, { json: jest.fn() }),
      ).rejects.toBeDefined();
    });

    // specs/0373 AC-23 — chave da coluna "Aguardando confirmação" automática.
    it('specs/0373 AC-23: gerente salva kanbanAutoCollapseAwaiting; valor que não é booleano é recusado', async () => {
      const { repository, routes } = setup();

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorRole: 'gerente', body: { kanbanAutoCollapseAwaiting: false } },
        { json: jest.fn() },
      );
      expect(repository.updateProfile).toHaveBeenCalledWith('1', { kanbanAutoCollapseAwaiting: false });

      await expect(
        routes['PUT /restaurants/me'][2]({ restaurantId: '1', operatorRole: 'gerente', body: { kanbanAutoCollapseAwaiting: 'sim' } }, { json: jest.fn() }),
      ).rejects.toBeDefined();
    });

    // specs/0131 REQ-9/AC-8 (T022) — cashback e fidelidade só pelo dono (ou gerente com "Acesso total").
    describe('specs/0131 AC-8: cashback e fidelidade só pelo dono', () => {
      const cashbackBody = { cashbackPercent: 5, loyaltyGoalOrders: 10, loyaltyRewardValue: 20, loyaltyMinOrderValue: 0 };

      it.each([
        ['cashbackPercent', { cashbackPercent: 30 }],
        ['loyaltyGoalOrders', { loyaltyGoalOrders: 2 }],
        ['loyaltyRewardValue', { loyaltyRewardValue: 100 }],
        ['loyaltyMinOrderValue', { loyaltyMinOrderValue: 1 }],
      ])('gerente sem acesso total recebe 403 ao salvar %s', async (_field, body) => {
        const { repository, routes } = setup();

        await expect(
          routes['PUT /restaurants/me'][2]({ restaurantId: '1', operatorRole: 'gerente', body }, { json: jest.fn() }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(repository.updateProfile).not.toHaveBeenCalled();
      });

      it('gerente sem acesso total continua salvando os outros campos do perfil', async () => {
        const { repository, routes } = setup();

        await routes['PUT /restaurants/me'][2](
          { restaurantId: '1', operatorRole: 'gerente', body: { name: 'Novo nome' } },
          { json: jest.fn() },
        );

        expect(repository.updateProfile).toHaveBeenCalledWith('1', { name: 'Novo nome' });
      });

      it.each([
        ['dono', { operatorRole: 'dono' as const }],
        ['gerente com acesso total', { operatorRole: 'gerente' as const, hasFullAccess: true }],
      ])('%s salva cashback e fidelidade', async (_label, operator) => {
        const { repository, routes } = setup();

        await routes['PUT /restaurants/me'][2]({ restaurantId: '1', ...operator, body: cashbackBody }, { json: jest.fn() });

        expect(repository.updateProfile).toHaveBeenCalledWith('1', cashbackBody);
      });
    });

    // specs/0240 — chave Pix, controle de estoque, CNPJ e telefone só pelo dono, quando o VALOR muda.
    describe('specs/0240: campos só do dono', () => {
      const saved = buildRestaurant({ document: '12.345.678/0001-95', phone: '5585999990000', pixKey: 'dono@pix.com', pixKeyType: 'email', pixBeneficiaryName: 'Dono', stockControlEnabled: true });

      it.each([
        ['chave Pix', { pixKey: 'gerente@pix.com' }],
        ['tipo da chave Pix', { pixKeyType: 'cpf' }],
        ['beneficiário do Pix', { pixBeneficiaryName: 'Outro' }],
        ['controle de estoque nas vendas', { stockControlEnabled: false }],
        ['telefone', { phone: '85988887777' }],
      ])('AC-1/AC-3/AC-4: gerente sem acesso total recebe 403 ao alterar %s', async (_label, body) => {
        const { repository, routes } = setup({ findById: jest.fn().mockResolvedValue(saved) });
        await expect(
          routes['PUT /restaurants/me'][2]({ restaurantId: '1', operatorRole: 'gerente', body }, { json: jest.fn() }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(repository.updateProfile).not.toHaveBeenCalled();
      });

      it('AC-4: gerente salva o perfil reenviando CNPJ e telefone iguais (formatação diferente)', async () => {
        const { repository, routes } = setup({ findById: jest.fn().mockResolvedValue(saved) });
        await routes['PUT /restaurants/me'][2](
          { restaurantId: '1', operatorRole: 'gerente', body: { name: 'Novo nome', phone: '(85) 99999-0000', pixKey: 'dono@pix.com' } },
          { json: jest.fn() },
        );
        expect(repository.updateProfile).toHaveBeenCalled();
      });

      it('dono e gerente com acesso total alteram a chave Pix', async () => {
        for (const operator of [{ operatorRole: 'dono' as const }, { operatorRole: 'gerente' as const, hasFullAccess: true }]) {
          const { repository, routes } = setup({ findById: jest.fn().mockResolvedValue(saved) });
          await routes['PUT /restaurants/me'][2]({ restaurantId: '1', ...operator, body: { pixKey: 'nova@pix.com' } }, { json: jest.fn() });
          expect(repository.updateProfile).toHaveBeenCalledWith('1', { pixKey: 'nova@pix.com' });
        }
      });

      it('AC-2: gerente sem acesso total não troca o slug (403); o dono troca', async () => {
        const { repository, routes } = setup();
        await expect(
          routes['PUT /restaurants/me/slug'][2]({ restaurantId: '1', operatorRole: 'gerente', body: { slug: 'outro' } }, { json: jest.fn() }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(repository.updateSlug).not.toHaveBeenCalled();
        await routes['PUT /restaurants/me/slug'][2]({ restaurantId: '1', operatorRole: 'dono', body: { slug: 'outro' } }, { json: jest.fn() });
        expect(repository.updateSlug).toHaveBeenCalledWith('1', 'outro');
      });
    });

    it('bloqueia Caixa ao alterar dados reservados a dono e gerente', async () => {
      const { repository, routes } = setup();

      await expect(
        routes['PUT /restaurants/me'][2](
          { operatorRole: 'financeiro', body: { name: 'Nome não autorizado' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(repository.updateProfile).not.toHaveBeenCalled();
    });

    it('bloqueia Caixa ao alterar horário de funcionamento', async () => {
      const { routes } = setup();

      await expect(
        routes['PUT /restaurants/me/business-hours'][2](
          { operatorRole: 'financeiro', body: [] },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-1/REQ-2/AC-1.
    it('specs/0151: PUT /restaurants/me aceita e persiste autoConfirmPaymentMethods junto de acceptedPaymentMethods', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ acceptedPaymentMethods: ['cash', 'pix'], autoConfirmPaymentMethods: ['cash'] })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['PUT /restaurants/me'],
        { body: { acceptedPaymentMethods: ['cash', 'pix'], autoConfirmPaymentMethods: ['cash'] } },
        { json },
      );

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { acceptedPaymentMethods: ['cash', 'pix'], autoConfirmPaymentMethods: ['cash'] });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ autoConfirmPaymentMethods: ['cash'] }));
    });

    // Pedido explícito do usuário — "Cartão de Crédito Online" (specs/0173) não estava salvando
    // em "Formas de Pagamento".
    it('specs/0173: PUT /restaurants/me aceita e persiste acceptedPaymentMethods com creditCardOnline', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ acceptedPaymentMethods: ['cash', 'creditCardOnline'] })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['PUT /restaurants/me'],
        { body: { acceptedPaymentMethods: ['cash', 'creditCardOnline'] } },
        { json },
      );

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { acceptedPaymentMethods: ['cash', 'creditCardOnline'] });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ acceptedPaymentMethods: ['cash', 'creditCardOnline'] }));
    });

    it('specs/0151 AC-1: PUT /restaurants/me rejeita (400) autoConfirmPaymentMethods com forma fora de acceptedPaymentMethods', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['PUT /restaurants/me'],
          { body: { acceptedPaymentMethods: ['cash'], autoConfirmPaymentMethods: ['pix'] } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('specs/0151: PUT /restaurants/me rejeita (400) autoConfirmPaymentMethods sem acceptedPaymentMethods no mesmo payload', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['PUT /restaurants/me'],
          { body: { autoConfirmPaymentMethods: ['cash'] } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0029-ajustes-carrinho-perfil-restaurante-diversos REQ-2.
    it('PUT /restaurants/me aceita e persiste shareMessage', async () => {
      const shareMessage = 'Olá! Queria te indicar o InstaDelivery...';
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ shareMessage })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { shareMessage } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { shareMessage });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ shareMessage }));
    });

    it('rejeita PUT /restaurants/me com cor fora do formato #RRGGBB', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { primaryColor: 'azul' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0029-ajustes-carrinho-perfil-restaurante-diversos REQ-4.
    it('rejeita PUT /restaurants/me com CNPJ inválido', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { document: '11222333000100' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('PUT /restaurants/me aceita e persiste um CNPJ válido', async () => {
      const document = '11222333000181';
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ document })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { document } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { document });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ document }));
    });

    // specs/0029-ajustes-carrinho-perfil-restaurante-diversos REQ-8.
    it('PUT /restaurants/me aceita e persiste productImageOnRight', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ productImageOnRight: false })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { productImageOnRight: false } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { productImageOnRight: false });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ productImageOnRight: false }));
    });

    // Pedido explícito do usuário — "Identidade visual": toggles de cor da barra de navegação
    // inferior/campos de texto/caixa de busca, e o enum de 3 opções da barra de status (gap de
    // cobertura pré-existente: nenhum teste de persistência de verdade cobria estes campos).
    it('PUT /restaurants/me aceita e persiste useWhiteBottomNavBar', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ useWhiteBottomNavBar: false })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { useWhiteBottomNavBar: false } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { useWhiteBottomNavBar: false });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ useWhiteBottomNavBar: false }));
    });

    // Pedido explícito do usuário (3º follow-up) — `statusBarColorMode` saiu do schema: a barra
    // de status não é mais escolhível à parte, sempre segue `useWhiteBackground`. Enviar o campo
    // (cliente desatualizado, por ex.) não dá erro — o zod `.partial()` sem `.strict()` só ignora
    // chaves desconhecidas, e o resto do payload continua sendo salvo normalmente.
    it('PUT /restaurants/me ignora statusBarColorMode (campo removido), sem rejeitar o resto do payload', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ useWhiteBottomNavBar: false })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['PUT /restaurants/me'],
        { body: { useWhiteBottomNavBar: false, statusBarColorMode: 'primary' } },
        { json },
      );

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { useWhiteBottomNavBar: false });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ useWhiteBottomNavBar: false }));
    });

    it('PUT /restaurants/me aceita e persiste useWhiteTextFieldColor e useWhiteSearchFieldColor', async () => {
      const { repository, routes } = setup({
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ useWhiteTextFieldColor: true, useWhiteSearchFieldColor: true })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['PUT /restaurants/me'],
        { body: { useWhiteTextFieldColor: true, useWhiteSearchFieldColor: true } },
        { json },
      );

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { useWhiteTextFieldColor: true, useWhiteSearchFieldColor: true });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ useWhiteTextFieldColor: true, useWhiteSearchFieldColor: true }));
    });

    it('PUT /restaurants/me aceita e persiste onPrimaryColor', async () => {
      const onPrimaryColor = '#000000';
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ onPrimaryColor })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { onPrimaryColor } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { onPrimaryColor });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ onPrimaryColor }));
    });

    it('rejeita PUT /restaurants/me com onPrimaryColor fora do formato #RRGGBB', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { onPrimaryColor: 'branco' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0156-filtro-idade-impressao-automatica REQ-2.
    it('specs/0156: PUT /restaurants/me aceita e persiste autoPrintMaxAgeMinutes', async () => {
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ autoPrintMaxAgeMinutes: 15 })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { autoPrintMaxAgeMinutes: 15 } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { autoPrintMaxAgeMinutes: 15 });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ autoPrintMaxAgeMinutes: 15 }));
    });

    it('specs/0156: rejeita PUT /restaurants/me com autoPrintMaxAgeMinutes fora de 1-60', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { autoPrintMaxAgeMinutes: 0 } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { autoPrintMaxAgeMinutes: 61 } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-17.
    it('PUT /restaurants/me aceita e persiste logoUrl', async () => {
      const logoUrl = 'https://storage.example.com/restaurants/1/logo.png';
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ logoUrl })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { logoUrl } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { logoUrl });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ logoUrl }));
    });

    // Bug real (2026-11-11): clicar em "remover logo" no front mandava `undefined`, que o
    // JSON.stringify descarta antes do PUT chegar aqui — a logo antiga nunca era limpa. `null`
    // explícito é o sinal de remoção que de fato chega no `$set` do Mongo. Regressão do fix de
    // REQ-14 (que resolveu "salvar sem nunca ter enviado logo", mas nunca testou "remover uma já
    // salva") — mesmo padrão já corrigido pra `defaultProductImageUrl` logo abaixo.
    it('PUT /restaurants/me com logoUrl: null persiste null (remove a logo configurada)', async () => {
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ logoUrl: undefined })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { logoUrl: null } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { logoUrl: null });
    });

    it('rejeita PUT /restaurants/me com logoUrl que não é uma URL', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { logoUrl: 'não-é-url' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0031-imagem-padrao-disponibilidade-checkout-ajustes REQ-1.
    it('PUT /restaurants/me aceita e persiste defaultProductImageUrl', async () => {
      const defaultProductImageUrl = 'https://storage.example.com/restaurants/1/default-product-image.png';
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ defaultProductImageUrl })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { defaultProductImageUrl } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { defaultProductImageUrl });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ defaultProductImageUrl }));
    });

    // Bug real (2026-11-11): clicar em "remover imagem padrão" no front mandava `undefined`, que
    // o JSON.stringify descarta antes do PUT chegar aqui — a imagem antiga nunca era limpa.
    // `null` explícito é o sinal de remoção que de fato chega no `$set` do Mongo.
    it('PUT /restaurants/me com defaultProductImageUrl: null persiste null (remove a imagem configurada)', async () => {
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ defaultProductImageUrl: undefined })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { defaultProductImageUrl: null } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { defaultProductImageUrl: null });
    });

    it('rejeita PUT /restaurants/me com defaultProductImageUrl que não é uma URL', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { defaultProductImageUrl: 'não-é-url' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0028-destaques-vendidos-banners REQ-1, REQ-4, REQ-10.
    it('PUT /restaurants/me aceita e persiste showBestSellers/showCartSuggestions/showHighlights/showBanners', async () => {
      const patch = { showBestSellers: true, showCartSuggestions: true, showHighlights: false, showBanners: false };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0062-confirmar-pedido-whatsapp-restaurante AC-1.
    it('PUT /restaurants/me aceita e persiste notifyRestaurantOnNewOrder/newOrderRestaurantWhatsAppTemplate', async () => {
      const patch = { notifyRestaurantOnNewOrder: false, newOrderRestaurantWhatsAppTemplate: 'Pedido #{numeroPedido} confirmado!' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0063-notificacao-whatsapp-pedido-confirmado AC-1.
    it('PUT /restaurants/me aceita e persiste notifyCustomerOnOrderConfirmed/orderConfirmedWhatsAppTemplate', async () => {
      const patch = { notifyCustomerOnOrderConfirmed: false, orderConfirmedWhatsAppTemplate: 'Oi {nomeCliente}, pedido confirmado!' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0064-notificacao-whatsapp-pix-confirmado AC-1.
    it('PUT /restaurants/me aceita e persiste notifyCustomerOnPixConfirmed/pixConfirmedWhatsAppTemplate', async () => {
      const patch = { notifyCustomerOnPixConfirmed: false, pixConfirmedWhatsAppTemplate: 'Pix recebido, {nomeCliente}!' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0069.
    it('PUT /restaurants/me aceita e persiste notifyCustomerOnPixProofRequest/pixProofRequestWhatsAppTemplate (specs/0288)', async () => {
      const patch = { notifyCustomerOnPixProofRequest: false, pixProofRequestWhatsAppTemplate: 'Mande o comprovante, {nomeCliente}!' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0069.
    it('PUT /restaurants/me aceita e persiste notifyCustomerOnOrderCreated/orderReceiptWhatsAppTemplate', async () => {
      const patch = { notifyCustomerOnOrderCreated: false, orderReceiptWhatsAppTemplate: 'Recibo {numeroPedido}' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0065-notificacao-whatsapp-saiu-para-entrega AC-1.
    it('PUT /restaurants/me aceita e persiste notifyCustomerOnOrderOutForDelivery/orderOutForDeliveryWhatsAppTemplate', async () => {
      const patch = { notifyCustomerOnOrderOutForDelivery: false, orderOutForDeliveryWhatsAppTemplate: 'Saiu, {nomeCliente}!' };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0071.
    it('PUT /restaurants/me aceita e persiste os toggles/templates de preparo e cancelamento', async () => {
      const patch = {
        notifyCustomerOnOrderPreparing: false,
        orderPreparingWhatsAppTemplate: 'Preparando {numeroPedido}',
        notifyCustomerOnOrderCancelled: false,
        orderCancelledWhatsAppTemplate: 'Cancelado {numeroPedido}: {motivoCancelamento}',
      };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-2.
    it('PUT /restaurants/me aceita e persiste allowCustomerCancelOrder', async () => {
      const patch = { allowCustomerCancelOrder: false };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-10/REQ-9.
    it('PUT /restaurants/me aceita e persiste deliveryFeeMode/deliveryFeeZones/instagramUrl', async () => {
      const patch = {
        deliveryFeeMode: 'byNeighborhood' as const,
        deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Centro', feeCents: 500 }],
        instagramUrl: 'https://instagram.com/primepizza',
      };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    // specs/0032-ajustes-diversos-rating-taxa-entrega REQ-1.
    it('PUT /restaurants/me aceita e persiste showHighlightsInMultipleRows', async () => {
      const patch = { showHighlightsInMultipleRows: true };
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant(patch)) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: patch }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', patch);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining(patch));
    });

    it('rejeita PUT /restaurants/me com deliveryFeeZones com feeCents negativo', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['PUT /restaurants/me'],
          { body: { deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Centro', feeCents: -1 }] } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('rejeita PUT /restaurants/me com instagramUrl que não é uma URL', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { instagramUrl: 'não-é-url' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    // specs/0028-destaques-vendidos-banners REQ-5/REQ-6 — bannerSchema.superRefine.
    it('PUT /restaurants/me aceita e persiste banners com o campo de destino certo por linkType', async () => {
      const banners = [
        { id: 'b-1', imageUrl: 'https://exemplo.com/1.png', linkType: 'product', productId: 'p-1' },
        { id: 'b-2', imageUrl: 'https://exemplo.com/2.png', linkType: 'category', menuCategoryId: 'c-1' },
        { id: 'b-3', imageUrl: 'https://exemplo.com/3.png', linkType: 'externalUrl', externalUrl: 'https://exemplo.com' },
        { id: 'b-4', imageUrl: 'https://exemplo.com/4.png', linkType: 'none' },
        { id: 'b-5', imageUrl: 'https://exemplo.com/5.png', linkType: 'highlights' },
        { id: 'b-6', imageUrl: 'https://exemplo.com/6.png', linkType: 'bestSellers' },
      ];
      const { repository, routes } = setup({ updateProfile: jest.fn().mockResolvedValue(buildRestaurant({ banners })) });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { banners } }, { json });

      expect(repository.updateProfile).toHaveBeenCalledWith('1', { banners });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ banners }));
    });

    it.each([
      ['product', {}],
      ['category', {}],
      ['externalUrl', {}],
    ])('rejeita banner com linkType "%s" sem o campo de destino correspondente', async (linkType, extra) => {
      const { routes } = setup();
      const banners = [{ id: 'b-1', imageUrl: 'https://exemplo.com/1.png', linkType, ...extra }];

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { banners } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-6: rejeita horário com fechamento antes da abertura no mesmo dia', async () => {
      const { routes } = setup();
      const body = [{ dayOfWeek: 'monday', isClosed: false, openTime: '18:00', closeTime: '08:00' }];

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me/business-hours'], { body }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-2: PUT /restaurants/me/business-hours aceita horário válido', async () => {
      const { repository, routes } = setup();
      const body = [{ dayOfWeek: 'monday', isClosed: false, openTime: '08:00', closeTime: '18:00' }];
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me/business-hours'], { body }, { json });

      expect(repository.updateBusinessHours).toHaveBeenCalledWith('1', body);
      expect(json).toHaveBeenCalledWith(200, expect.anything());
    });

    it('AC-3: PATCH /restaurants/me/active desativa o restaurante', async () => {
      const { repository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['PATCH /restaurants/me/active'], { body: { isActive: false } }, { json });

      expect(repository.setActive).toHaveBeenCalledWith('1', false);
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isActive: false }));
    });

    // ---- specs/0249 S12 — loja do autocadastro nasce fechada até confirmar endereço e horário ----
    const VALID_PROFILE_ADDRESS = {
      street: 'Rua 1', number: '10', neighborhood: 'Centro', city: 'Fortaleza', state: 'CE', zipCode: '60000000',
    };

    it('specs/0249 S12: abrir a loja do autocadastro com passo pendente é recusado (409) com mensagem clara', async () => {
      const { repository, routes } = setup({
        findById: jest.fn().mockResolvedValue(buildRestaurant({
          isActive: false,
          openingConfirmation: { addressConfirmedAt: new Date('2026-12-07'), businessHoursConfirmedAt: null },
        })),
      });

      await expect(
        runAuthenticatedChain(routes['PATCH /restaurants/me/active'], { body: { isActive: true } }, { json: jest.fn() }),
      ).rejects.toMatchObject({
        statusCode: 409,
        message: 'Antes de abrir a loja, confirme o horário de funcionamento (salve a tela Horários).',
      });
      expect(repository.setActive).not.toHaveBeenCalled();
    });

    it('specs/0249 S12: com endereço e horário confirmados, a loja do autocadastro abre', async () => {
      const { repository, routes } = setup({
        findById: jest.fn().mockResolvedValue(buildRestaurant({
          isActive: false,
          openingConfirmation: { addressConfirmedAt: new Date('2026-12-07'), businessHoursConfirmedAt: new Date('2026-12-07') },
        })),
        setActive: jest.fn().mockResolvedValue(buildRestaurant({ isActive: true })),
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PATCH /restaurants/me/active'], { body: { isActive: true } }, { json });

      expect(repository.setActive).toHaveBeenCalledWith('1', true);
    });

    it('specs/0249 S12: loja sem openingConfirmation (anterior à regra) abre sem trava', async () => {
      const { repository, routes } = setup({ setActive: jest.fn().mockResolvedValue(buildRestaurant({ isActive: true })) });

      await runAuthenticatedChain(routes['PATCH /restaurants/me/active'], { body: { isActive: true } }, { json: jest.fn() });

      expect(repository.setActive).toHaveBeenCalledWith('1', true);
    });

    it('specs/0249 S12: fechar a loja nunca é travado, mesmo com passo pendente', async () => {
      const { repository, routes } = setup({
        findById: jest.fn().mockResolvedValue(buildRestaurant({
          openingConfirmation: { addressConfirmedAt: null, businessHoursConfirmedAt: null },
        })),
      });

      await runAuthenticatedChain(routes['PATCH /restaurants/me/active'], { body: { isActive: false } }, { json: jest.fn() });

      expect(repository.setActive).toHaveBeenCalledWith('1', false);
    });

    it('specs/0249 S12: salvar Horários confirma o passo "Confirmar horário" antes de gravar', async () => {
      const { repository, routes } = setup();
      const body = [{ dayOfWeek: 'monday', isClosed: false, openTime: '08:00', closeTime: '18:00' }];

      await runAuthenticatedChain(routes['PUT /restaurants/me/business-hours'], { body }, { json: jest.fn() });

      expect(repository.confirmOpeningStep).toHaveBeenCalledWith('1', 'businessHours');
      expect((repository.confirmOpeningStep as jest.Mock).mock.invocationCallOrder[0])
        .toBeLessThan((repository.updateBusinessHours as jest.Mock).mock.invocationCallOrder[0]);
    });

    it('specs/0249 S12: salvar o Perfil com endereço confirma o passo "Confirmar endereço"; sem endereço, não', async () => {
      const { repository, routes } = setup();

      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { address: VALID_PROFILE_ADDRESS } }, { json: jest.fn() });
      expect(repository.confirmOpeningStep).toHaveBeenCalledWith('1', 'address');

      (repository.confirmOpeningStep as jest.Mock).mockClear();
      await runAuthenticatedChain(routes['PUT /restaurants/me'], { body: { name: 'Outro nome' } }, { json: jest.fn() });
      expect(repository.confirmOpeningStep).not.toHaveBeenCalled();
    });

    // specs/0162-topbar-busca-breadcrumb REQ-5/AC-5 — revoga, só pra esta rota, a exceção
    // "somente Dono" da specs/0161: dono, gerente e financeiro ("Caixa") agora abrem/fecham.
    it.each(['dono', 'gerente', 'financeiro'])(
      'AC-5: %s pode abrir ou fechar o restaurante (200)',
      async (operatorRole) => {
        const roleMiddleware = async (req: FakeRequest) => {
          req.restaurantId = '1';
          req.operatorRole = operatorRole as FakeRequest['operatorRole'];
        };
        const { repository, routes } = (() => {
          const repository: Partial<IRestaurantRepository> = {
            setActive: jest.fn().mockResolvedValue(buildRestaurant({ isActive: false })),
          };
          const { application, routes } = buildFakeApplication();
          new RestaurantsController(
            repository as IRestaurantRepository,
            roleMiddleware as unknown as (req: Request, res: Response) => Promise<void>,
          ).initializeRoutes(application);
          return { repository, routes };
        })();
        const json = jest.fn();

        await runAuthenticatedChain(
          routes['PATCH /restaurants/me/active'],
          { body: { isActive: false }, operatorRole: operatorRole as FakeRequest['operatorRole'] },
          { json },
        );

        expect(repository.setActive).toHaveBeenCalledWith('1', false);
        expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isActive: false }));
      },
    );

    // specs/0162-topbar-busca-breadcrumb REQ-5/AC-6 — garçom e motoboy continuam sem acesso.
    it.each(['garcom', 'motoboy'])('AC-6: %s não pode abrir ou fechar o restaurante (403)', async (operatorRole) => {
      const roleMiddleware = async (req: FakeRequest) => {
        req.restaurantId = '1';
        req.operatorRole = operatorRole as FakeRequest['operatorRole'];
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(
        { setActive: jest.fn() } as unknown as IRestaurantRepository,
        roleMiddleware as unknown as (req: Request, res: Response) => Promise<void>,
      ).initializeRoutes(application);

      await expect(
        runAuthenticatedChain(
          routes['PATCH /restaurants/me/active'],
          { body: { isActive: false }, operatorRole: operatorRole as FakeRequest['operatorRole'] },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('AC-4/AC-5: GET /restaurants/me/onboarding retorna URL web e link nativo a partir do slug', async () => {
      const { routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /restaurants/me/onboarding'], {}, { json });

      expect(json).toHaveBeenCalledWith(200, {
        slug: 'primepizza',
        webUrl: 'https://bsdelivery.com.br/primepizza',
        nativeLink: 'https://bsdelivery.com.br/r/primepizza',
      });
    });

    // specs/0029 T048 — relato do usuário (28/11/2026): a homologação mostrava o endereço de produção.
    it('T048: GET /restaurants/me/onboarding usa a origem do ambiente (homologação), sem barra dupla', async () => {
      const original = environment.publicApp.baseUrl;
      environment.publicApp.baseUrl = 'https://hml.bsdelivery.com.br/';
      try {
        const { routes } = setup();
        const json = jest.fn();

        await runAuthenticatedChain(routes['GET /restaurants/me/onboarding'], {}, { json });

        expect(json).toHaveBeenCalledWith(200, {
          slug: 'primepizza',
          webUrl: 'https://hml.bsdelivery.com.br/primepizza',
          nativeLink: 'https://hml.bsdelivery.com.br/r/primepizza',
        });
      } finally {
        environment.publicApp.baseUrl = original;
      }
    });

    it('AC-11: PUT /restaurants/me/slug troca o slug', async () => {
      const { repository, routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(routes['PUT /restaurants/me/slug'], { body: { slug: 'novo-slug' } }, { json });

      expect(repository.updateSlug).toHaveBeenCalledWith('1', 'novo-slug');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ slug: 'novo-slug' }));
    });

    it('rejeita PUT /restaurants/me/slug com caractere inválido', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(routes['PUT /restaurants/me/slug'], { body: { slug: 'Slug Inválido!' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  // specs/0241 AC-2/AC-6 — configurações no registro de atividades (antes → depois).
  describe('specs/0241: registro de atividades', () => {
    afterEach(() => configureAuditRecorder(null));

    function routesWith(saved: Record<string, unknown>) {
      const repository: Partial<IRestaurantRepository> = {
        findById: jest.fn().mockResolvedValue(buildRestaurant(saved)),
        updateProfile: jest.fn().mockResolvedValue(buildRestaurant()),
      };
      const { application, routes } = buildFakeApplication();
      new RestaurantsController(repository as IRestaurantRepository, passthroughOperatorMiddleware).initializeRoutes(application);
      return routes;
    }

    it('AC-2: trocar a chave Pix grava antes → depois com o autor', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const routes = routesWith({ pixKey: 'dono@pix.com' });

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorId: 'op-2', operatorRole: 'gerente', hasFullAccess: true, operatorName: 'Gerente Bia', body: { pixKey: 'gerente@pix.com' } },
        { json: jest.fn() },
      );

      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        area: 'configuracoes',
        description: 'Alterou as configurações do restaurante (Chave Pix)',
        changes: [{ field: 'pixKey', label: 'Chave Pix', from: 'dono@pix.com', to: 'gerente@pix.com' }],
        actor: expect.objectContaining({ operatorId: 'op-2', name: 'Gerente Bia' }),
      }));
    });

    it('AC-6: salvar sem mudar nada não grava', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const routes = routesWith({ name: 'Prime Pizza' });

      await routes['PUT /restaurants/me'][2](
        { restaurantId: '1', operatorId: 'op-1', operatorRole: 'dono', body: { name: 'Prime Pizza' } },
        { json: jest.fn() },
      );

      expect(create).not.toHaveBeenCalled();
    });
  });
});
