import { PlatformController } from './platform.controller';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { IOrder } from '../../orders/domain/entities/order.entity';
import { DEFAULT_BILLING_SETTINGS, sumRevenueCents } from '../../billing/domain/billing';

type Handler = (req: unknown, res: unknown) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, Handler[]> = {};
  const register = (method: string) => (path: string, ...handlers: Handler[]) => {
    routes[`${method} ${path}`] = handlers;
  };
  const application = { get: register('GET'), patch: register('PATCH'), post: register('POST') };
  return { application: application as never, routes };
}

async function run(handlers: Handler[], req: unknown, res: unknown) {
  // Pula a checagem de Firebase (tem spec própria) e executa o middleware de admin + handler.
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

function buildRestaurant(overrides: Partial<IRestaurant> = {}): IRestaurant {
  return { id: 'r-1', name: 'Prime Pizza', slug: 'primepizza', ...overrides } as IRestaurant;
}

function delivered(total: number, createdAt = '2026-10-02T12:00:00Z'): IOrder {
  return { id: `o-${total}`, total, orderNumber: 1, status: 'entregue', createdAt: new Date(createdAt) } as unknown as IOrder;
}

function setup(options: { restaurants: IRestaurant[]; ordersByRestaurant?: Record<string, IOrder[]>; lastDelivered?: Record<string, Date | null> }) {
  const restaurantRepository = {
    listAll: jest.fn().mockResolvedValue(options.restaurants),
    // Achado de auditoria (2026-10-31) — só usado quando a requisição manda page/pageSize.
    listAllPage: jest.fn().mockResolvedValue({ items: options.restaurants, total: options.restaurants.length }),
    listAddressLocations: jest.fn().mockResolvedValue([]),
    findById: jest.fn().mockImplementation(async (id: string) => options.restaurants.find((r) => r.id === id) ?? null),
    updateBilling: jest.fn().mockImplementation(async (id: string, billing: unknown) => buildRestaurant({ id, billing: billing as IRestaurant['billing'] })),
    // specs/0362 REQ-3 — o PATCH .../billing grava só o bloqueio manual.
    setManualBlock: jest.fn().mockImplementation(async (id: string, manualBlock: IRestaurant['manualBlock']) => {
      const current = options.restaurants.find((r) => r.id === id);
      return current ? { ...current, manualBlock } : null;
    }),
  };
  const orderRepository = {
    findBillableByRestaurantBetween: jest.fn().mockImplementation(async (id: string) => options.ordersByRestaurant?.[id] ?? []),
    findLastDeliveredAt: jest.fn().mockImplementation(async (id: string) => options.lastDelivered?.[id] ?? null),
    // Achado crítico de auditoria pré-produção (31/10/2026) — "painel da plataforma: 1 query
    // completa por restaurante + soma em JS": `GET /platform/restaurants` usa as duas
    // agregações em lote abaixo (`buildRows`), não mais `findBillableByRestaurantBetween`/
    // `findLastDeliveredAt` por restaurante (que continuam acima, só pra `PATCH .../billing`,
    // que precisa de UM restaurante por chamada).
    getMonthlyRevenueCentsByRestaurant: jest.fn().mockImplementation(async () => {
      const map = new Map<string, number>();
      for (const [id, orders] of Object.entries(options.ordersByRestaurant ?? {})) map.set(id, sumRevenueCents(orders));
      return map;
    }),
    getLastDeliveredAtByRestaurant: jest.fn().mockImplementation(async () => {
      const map = new Map<string, Date>();
      for (const [id, date] of Object.entries(options.lastDelivered ?? {})) if (date) map.set(id, date);
      return map;
    }),
  };
  // specs/0113-parametrizacao-faixas-cobranca — sem configuração salva nestes testes: usa o default.
  const billingSettingsRepository = { get: jest.fn().mockResolvedValue(DEFAULT_BILLING_SETTINGS), update: jest.fn() };
  // specs/0175-cobranca-assinatura-asaas.
  const obligationRepository = {
    findById: jest.fn().mockResolvedValue(null),
    findByRestaurantId: jest.fn().mockResolvedValue([]),
    findOpenByRestaurantId: jest.fn().mockResolvedValue([]),
    // Achado de auditoria (2026-10-31) — "painel administrativo da plataforma (1 query por
    // restaurante cadastrado)": `GET /platform/billing/restaurants` usa a agregação em lote
    // abaixo (`buildBillingRows`), não mais `findOpenByRestaurantId` por restaurante.
    getOpenSummaryByRestaurant: jest.fn().mockResolvedValue(new Map()),
    findAnnualNotCancelled: jest.fn().mockResolvedValue([]),
    reopenForReissue: jest.fn(),
    cancelRefunded: jest.fn(),
    resolvePartialRefund: jest.fn().mockResolvedValue({ id: 'ob-1', status: 'paid' }),
    createRefundDifference: jest.fn().mockResolvedValue({ id: 'ob-diff', status: 'awaiting_issue' }),
  };
  const annualSubscriptionRepository = {
    findActiveByRestaurantId: jest.fn().mockResolvedValue(null),
    getActiveRestaurantIds: jest.fn().mockResolvedValue(new Set()),
    findByRestaurantId: jest.fn().mockResolvedValue([]),
    cancelRenewal: jest.fn().mockResolvedValue({ id: 'sub-1', renewalActive: false }),
  };
  const billingPayerRepository = { findByRestaurantId: jest.fn().mockResolvedValue(null) };
  const subscriptionEventRepository = { append: jest.fn().mockResolvedValue({ event: {}, wasAlreadyRecorded: false }), listByObligation: jest.fn().mockResolvedValue([]) };
  const pixAvailabilityExceptionRepository = { setAdminOverride: jest.fn().mockResolvedValue({ id: 'exc-1' }) };
  const platformBillingCycleService = { recomputeAndPersist: jest.fn().mockResolvedValue(undefined) };
  const obligationIssuanceService = { issuePending: jest.fn().mockResolvedValue(undefined) };
  const reconciliationService = { reconcile: jest.fn().mockResolvedValue(undefined) };
  const { application, routes } = buildFakeApplication();
  new PlatformController(
    restaurantRepository as never, orderRepository as never, (async () => undefined) as never, billingSettingsRepository as never,
    obligationRepository as never, annualSubscriptionRepository as never, billingPayerRepository as never, subscriptionEventRepository as never,
    pixAvailabilityExceptionRepository as never, platformBillingCycleService as never, obligationIssuanceService as never, reconciliationService as never,
  ).initializeRoutes(application);
  return {
    restaurantRepository, orderRepository, routes, obligationRepository, annualSubscriptionRepository, billingPayerRepository,
    subscriptionEventRepository, pixAvailabilityExceptionRepository, platformBillingCycleService, obligationIssuanceService, reconciliationService,
  };
}

describe('PlatformController (specs/0106)', () => {
  it('AC-2: lista todos os restaurantes com faturamento do mês, plano, status e último pedido', async () => {
    const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked' as const, cycle: 'monthly' as const };
    const { routes } = setup({
      restaurants: [buildRestaurant({ id: 'r-1', billing }), buildRestaurant({ id: 'r-2', name: 'Burger', slug: 'burger' })],
      ordersByRestaurant: { 'r-1': [delivered(1500), delivered(700)] },
      lastDelivered: { 'r-1': new Date('2026-10-02T12:00:00Z') },
    });
    const json = jest.fn();

    await run(routes['GET /platform/restaurants'], {}, { json });

    const rows = json.mock.calls[0][1];
    expect(rows[0]).toMatchObject({ id: 'r-1', tier: 'pro', status: 'blocked', blocked: true, revenueCents: 220000, lastDeliveredAt: '2026-10-02T12:00:00.000Z' });
    expect(rows[1]).toMatchObject({ id: 'r-2', tier: 'free', status: 'ok', blocked: false, revenueCents: 0, lastDeliveredAt: null });
  });

  // Achado crítico de auditoria pré-produção (31/10/2026) — "painel da plataforma: 1 query
  // completa por restaurante + soma em JS": independente de quantos restaurantes existam,
  // GET /platform/restaurants chama as agregações em lote EXATAMENTE uma vez cada (nunca por
  // restaurante) e nunca toca `findBillableByRestaurantBetween`/`findLastDeliveredAt`.
  it('achado de auditoria (2026-10-31): GET /platform/restaurants agrega faturamento/último pedido de TODOS os restaurantes num só round-trip cada (nunca 1 por restaurante)', async () => {
    const { orderRepository, routes } = setup({
      restaurants: [buildRestaurant({ id: 'r-1' }), buildRestaurant({ id: 'r-2', name: 'Burger', slug: 'burger' }), buildRestaurant({ id: 'r-3', name: 'Sushi', slug: 'sushi' })],
      ordersByRestaurant: { 'r-1': [delivered(1500)] },
      lastDelivered: { 'r-1': new Date('2026-10-02T12:00:00Z') },
    });
    const json = jest.fn();

    await run(routes['GET /platform/restaurants'], {}, { json });

    expect(orderRepository.getMonthlyRevenueCentsByRestaurant).toHaveBeenCalledTimes(1);
    expect(orderRepository.getLastDeliveredAtByRestaurant).toHaveBeenCalledTimes(1);
    expect(orderRepository.findBillableByRestaurantBetween).not.toHaveBeenCalled();
    expect(orderRepository.findLastDeliveredAt).not.toHaveBeenCalled();
    const rows = json.mock.calls[0][1];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ id: 'r-1', revenueCents: 150000, lastDeliveredAt: '2026-10-02T12:00:00.000Z' });
    expect(rows[2]).toMatchObject({ id: 'r-3', revenueCents: 0, lastDeliveredAt: null });
  });

  // Achado de auditoria pré-produção (31/10/2026) — "'Restaurantes da plataforma' não pagina
  // nem filtra", mesmo padrão de `/restaurants/me/products`.
  it('achado de auditoria (2026-10-31): com page/pageSize/search, pagina e filtra no servidor e manda o total real no header X-Total-Count', async () => {
    const { restaurantRepository, routes } = setup({
      restaurants: [buildRestaurant({ id: 'r-2', name: 'Burger', slug: 'burger' })],
    });
    restaurantRepository.listAllPage = jest.fn().mockResolvedValue({ items: [buildRestaurant({ id: 'r-2', name: 'Burger', slug: 'burger' })], total: 523 });
    const json = jest.fn();
    const header = jest.fn();

    await run(routes['GET /platform/restaurants'], { query: { page: '2', pageSize: '25', search: 'burg' } }, { json, header });

    expect(restaurantRepository.listAll).not.toHaveBeenCalled();
    expect(restaurantRepository.listAllPage).toHaveBeenCalledWith({ skip: 25, limit: 25 }, 'burg', undefined);
    expect(header).toHaveBeenCalledWith('X-Total-Count', '523');
    const rows = json.mock.calls[0][1];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'r-2' });
  });

  it('specs/0301 AC-2: states/cities (separados por vírgula) viram o filtro de endereço do listAllPage', async () => {
    const { restaurantRepository, routes } = setup({ restaurants: [] });
    const json = jest.fn();
    const header = jest.fn();

    await run(routes['GET /platform/restaurants'], { query: { page: '1', pageSize: '25', states: 'CE,Ceará', cities: 'Russas, russas' } }, { json, header });

    expect(restaurantRepository.listAllPage).toHaveBeenCalledWith({ skip: 0, limit: 25 }, undefined, { states: ['CE', 'Ceará'], cities: ['Russas', 'russas'] });
  });

  it('specs/0301 AC-3: GET /platform/restaurants/locations devolve os pares estado/cidade do repositório', async () => {
    const { restaurantRepository, routes } = setup({ restaurants: [] });
    restaurantRepository.listAddressLocations = jest.fn().mockResolvedValue([{ state: 'CE', city: 'Russas' }]);
    const json = jest.fn();

    await run(routes['GET /platform/restaurants/locations'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, [{ state: 'CE', city: 'Russas' }]);
  });

  it('achado de auditoria (2026-10-31): sem page/pageSize, GET continua devolvendo a lista inteira (sem header de total)', async () => {
    const { restaurantRepository, routes } = setup({ restaurants: [buildRestaurant()] });
    const json = jest.fn();
    const header = jest.fn();

    await run(routes['GET /platform/restaurants'], { query: {} }, { json, header });

    expect(restaurantRepository.listAll).toHaveBeenCalledTimes(1);
    expect(restaurantRepository.listAllPage).not.toHaveBeenCalled();
    expect(header).not.toHaveBeenCalled();
  });

  // specs/0362 REQ-3 — bloquear grava `manualBlock` (com quem e motivo) e NUNCA mexe em `billing`.
  it('0362 AC-1: bloquear grava o bloqueio manual com autor e motivo, sem tocar na cobrança', async () => {
    const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: true, notifiedTierUpgrade: false, status: 'ok' as const, cycle: 'annual' as const };
    const { restaurantRepository, routes } = setup({ restaurants: [buildRestaurant({ billing })] });
    const json = jest.fn();

    await run(
      routes['PATCH /platform/restaurants/:id/billing'],
      { params: { id: 'r-1' }, body: { status: 'blocked', reason: '  cadastro falso  ' }, user: { email: 'admin@x.com' } },
      { json },
    );

    expect(restaurantRepository.setManualBlock).toHaveBeenCalledWith('r-1', { blockedAt: expect.any(Date), blockedBy: 'admin@x.com', reason: 'cadastro falso' });
    expect(restaurantRepository.updateBilling).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ blocked: true, billingBlocked: false, manualBlock: expect.objectContaining({ blockedBy: 'admin@x.com', reason: 'cadastro falso' }) }));
  });

  it('0362 AC-2/AC-3: desbloquear apaga só o bloqueio manual; loja com dívida continua bloqueada (billingBlocked)', async () => {
    const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked' as const, cycle: 'monthly' as const };
    const manualBlock = { blockedAt: new Date('2026-12-21T12:00:00Z'), blockedBy: 'admin@x.com' };
    const { restaurantRepository, routes } = setup({ restaurants: [buildRestaurant({ billing, manualBlock })] });
    const json = jest.fn();

    await run(routes['PATCH /platform/restaurants/:id/billing'], { params: { id: 'r-1' }, body: { status: 'ok' } }, { json });

    expect(restaurantRepository.setManualBlock).toHaveBeenCalledWith('r-1', null);
    expect(restaurantRepository.updateBilling).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ manualBlock: null, billingBlocked: true, blocked: true }));
  });

  it('0362 AC-5: a linha separa o bloqueio manual do bloqueio por cobrança', async () => {
    const manualBlock = { blockedAt: new Date('2026-12-21T12:00:00Z'), blockedBy: 'admin@x.com', reason: 'teste' };
    const { routes } = setup({ restaurants: [buildRestaurant({ manualBlock })] });
    const json = jest.fn();

    await run(routes['GET /platform/restaurants'], { query: {} }, { json, header: jest.fn() });

    expect(json).toHaveBeenCalledWith(200, [
      expect.objectContaining({ blocked: true, billingBlocked: false, manualBlock: { blockedAt: '2026-12-21T12:00:00.000Z', blockedBy: 'admin@x.com', reason: 'teste' } }),
    ]);
  });

  // specs/0175-cobranca-assinatura-asaas REQ-17/"Relação com regras anteriores" — `cycle` saiu
  // deste PATCH de propósito (anual só existe via contratação real, `PlatformBillingController`);
  // `{ cycle: 'annual' }` sozinho (sem `status`) agora é rejeitado — `cycle` é silenciosamente
  // ignorado pelo schema (campo desconhecido) e `status`, agora obrigatório, está ausente.
  it('REQ-17: "cycle" não é mais aceito por este PATCH — corpo só com cycle é rejeitado (status ausente)', async () => {
    const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked' as const, cycle: 'monthly' as const };
    const { restaurantRepository, routes } = setup({ restaurants: [buildRestaurant({ billing })] });

    await expect(
      run(routes['PATCH /platform/restaurants/:id/billing'], { params: { id: 'r-1' }, body: { cycle: 'annual' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(restaurantRepository.setManualBlock).not.toHaveBeenCalled();
  });

  it('corpo vazio ou com valor inválido é recusado sem gravar', async () => {
    const { restaurantRepository, routes } = setup({ restaurants: [buildRestaurant()] });

    await expect(run(routes['PATCH /platform/restaurants/:id/billing'], { params: { id: 'r-1' }, body: {} }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
    await expect(run(routes['PATCH /platform/restaurants/:id/billing'], { params: { id: 'r-1' }, body: { status: 'talvez' } }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
    expect(restaurantRepository.setManualBlock).not.toHaveBeenCalled();
  });

  it('restaurante inexistente recebe 404', async () => {
    const { restaurantRepository, routes } = setup({ restaurants: [] });

    await expect(run(routes['PATCH /platform/restaurants/:id/billing'], { params: { id: 'x' }, body: { status: 'ok' } }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 404 });
    expect(restaurantRepository.setManualBlock).not.toHaveBeenCalled();
  });

  // specs/0175-cobranca-assinatura-asaas.
  describe('visão administrativa da assinatura (REQ-31/REQ-32)', () => {
    it('REQ-31: GET /platform/billing/restaurants mostra dívida em aberto e pendência técnica', async () => {
      const { routes, obligationRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      obligationRepository.getOpenSummaryByRestaurant.mockResolvedValue(
        new Map([['r-1', { openObligationsCount: 2, totalDueCents: 15980, hasPendingTechnicalIssue: true }]]),
      );
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants'], {}, { json });

      expect(json).toHaveBeenCalledWith(200, [
        expect.objectContaining({ id: 'r-1', openObligationsCount: 2, totalDueCents: 15980, hasPendingTechnicalIssue: true }),
      ]);
    });

    // Achado de auditoria pré-produção (31/10/2026) — "painel administrativo da plataforma (1
    // query por restaurante cadastrado)": independente de quantos restaurantes existam,
    // GET /platform/billing/restaurants chama as agregações em lote EXATAMENTE uma vez cada
    // (nunca por restaurante) e nunca toca `findOpenByRestaurantId`/`findActiveByRestaurantId`.
    it('achado de auditoria (2026-10-31): GET /platform/billing/restaurants agrega dívida/pendência de TODOS os restaurantes num só round-trip cada', async () => {
      const { routes, obligationRepository, annualSubscriptionRepository } = setup({
        restaurants: [buildRestaurant({ id: 'r-1' }), buildRestaurant({ id: 'r-2', name: 'Burger', slug: 'burger' })],
      });
      obligationRepository.getOpenSummaryByRestaurant.mockResolvedValue(
        new Map([['r-1', { openObligationsCount: 1, totalDueCents: 5000, hasPendingTechnicalIssue: false }]]),
      );
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants'], {}, { json });

      expect(obligationRepository.getOpenSummaryByRestaurant).toHaveBeenCalledTimes(1);
      expect(annualSubscriptionRepository.getActiveRestaurantIds).toHaveBeenCalledTimes(1);
      expect(obligationRepository.findOpenByRestaurantId).not.toHaveBeenCalled();
      expect(annualSubscriptionRepository.findActiveByRestaurantId).not.toHaveBeenCalled();
      const rows = json.mock.calls[0][1];
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ id: 'r-1', totalDueCents: 5000 });
      expect(rows[1]).toMatchObject({ id: 'r-2', totalDueCents: 0, openObligationsCount: 0, hasPendingTechnicalIssue: false });
    });

    it('REQ-34/AC-25: cycle "annual" legado sem IAnnualSubscription aparece como pendência (hasLegacyAnnualConflict)', async () => {
      const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'ok' as const, cycle: 'annual' as const };
      const { routes } = setup({ restaurants: [buildRestaurant({ billing })] });
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants'], {}, { json });

      expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ hasLegacyAnnualConflict: true })]);
    });

    it('REQ-32: GET /platform/billing/restaurants/:id devolve histórico de obligations com seus eventos', async () => {
      const { routes, obligationRepository, subscriptionEventRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      obligationRepository.findByRestaurantId.mockResolvedValue([{ id: 'ob-1', status: 'paid' }]);
      subscriptionEventRepository.listByObligation.mockResolvedValue([{ id: 'ev-1', type: 'webhook_received' }]);
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants/:id'], { params: { id: 'r-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
        obligations: [expect.objectContaining({ id: 'ob-1', events: [{ id: 'ev-1', type: 'webhook_received' }] })],
      }));
    });

    it('GET /platform/billing/restaurants/:id de restaurante inexistente é 404', async () => {
      const { routes } = setup({ restaurants: [] });

      await expect(run(routes['GET /platform/billing/restaurants/:id'], { params: { id: 'x' } }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 404 });
    });

    it('REQ-32: POST .../reprocess emite pendentes, reconcilia e recalcula o acesso, escopado ao restaurante', async () => {
      const { routes, obligationIssuanceService, reconciliationService, platformBillingCycleService } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      const json = jest.fn();

      await run(routes['POST /platform/billing/restaurants/:id/reprocess'], { params: { id: 'r-1' } }, { json });

      expect(obligationIssuanceService.issuePending).toHaveBeenCalledWith(expect.any(Date), 'r-1');
      expect(reconciliationService.reconcile).toHaveBeenCalledWith(expect.any(Date), { restaurantId: 'r-1' });
      expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
      expect(json).toHaveBeenCalledWith(200, { reprocessed: true });
    });

    it('REQ-32: POST /platform/billing/exceptions grava a exceção auditada (motivo/autoria) e recalcula o acesso', async () => {
      const { routes, obligationRepository, pixAvailabilityExceptionRepository, subscriptionEventRepository, platformBillingCycleService } = setup({ restaurants: [buildRestaurant()] });
      obligationRepository.findById.mockResolvedValue({ id: 'ob-1', restaurantId: 'r-1' });
      const json = jest.fn();
      const req = { body: { obligationId: 'ob-1', reason: 'Falha reconhecida da plataforma', graceDeadline: '2026-11-15T03:00:00.000Z' }, user: { email: 'admin@bsdelivery.com.br' } };

      await run(routes['POST /platform/billing/exceptions'], req, { json });

      expect(pixAvailabilityExceptionRepository.setAdminOverride).toHaveBeenCalledWith('ob-1', new Date('2026-11-15T03:00:00.000Z'), expect.any(Date));
      expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({
        obligationId: 'ob-1', type: 'manual_exception', actor: 'admin@bsdelivery.com.br',
        payload: { reason: 'Falha reconhecida da plataforma', graceDeadline: '2026-11-15T03:00:00.000Z' },
      }));
      expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
    });

    describe('specs/0175 REQ-23 (opção C) — POST /platform/billing/obligations/:id/refund-decision', () => {
      const R = 'POST /platform/billing/obligations/:id/refund-decision';
      const admin = { email: 'admin@bsdelivery.com.br' };
      const refunded = (overrides: Record<string, unknown> = {}) => ({
        id: 'ob-1', restaurantId: 'r-1', status: 'refunded', asaasChargeId: 'pay_estornado',
        dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), ...overrides,
      });

      it('AC-17b: "Cobrar de novo" reabre a fatura, audita com autoria, emite o Pix novo na hora e recalcula o acesso', async () => {
        const { routes, obligationRepository, subscriptionEventRepository, obligationIssuanceService, platformBillingCycleService, pixAvailabilityExceptionRepository } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValueOnce(refunded()).mockResolvedValueOnce({ id: 'ob-1', status: 'pending', asaasChargeId: 'pay_novo' });
        obligationRepository.reopenForReissue.mockResolvedValue({ id: 'ob-1', status: 'awaiting_issue' });
        const json = jest.fn();

        await run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_again', reason: 'estorno por engano' }, user: admin }, { json });

        expect(obligationRepository.reopenForReissue).toHaveBeenCalledWith('ob-1');
        expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({
          obligationId: 'ob-1', type: 'refund_decision', actor: 'admin@bsdelivery.com.br',
          payload: { decision: 'charge_again', reason: 'estorno por engano', refundedChargeId: 'pay_estornado' },
        }));
        expect(obligationIssuanceService.issuePending).toHaveBeenCalledWith(expect.any(Date), 'r-1');
        expect(pixAvailabilityExceptionRepository.setAdminOverride).not.toHaveBeenCalled(); // ainda no prazo
        expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
        expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pending', asaasChargeId: 'pay_novo' }));
      });

      it('AC-17b: "Cobrar de novo" de fatura já vencida dá 3 dias de carência antes de emitir (nunca bloqueia sem Pix)', async () => {
        const { routes, obligationRepository, pixAvailabilityExceptionRepository, obligationIssuanceService } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(refunded({ dueDate: new Date('2026-01-10T03:00:00Z') }));
        obligationRepository.reopenForReissue.mockResolvedValue({ id: 'ob-1', status: 'awaiting_issue' });

        await run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_again' }, user: admin }, { json: jest.fn() });

        expect(pixAvailabilityExceptionRepository.setAdminOverride).toHaveBeenCalledWith('ob-1', expect.any(Date), expect.any(Date));
        const graceDeadline = pixAvailabilityExceptionRepository.setAdminOverride.mock.calls[0][1] as Date;
        expect(graceDeadline.getTime()).toBeGreaterThan(Date.now() + 2 * 24 * 60 * 60 * 1000);
        expect(pixAvailabilityExceptionRepository.setAdminOverride.mock.invocationCallOrder[0]).toBeLessThan(obligationIssuanceService.issuePending.mock.invocationCallOrder[0]);
      });

      it('AC-17b: "Perdoar" cancela a fatura, audita e não emite nada', async () => {
        const { routes, obligationRepository, subscriptionEventRepository, obligationIssuanceService } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(refunded());
        obligationRepository.cancelRefunded.mockResolvedValue({ id: 'ob-1', status: 'cancelled' });

        await run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() });

        expect(obligationRepository.cancelRefunded).toHaveBeenCalledWith('ob-1');
        expect(obligationRepository.reopenForReissue).not.toHaveBeenCalled();
        expect(obligationIssuanceService.issuePending).not.toHaveBeenCalled();
        expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({ type: 'refund_decision', payload: expect.objectContaining({ decision: 'forgive' }) }));
      });

      // specs/0175 T055 — achado na homologação (28/11/2026, hamburgueria).
      it('T055: perdoar o único ano anual encerra a assinatura (sem renovação de um ano nunca pago)', async () => {
        const { routes, obligationRepository, annualSubscriptionRepository } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(refunded({ kind: 'annual-initial' }));
        obligationRepository.cancelRefunded.mockResolvedValue({ id: 'ob-1', status: 'cancelled' });
        obligationRepository.findByRestaurantId.mockResolvedValue([{ id: 'ob-1', restaurantId: 'r-1', kind: 'annual-initial', status: 'cancelled', tier: 'pro' }]);
        annualSubscriptionRepository.findActiveByRestaurantId.mockResolvedValue({ id: 'sub-1', restaurantId: 'r-1', renewalActive: true });

        await run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() });

        expect(annualSubscriptionRepository.cancelRenewal).toHaveBeenCalledWith('sub-1', expect.any(Date), 'admin@bsdelivery.com.br');
      });

      it('T055: perdoar com outro ano anual PAGO em vigor, ou uma fatura mensal, não mexe na assinatura', async () => {
        const paidYear = { id: 'ob-0', restaurantId: 'r-1', kind: 'annual-initial', status: 'paid', tier: 'pro', coveragePeriod: { start: new Date(), end: new Date(Date.now() + 100 * 86_400_000) } };
        const withPaidYear = setup({ restaurants: [buildRestaurant()] });
        withPaidYear.obligationRepository.findById.mockResolvedValue(refunded({ kind: 'annual-renewal' }));
        withPaidYear.obligationRepository.cancelRefunded.mockResolvedValue({ id: 'ob-1', status: 'cancelled' });
        withPaidYear.obligationRepository.findByRestaurantId.mockResolvedValue([paidYear]);
        withPaidYear.annualSubscriptionRepository.findActiveByRestaurantId.mockResolvedValue({ id: 'sub-1', renewalActive: true });
        await run(withPaidYear.routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() });
        expect(withPaidYear.annualSubscriptionRepository.cancelRenewal).not.toHaveBeenCalled();

        const monthly = setup({ restaurants: [buildRestaurant()] });
        monthly.obligationRepository.findById.mockResolvedValue(refunded({ kind: 'monthly' }));
        monthly.obligationRepository.cancelRefunded.mockResolvedValue({ id: 'ob-1', status: 'cancelled' });
        monthly.annualSubscriptionRepository.findActiveByRestaurantId.mockResolvedValue({ id: 'sub-1', renewalActive: true });
        await run(monthly.routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() });
        expect(monthly.annualSubscriptionRepository.cancelRenewal).not.toHaveBeenCalled();
      });

      // specs/0175 T058 (opção B) — estorno PARCIAL.
      const partial = (overrides: Record<string, unknown> = {}) => refunded({
        status: 'partially_refunded', kind: 'annual-initial', tier: 'pro', settingsVersionId: 'v1', amountCents: 79900, partialRefundCents: 10000, ...overrides,
      });

      it('T058: "Cobrar a diferença" resolve o estorno parcial, cria a fatura da diferença (R$ 100) e emite o Pix na hora', async () => {
        const { routes, obligationRepository, obligationIssuanceService, subscriptionEventRepository, platformBillingCycleService } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(partial());

        await run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_difference' }, user: admin }, { json: jest.fn() });

        expect(obligationRepository.resolvePartialRefund).toHaveBeenCalledWith('ob-1');
        expect(obligationRepository.createRefundDifference).toHaveBeenCalledWith(expect.objectContaining({
          restaurantId: 'r-1', originObligationId: 'ob-1', amountCents: 10000, tier: 'pro', settingsVersionId: 'v1', dueDate: expect.any(Date),
        }));
        expect(obligationIssuanceService.issuePending).toHaveBeenCalledWith(expect.any(Date), 'r-1');
        expect(subscriptionEventRepository.append).toHaveBeenCalledWith(expect.objectContaining({ type: 'refund_decision', payload: expect.objectContaining({ decision: 'charge_difference', differenceCents: 10000 }) }));
        expect(platformBillingCycleService.recomputeAndPersist).toHaveBeenCalledWith('r-1', expect.any(Date));
      });

      it('T058: "Ciente" resolve sem criar cobrança; só a diferença ainda não decidida é cobrada numa 2ª vez', async () => {
        const ack = setup({ restaurants: [buildRestaurant()] });
        ack.obligationRepository.findById.mockResolvedValue(partial());
        await run(ack.routes[R], { params: { id: 'ob-1' }, body: { decision: 'acknowledge' }, user: admin }, { json: jest.fn() });
        expect(ack.obligationRepository.resolvePartialRefund).toHaveBeenCalledWith('ob-1');
        expect(ack.obligationRepository.createRefundDifference).not.toHaveBeenCalled();
        expect(ack.obligationIssuanceService.issuePending).not.toHaveBeenCalled();

        const second = setup({ restaurants: [buildRestaurant()] });
        second.obligationRepository.findById.mockResolvedValue(partial({ partialRefundCents: 15000, partialRefundAcknowledgedCents: 10000 }));
        await run(second.routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_difference' }, user: admin }, { json: jest.fn() });
        expect(second.obligationRepository.createRefundDifference).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 5000 }));
      });

      it('T058: decisões trocadas são recusadas (409) — parcial só aceita diferença/ciente; total só cobrar de novo/perdoar', async () => {
        const p = setup({ restaurants: [buildRestaurant()] });
        p.obligationRepository.findById.mockResolvedValue(partial());
        await expect(run(p.routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
        expect(p.obligationRepository.resolvePartialRefund).not.toHaveBeenCalled();

        const t = setup({ restaurants: [buildRestaurant()] });
        t.obligationRepository.findById.mockResolvedValue(refunded());
        await expect(run(t.routes[R], { params: { id: 'ob-1' }, body: { decision: 'acknowledge' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
        expect(t.obligationRepository.cancelRefunded).not.toHaveBeenCalled();
      });

      it('T058: decisão concorrente sobre o estorno parcial é 409, sem auditar nem cobrar', async () => {
        const { routes, obligationRepository, subscriptionEventRepository } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(partial());
        obligationRepository.resolvePartialRefund.mockResolvedValue(null);

        await expect(run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_difference' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
        expect(subscriptionEventRepository.append).not.toHaveBeenCalled();
        expect(obligationRepository.createRefundDifference).not.toHaveBeenCalled();
      });

      it('AC-17b: decisão sobre fatura que não está estornada é recusada (409)', async () => {
        const { routes, obligationRepository } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(refunded({ status: 'paid' }));

        await expect(run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
        expect(obligationRepository.cancelRefunded).not.toHaveBeenCalled();
      });

      it('AC-17b: decisão concorrente (a fatura mudou entre a leitura e a gravação) é 409, sem auditar nem emitir', async () => {
        const { routes, obligationRepository, subscriptionEventRepository, obligationIssuanceService } = setup({ restaurants: [buildRestaurant()] });
        obligationRepository.findById.mockResolvedValue(refunded());
        obligationRepository.reopenForReissue.mockResolvedValue(null);

        await expect(run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'charge_again' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
        expect(subscriptionEventRepository.append).not.toHaveBeenCalled();
        expect(obligationIssuanceService.issuePending).not.toHaveBeenCalled();
      });

      it('decisão inválida é 400; fatura inexistente é 404', async () => {
        const { routes } = setup({ restaurants: [] });
        await expect(run(routes[R], { params: { id: 'ob-1' }, body: { decision: 'talvez' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
        await expect(run(routes[R], { params: { id: 'x' }, body: { decision: 'forgive' }, user: admin }, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it('POST /platform/billing/exceptions com obligationId inexistente é 404', async () => {
      const { routes } = setup({ restaurants: [] });
      const req = { body: { obligationId: 'ob-inexistente', reason: 'x', graceDeadline: '2026-11-15T03:00:00.000Z' }, user: { email: 'admin@bsdelivery.com.br' } };

      await expect(run(routes['POST /platform/billing/exceptions'], req, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 404 });
    });

    it('POST /platform/billing/exceptions sem motivo é rejeitado (400)', async () => {
      const { routes } = setup({ restaurants: [] });
      const req = { body: { obligationId: 'ob-1', reason: '', graceDeadline: '2026-11-15T03:00:00.000Z' }, user: { email: 'admin@bsdelivery.com.br' } };

      await expect(run(routes['POST /platform/billing/exceptions'], req, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  // specs/0175 T053 — achado na homologação (28/11/2026): Plano/Ciclo/Dívida da lista não batiam com a
  // situação real do anual.
  describe('specs/0175 T053 — situação anual na lista da plataforma', () => {
    const paidAnnual = (restaurantId: string, overrides: Record<string, unknown> = {}) => ({
      id: `ob-${restaurantId}`, restaurantId, kind: 'annual-initial', tier: 'pro', status: 'paid', amountCents: 79900,
      coveragePeriod: { start: new Date('2026-11-27T03:00:00Z'), end: new Date(Date.now() + 300 * 86_400_000) }, ...overrides,
    });

    it('anual pago → cycle annual/active com a faixa; contratado sem pagar → mensal/awaiting_payment; sem anual → none', async () => {
      const { routes, obligationRepository } = setup({
        restaurants: [buildRestaurant({ id: 'pago' }), buildRestaurant({ id: 'apagar', slug: 'b' }), buildRestaurant({ id: 'mensal', slug: 'c' })],
      });
      obligationRepository.findAnnualNotCancelled.mockResolvedValue([paidAnnual('pago'), paidAnnual('apagar', { status: 'issue_failed', coveragePeriod: undefined })]);
      const json = jest.fn();

      await run(routes['GET /platform/restaurants'], {}, { json });

      const rows = json.mock.calls[0][1];
      expect(rows[0]).toMatchObject({ id: 'pago', cycle: 'annual', annualStatus: 'active', annualTier: 'pro' });
      expect(rows[1]).toMatchObject({ id: 'apagar', cycle: 'monthly', annualStatus: 'awaiting_payment', annualTier: 'pro' });
      expect(rows[2]).toMatchObject({ id: 'mensal', cycle: 'monthly', annualStatus: 'none' });
      expect(rows[2].annualTier).toBeUndefined();
    });

    it('renovação cancelada com o ano pago em vigor continua anual (antes voltava a "Mensal")', async () => {
      const { routes, obligationRepository, annualSubscriptionRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      annualSubscriptionRepository.getActiveRestaurantIds.mockResolvedValue(new Set());
      obligationRepository.findAnnualNotCancelled.mockResolvedValue([paidAnnual('r-1')]);
      const json = jest.fn();

      await run(routes['GET /platform/restaurants'], {}, { json });

      expect(json.mock.calls[0][1][0]).toMatchObject({ cycle: 'annual', annualStatus: 'active' });
    });

    it('lista de cobrança separa o vencido do total em aberto e não acusa conflito legado com o ano pago', async () => {
      const billing = { referenceMonth: '2026-11', currentTier: 'free' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'ok' as const, cycle: 'annual' as const };
      const { routes, obligationRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1', billing })] });
      obligationRepository.getOpenSummaryByRestaurant.mockResolvedValue(
        new Map([['r-1', { openObligationsCount: 2, totalDueCents: 87890, overdueCents: 7990, hasPendingTechnicalIssue: false }]]),
      );
      obligationRepository.findAnnualNotCancelled.mockResolvedValue([paidAnnual('r-1')]);
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants'], {}, { json });

      expect(json).toHaveBeenCalledWith(200, [
        expect.objectContaining({ totalDueCents: 87890, overdueCents: 7990, cycle: 'annual', annualStatus: 'active', hasLegacyAnnualConflict: false }),
      ]);
    });

    it('T055: detalhe devolve a situação anual (ano pago em vigor → active + fim; sem ano pago → none)', async () => {
      const { routes, obligationRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      obligationRepository.findByRestaurantId.mockResolvedValue([paidAnnual('r-1')]);
      const json = jest.fn();
      await run(routes['GET /platform/billing/restaurants/:id'], { params: { id: 'r-1' } }, { json });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ annualStatus: 'active', annualCoverageEnd: expect.any(Date) }));

      obligationRepository.findByRestaurantId.mockResolvedValue([paidAnnual('r-1', { status: 'cancelled' })]);
      const json2 = jest.fn();
      await run(routes['GET /platform/billing/restaurants/:id'], { params: { id: 'r-1' } }, { json: json2 });
      expect(json2).toHaveBeenCalledWith(200, expect.objectContaining({ annualStatus: 'none', annualCoverageEnd: null }));
    });

    it('detalhe devolve a assinatura com a renovação cancelada', async () => {
      const { routes, annualSubscriptionRepository } = setup({ restaurants: [buildRestaurant({ id: 'r-1' })] });
      const cancelled = { id: 'sub-1', restaurantId: 'r-1', renewalActive: false };
      annualSubscriptionRepository.findByRestaurantId.mockResolvedValue([cancelled]);
      const json = jest.fn();

      await run(routes['GET /platform/billing/restaurants/:id'], { params: { id: 'r-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ annualSubscription: cancelled }));
    });
  });
});
