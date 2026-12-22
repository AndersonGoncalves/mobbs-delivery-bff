import type { Request, Response, Server } from 'restify';

import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IReseller } from '../domain/entities/reseller.entity';
import { IResellerClient } from '../domain/entities/reseller-client.entity';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerCommissionRepository } from '../domain/repositories/reseller-commission.repository.interface';
import { PlatformResellersController } from './platform-resellers.controller';
import type { IResellerSupportAgreement } from '../domain/entities/reseller-support-agreement.entity';
import type { IResellerAuditEvent, IResellerAuditEventRepository } from '../domain/entities/reseller-audit-event.entity';
import type { IResellerSupportAgreementRepository } from '../domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportService } from '../domain/services/reseller-support.service';

type RouteHandler = (req: Request, res: Response) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), post: register('POST'), patch: register('PATCH'), put: register('PUT'), del: register('DELETE') };
  return { application: application as unknown as Server, routes };
}

// Pula `firebaseAuthMiddleware` + `platformAdminMiddleware`.
async function runChain(handlers: RouteHandler[], req: Partial<Request>, res: Partial<Response>): Promise<void> {
  for (const handler of handlers.slice(2)) {
    await handler(req as Request, res as Response);
  }
}

function buildReseller(overrides: Partial<IReseller> = {}): IReseller {
  return { id: 'reseller-1', name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '11999999999', code: 'ABC123', isActive: true, createdAt: new Date('2026-10-01'), ...overrides };
}

function buildClient(overrides: Partial<IResellerClient> = {}): IResellerClient {
  return { id: 'client-1', resellerId: 'reseller-1', restaurantId: 'r-1', origin: 'link', createdAt: new Date('2026-10-03'), ...overrides };
}

describe('PlatformResellersController (specs/0189-painel-revenda)', () => {
  function setup(overrides: {
    reseller?: Partial<IResellerRepository>;
    prospect?: Partial<IResellerProspectRepository>;
    client?: Partial<IResellerClientRepository>;
    restaurant?: Partial<IRestaurantRepository>;
    commission?: Partial<IResellerCommissionRepository>;
  } = {}) {
    const resellerRepository = {
      listAll: jest.fn().mockResolvedValue([buildReseller()]),
      findById: jest.fn().mockResolvedValue(buildReseller()),
      findByCode: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(buildReseller()),
      setActive: jest.fn().mockResolvedValue(buildReseller({ isActive: false })),
      ...overrides.reseller,
    } as unknown as IResellerRepository;
    const prospectRepository = { listByReseller: jest.fn().mockResolvedValue([]), ...overrides.prospect } as unknown as IResellerProspectRepository;
    const clientRepository = {
      listByReseller: jest.fn().mockResolvedValue([]),
      countByReseller: jest.fn().mockResolvedValue(0),
      ...overrides.client,
    } as unknown as IResellerClientRepository;
    const restaurantRepository = { findById: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria do João' }), ...overrides.restaurant } as unknown as IRestaurantRepository;
    const commissionRepository = {
      listByReseller: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue(null),
      markPaid: jest.fn(),
      ...overrides.commission,
    } as unknown as IResellerCommissionRepository;
    // specs/0309 — vínculos, percentual e auditoria em memória, com o serviço real.
    const agreements: IResellerSupportAgreement[] = [];
    const auditEvents: IResellerAuditEvent[] = [];
    let supportRateBps = 4000;
    const supportAgreementRepository: IResellerSupportAgreementRepository = {
      create: async (input) => { const a = { id: `ag-${agreements.length + 1}`, ...input }; agreements.push(a); return a; },
      findActiveByRestaurant: async (restaurantId) => agreements.find((a) => a.restaurantId === restaurantId && !a.endedAt) ?? null,
      findCoveringDate: async () => null,
      listByReseller: async (resellerId) => agreements.filter((a) => a.resellerId === resellerId),
      listActiveByReseller: async (resellerId) => agreements.filter((a) => a.resellerId === resellerId && !a.endedAt),
      end: async (id, input) => {
        const a = agreements.find((x) => x.id === id && !x.endedAt);
        if (!a) return null;
        Object.assign(a, input);
        return a;
      },
    };
    const programSettingsRepository = {
      get: async () => ({ supportRateBps }),
      update: async (settings: { supportRateBps: number }) => { supportRateBps = settings.supportRateBps; return settings; },
    };
    const auditRepository: IResellerAuditEventRepository = {
      create: async (input) => { const e = { id: `ev-${auditEvents.length + 1}`, ...input }; auditEvents.push(e); return e; },
      listByReseller: async (resellerId) => auditEvents.filter((e) => e.resellerId === resellerId || e.action === 'program_rate_changed').reverse(),
    };
    const supportService = new ResellerSupportService({
      resellerRepository, resellerClientRepository: clientRepository, supportAgreementRepository, programSettingsRepository, auditRepository,
    });
    const { application, routes } = buildFakeApplication();
    new PlatformResellersController(
      resellerRepository, prospectRepository, clientRepository, restaurantRepository, commissionRepository, jest.fn(),
      supportAgreementRepository, supportService, programSettingsRepository, auditRepository,
    ).initializeRoutes(application);
    return { resellerRepository, prospectRepository, clientRepository, restaurantRepository, commissionRepository, routes, agreements, auditEvents };
  }

  // AC-8/REQ-13.
  it('AC-8: GET /platform/resellers devolve nome/e-mail/status/contagens de cada revendedor', async () => {
    const { routes } = setup({
      prospect: { listByReseller: jest.fn().mockResolvedValue([{}, {}]) },
      client: { countByReseller: jest.fn().mockResolvedValue(3) },
    });
    const json = jest.fn();

    await runChain(routes['GET /platform/resellers'], {}, { json });

    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({
      name: 'Ana Revendedora', email: 'ana@revenda.com', isActive: true, prospectsCount: 2, clientsCount: 3,
    })]);
  });

  // AC-1/REQ-2.
  it('AC-1: POST /platform/resellers cria o revendedor com um código único gerado', async () => {
    const { resellerRepository, routes } = setup();
    const json = jest.fn();

    await runChain(
      routes['POST /platform/resellers'],
      { body: { name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '11999999999' } },
      { json },
    );

    expect(resellerRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '11999999999', code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{6}$/),
    }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ name: 'Ana Revendedora' }));
  });

  // AC-8/REQ-14.
  it('AC-8: GET /platform/resellers/:id devolve o revendedor, os prospects e os clientes efetivados completos', async () => {
    const { routes } = setup({ client: { listByReseller: jest.fn().mockResolvedValue([buildClient()]) } });
    const json = jest.fn();

    await runChain(routes['GET /platform/resellers/:id'], { params: { id: 'reseller-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      reseller: expect.objectContaining({ id: 'reseller-1' }),
      clients: [expect.objectContaining({ restaurantId: 'r-1', restaurantName: 'Pizzaria do João' })],
    }));
  });

  // AC-9/REQ-16.
  describe('specs/0361 REQ-19 — aprovação do autocadastro', () => {
    it('a lista mostra a situação; cadastro antigo sem o campo aparece aprovado', async () => {
      const { routes } = setup({ reseller: { listAll: jest.fn().mockResolvedValue([buildReseller({ approvalStatus: 'pendente' }), buildReseller({ id: 'r-2' })]) } });
      const json = jest.fn();
      await runChain(routes['GET /platform/resellers'], {}, { json });
      expect(json.mock.calls[0][1].map((row: { approvalStatus: string }) => row.approvalStatus)).toEqual(['pendente', 'aprovado']);
    });

    it.each([['aprovar', 'aprovado'], ['recusar', 'recusado']])('%s grava a decisão com o e-mail do admin', async (decision, status) => {
      const setApproval = jest.fn().mockResolvedValue(buildReseller({ approvalStatus: status as 'aprovado' }));
      const { routes } = setup({ reseller: { setApproval } });
      const json = jest.fn();
      await runChain(routes['PATCH /platform/resellers/:id/approval'], { params: { id: 'reseller-1' }, body: { decision }, user: { uid: 'adm', email: 'admin@bs.com' } } as unknown as Partial<Request>, { json });
      expect(setApproval).toHaveBeenCalledWith('reseller-1', status, 'admin@bs.com', expect.any(Date));
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ approvalStatus: status }));
    });

    it('decisão inválida → 400; revendedor inexistente → 404', async () => {
      const { routes } = setup({ reseller: { setApproval: jest.fn().mockResolvedValue(null) } });
      const req = (decision: string) => ({ params: { id: 'x' }, body: { decision }, user: { uid: 'adm', email: 'admin@bs.com' } }) as unknown as Partial<Request>;
      await expect(runChain(routes['PATCH /platform/resellers/:id/approval'], req('talvez'), { json: jest.fn() })).rejects.toMatchObject({ statusCode: 400 });
      await expect(runChain(routes['PATCH /platform/resellers/:id/approval'], req('aprovar'), { json: jest.fn() })).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it('AC-9: PATCH /platform/resellers/:id/active inativa o revendedor', async () => {
    const { resellerRepository, routes } = setup();
    const json = jest.fn();

    await runChain(routes['PATCH /platform/resellers/:id/active'], { params: { id: 'reseller-1' }, body: { isActive: false } }, { json });

    expect(resellerRepository.setActive).toHaveBeenCalledWith('reseller-1', false);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ isActive: false }));
  });

  // specs/0205-comissao-revendedor REQ-13.
  it('GET /platform/resellers/:id/commissions devolve a lista com totais, de qualquer revendedor', async () => {
    const { routes } = setup({
      commission: {
        listByReseller: jest.fn().mockResolvedValue([
          { id: 'c-1', resellerId: 'reseller-1', restaurantId: 'r-1', subscriptionObligationId: 'ob-1', obligationKind: 'annual-initial', obligationAmountCents: 90000, commissionCents: 30000, status: 'pendente', createdAt: new Date('2026-10-05') },
        ]),
      },
    });
    const json = jest.fn();

    await runChain(routes['GET /platform/resellers/:id/commissions'], { params: { id: 'reseller-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      pendingCents: 30000,
      paidCents: 0,
      commissions: [expect.objectContaining({ id: 'c-1', restaurantName: 'Pizzaria do João' })],
    }));
  });

  describe('PATCH /platform/resellers/commissions/:commissionId/paid', () => {
    const commission = {
      id: 'c-1', resellerId: 'reseller-1', restaurantId: 'r-1', subscriptionObligationId: 'ob-1',
      obligationKind: 'monthly' as const, obligationAmountCents: 7990, commissionCents: 7990,
      status: 'pendente' as const, createdAt: new Date('2026-10-05'),
    };

    it('REQ-11: marca a comissão pendente como paga, com a data', async () => {
      const { commissionRepository, routes } = setup({
        commission: {
          findById: jest.fn().mockResolvedValue(commission),
          markPaid: jest.fn().mockResolvedValue({ ...commission, status: 'pago', paidAt: new Date('2026-11-06') }),
        },
      });
      const json = jest.fn();

      await runChain(routes['PATCH /platform/resellers/commissions/:commissionId/paid'], { params: { commissionId: 'c-1' } }, { json });

      expect(commissionRepository.markPaid).toHaveBeenCalledWith('c-1', expect.any(Date));
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'pago' }));
    });

    it('rejeita marcar como paga uma comissão cancelada', async () => {
      const { commissionRepository, routes } = setup({
        commission: { findById: jest.fn().mockResolvedValue({ ...commission, status: 'cancelada', cancelledAt: new Date() }) },
      });

      await expect(
        runChain(routes['PATCH /platform/resellers/commissions/:commissionId/paid'], { params: { commissionId: 'c-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(commissionRepository.markPaid).not.toHaveBeenCalled();
    });

    it('404 se a comissão não existir', async () => {
      const { routes } = setup({ commission: { findById: jest.fn().mockResolvedValue(null) } });

      await expect(
        runChain(routes['PATCH /platform/resellers/commissions/:commissionId/paid'], { params: { commissionId: 'não-existe' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  // ---------------- specs/0309 — suporte pelo revendedor ----------------
  const enabledReseller = buildReseller({
    supportContact: { whatsapp: '11988887777', businessHours: 'Seg a sex, 9h às 18h' },
    supportAddendumAcceptedAt: new Date('2026-12-10'),
    supportAddendumVersion: '2026-12-v1',
  });
  const supportPath = 'POST /platform/resellers/:id/clients/:restaurantId/support-agreement';
  const endPath = 'DELETE /platform/resellers/:id/clients/:restaurantId/support-agreement';
  const admin = { user: { uid: 'u-admin', email: 'admin@bsdelivery.com.br' } } as unknown as Partial<Request>;

  it('specs/0309 AC-2: liga o suporte de um cliente com início agora, 40% e o e-mail do administrador', async () => {
    const { routes, agreements } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient()) },
    });
    const json = jest.fn();

    await runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } }, { json });

    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ resellerId: 'reseller-1', restaurantId: 'r-1', rateBps: 4000, startedBy: 'admin@bsdelivery.com.br' }));
    expect(agreements[0].startedAt).toBeInstanceOf(Date);
  });

  it.each([
    ['sem aditivo aceito', { supportAddendumAcceptedAt: undefined }, 'Aditivo de suporte não aceito'],
    ['sem WhatsApp de suporte', { supportContact: undefined }, 'Cadastre o WhatsApp e o horário de suporte'],
    ['inativo', { isActive: false }, 'Revendedor inativo'],
  ])('specs/0309 AC-2: revendedor %s — recusa com o que falta e não cria nada', async (_label, overrides, message) => {
    const { routes, agreements } = setup({
      reseller: { findById: jest.fn().mockResolvedValue({ ...enabledReseller, ...overrides }) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient()) },
    });

    await expect(runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining(message) });
    expect(agreements).toHaveLength(0);
  });

  it('specs/0309 AC-3: restaurante que não é cliente do revendedor é recusado; segundo vínculo ativo também', async () => {
    const notClient = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient({ resellerId: 'outro' })) },
    });
    await expect(runChain(notClient.routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 409, message: 'Restaurante não é cliente deste revendedor' });

    const twice = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient()) },
    });
    const req = { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } };
    await runChain(twice.routes[supportPath], req, { json: jest.fn() });
    await expect(runChain(twice.routes[supportPath], req, { json: jest.fn() })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('specs/0309 AC-3: desligar grava fim e motivo; religar cria um vínculo novo', async () => {
    const { routes, agreements } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient()) },
    });
    const params = { id: 'reseller-1', restaurantId: 'r-1' };
    await runChain(routes[supportPath], { ...admin, params }, { json: jest.fn() });
    await runChain(routes[endPath], { ...admin, params, body: { reason: 'qualidade' } }, { json: jest.fn() });
    expect(agreements[0]).toMatchObject({ endReason: 'qualidade', endedBy: 'admin@bsdelivery.com.br' });
    expect(agreements[0].endedAt).toBeInstanceOf(Date);

    await runChain(routes[supportPath], { ...admin, params }, { json: jest.fn() });
    expect(agreements).toHaveLength(2);
    expect(agreements[1].endedAt).toBeUndefined();
  });

  it('specs/0309 AC-3: motivo "outro" exige a observação', async () => {
    const { routes } = setup();
    await expect(runChain(routes[endPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' }, body: { reason: 'outro' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('specs/0309 AC-3: inativar o revendedor encerra todos os vínculos ativos dele (revendedor_inativado, sistema)', async () => {
    const { routes, agreements } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller), setActive: jest.fn().mockResolvedValue({ ...enabledReseller, isActive: false }) },
      client: { findByRestaurantId: jest.fn().mockImplementation(async (restaurantId: string) => buildClient({ restaurantId })) },
    });
    await runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } }, { json: jest.fn() });
    await runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-2' } }, { json: jest.fn() });

    await runChain(routes['PATCH /platform/resellers/:id/active'], { ...admin, params: { id: 'reseller-1' }, body: { isActive: false } }, { json: jest.fn() });

    expect(agreements.map((a) => [a.endReason, a.endedBy])).toEqual([['revendedor_inativado', 'sistema'], ['revendedor_inativado', 'sistema']]);
  });

  it('specs/0309 AC-4: alterar o percentual vale só para vínculos novos (o antigo fica com 40%)', async () => {
    const { routes, agreements } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockImplementation(async (restaurantId: string) => buildClient({ restaurantId })) },
    });
    await runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-1' } }, { json: jest.fn() });
    await runChain(routes['PUT /platform/reseller-program-settings'], { ...admin, body: { supportRateBps: 3500 } }, { json: jest.fn() });
    await runChain(routes[supportPath], { ...admin, params: { id: 'reseller-1', restaurantId: 'r-2' } }, { json: jest.fn() });

    expect(agreements.map((a) => a.rateBps)).toEqual([4000, 3500]);
  });

  it('specs/0309 AC-15: ligar → desligar → mudar percentual aparecem no histórico com data, autor e antes/depois', async () => {
    const { routes } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(enabledReseller) },
      client: { findByRestaurantId: jest.fn().mockResolvedValue(buildClient()) },
    });
    const params = { id: 'reseller-1', restaurantId: 'r-1' };
    await runChain(routes[supportPath], { ...admin, params }, { json: jest.fn() });
    await runChain(routes[endPath], { ...admin, params, body: { reason: 'pedido_revendedor' } }, { json: jest.fn() });
    await runChain(routes['PUT /platform/reseller-program-settings'], { ...admin, body: { supportRateBps: 3500 } }, { json: jest.fn() });
    const json = jest.fn();

    await runChain(routes['GET /platform/resellers/:id/audit'], { ...admin, params: { id: 'reseller-1' } }, { json });

    const events = json.mock.calls[0][1] as IResellerAuditEvent[];
    expect(events.map((e) => e.action)).toEqual(['program_rate_changed', 'support_agreement_ended', 'support_agreement_started']);
    expect(events[0]).toMatchObject({ actor: { kind: 'admin', email: 'admin@bsdelivery.com.br' }, changes: [{ field: 'supportRateBps', from: 4000, to: 3500 }] });
    expect(events[2]).toMatchObject({ restaurantName: 'Pizzaria do João' });
    expect(routes['PATCH /platform/resellers/:id/audit']).toBeUndefined();
    expect(routes['DELETE /platform/resellers/:id/audit']).toBeUndefined();
  });

  it('specs/0309 REQ-22/REQ-4: detalhe mostra o suporte de cada cliente e o que falta para habilitar', async () => {
    const { routes } = setup({
      reseller: { findById: jest.fn().mockResolvedValue(buildReseller()) },
      client: { listByReseller: jest.fn().mockResolvedValue([buildClient()]) },
    });
    const json = jest.fn();

    await runChain(routes['GET /platform/resellers/:id'], { params: { id: 'reseller-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      supportIssues: ['Aditivo de suporte não aceito', 'Cadastre o WhatsApp e o horário de suporte'],
      clients: [expect.objectContaining({ support: { byReseller: false } })],
    }));
  });
});
