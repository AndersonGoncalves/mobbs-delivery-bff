import type { Request, Response, Server } from 'restify';

import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IReseller } from '../domain/entities/reseller.entity';
import { IResellerProspect } from '../domain/entities/reseller-prospect.entity';
import { IResellerClient } from '../domain/entities/reseller-client.entity';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerCommissionRepository } from '../domain/repositories/reseller-commission.repository.interface';
import type { IResellerSupportAgreementRepository } from '../domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportService } from '../domain/services/reseller-support.service';
import type { IResellerCommission } from '../domain/entities/reseller-commission.entity';
import { ResellerController } from './reseller.controller';
import { handleError } from '../../../shared/http/error.handler';

type RouteHandler = (req: Request, res: Response) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  function register(method: string) {
    return (path: string, ...handlers: RouteHandler[]) => {
      routes[`${method} ${path}`] = handlers;
    };
  }
  const application = { get: register('GET'), post: register('POST'), patch: register('PATCH'), del: register('DEL') };
  return { application: application as unknown as Server, routes };
}

// Pula `firebaseAuthMiddleware` + `resellerMiddleware` (1º e 2º da chain); aqui o foco é o
// handler de negócio a partir de `req.resellerId` já resolvido.
async function runChain(handlers: RouteHandler[], req: Partial<Request>, res: Partial<Response>): Promise<void> {
  for (const handler of handlers.slice(2)) {
    await handler(req as Request, res as Response);
  }
}

function buildReseller(overrides: Partial<IReseller> = {}): IReseller {
  return { id: 'reseller-1', name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '11999999999', code: 'ABC123', isActive: true, createdAt: new Date('2026-10-01'), ...overrides };
}

function buildProspect(overrides: Partial<IResellerProspect> = {}): IResellerProspect {
  return { id: 'prospect-1', resellerId: 'reseller-1', establishmentName: 'Pizzaria do João', status: 'em_prospeccao', createdAt: new Date('2026-10-02'), ...overrides };
}

function buildClient(overrides: Partial<IResellerClient> = {}): IResellerClient {
  return { id: 'client-1', resellerId: 'reseller-1', restaurantId: 'r-1', origin: 'link', createdAt: new Date('2026-10-03'), ...overrides };
}

describe('ResellerController (specs/0189-painel-revenda)', () => {
  function setup(overrides: {
    reseller?: Partial<IResellerRepository>;
    prospect?: Partial<IResellerProspectRepository>;
    client?: Partial<IResellerClientRepository>;
    restaurant?: Partial<IRestaurantRepository>;
    commission?: Partial<IResellerCommissionRepository>;
    supportAgreement?: Partial<IResellerSupportAgreementRepository>;
  } = {}) {
    const resellerRepository = {
      findById: jest.fn().mockResolvedValue(buildReseller()),
      updatePixKey: jest.fn().mockResolvedValue(buildReseller({ pixKey: 'ana@pix.com' })),
      findByEmail: jest.fn().mockResolvedValue(null),
      findByCode: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(buildReseller()),
      ...overrides.reseller,
    } as unknown as IResellerRepository;
    const prospectRepository = {
      listByReseller: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue(buildProspect()),
      update: jest.fn().mockResolvedValue(buildProspect()),
      delete: jest.fn().mockResolvedValue(true),
      markConverted: jest.fn().mockResolvedValue(buildProspect({ status: 'convertido', convertedRestaurantId: 'r-1' })),
      ...overrides.prospect,
    } as unknown as IResellerProspectRepository;
    const clientRepository = {
      listByReseller: jest.fn().mockResolvedValue([]),
      findByRestaurantId: jest.fn().mockResolvedValue(null),
      listClaimedRestaurantIds: jest.fn().mockResolvedValue(new Set()),
      create: jest.fn().mockResolvedValue(buildClient()),
      ...overrides.client,
    } as unknown as IResellerClientRepository;
    const restaurantRepository = {
      findById: jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria do João' }),
      listAll: jest.fn().mockResolvedValue([{ id: 'r-1', name: 'Pizzaria do João' }, { id: 'r-2', name: 'Hamburgueria do Zé' }]),
      ...overrides.restaurant,
    } as unknown as IRestaurantRepository;
    const commissionRepository = {
      listByReseller: jest.fn().mockResolvedValue([]),
      ...overrides.commission,
    } as unknown as IResellerCommissionRepository;
    // specs/0309 — vínculos de suporte e auditoria.
    const supportAgreementRepository = {
      listActiveByReseller: jest.fn().mockResolvedValue([]),
      listByReseller: jest.fn().mockResolvedValue([]),
      ...overrides.supportAgreement,
    } as unknown as IResellerSupportAgreementRepository;
    const auditRepository = { create: jest.fn().mockImplementation(async (input) => ({ id: 'ev-1', ...input })), listByReseller: jest.fn() };
    const supportService = new ResellerSupportService({
      resellerRepository,
      resellerClientRepository: clientRepository,
      supportAgreementRepository,
      programSettingsRepository: { get: async () => ({ supportRateBps: 4000 }), update: async (s) => s },
      auditRepository,
    });
    const { application, routes } = buildFakeApplication();
    new ResellerController(
      resellerRepository, prospectRepository, clientRepository, restaurantRepository, commissionRepository, jest.fn(),
      supportAgreementRepository, supportService,
    ).initializeRoutes(application);
    return { resellerRepository, prospectRepository, clientRepository, restaurantRepository, commissionRepository, routes, auditRepository };
  }

  // Ajuste explícito do usuário (02/11/2026) — autocadastro público (`/revenda/cadastro`): só
  // `firebaseAuthMiddleware` nesta rota (handlers[0]), nunca `resellerMiddleware` (exigiria um
  // Reseller já existente); por isso roda direto o handler (handlers[1]), sem `runChain`.
  describe('POST /reseller/signup', () => {
    it('cria o revendedor ativo na hora, com o e-mail do token Firebase (nunca do corpo)', async () => {
      const { resellerRepository, routes } = setup({
        reseller: { create: jest.fn().mockResolvedValue(buildReseller({ email: 'nova@revenda.com', code: 'XYZ789' })) },
      });
      const json = jest.fn();
      const handler = routes['POST /reseller/signup'][1];

      await handler(
        { user: { uid: 'u-1', email: 'nova@revenda.com' }, body: { name: 'Nova Revendedora', phone: '11988887777', email: 'tentativa-diferente@evil.com', contractAccepted: true } } as unknown as Request,
        { json } as unknown as Response,
      );

      // `code` é gerado aleatoriamente (`generateUniqueResellerCode`) — confere só os campos que
      // vêm da requisição, nunca o `email` do corpo (sempre o do token). specs/0205 REQ-17 — grava
      // a data do aceite do contrato (`contractAcceptedAt`), não o booleano recebido.
      expect(resellerRepository.create).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Nova Revendedora', email: 'nova@revenda.com', phone: '11988887777', contractAcceptedAt: expect.any(Date),
        // specs/0361 REQ-1 — a conta que cadastrou a revenda entra nela mesmo antes de confirmar o e-mail.
        signupUid: 'u-1',
      }));
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({
        email: 'nova@revenda.com',
        referralLink: 'https://bsdelivery.com.br/gratis?revenda=XYZ789',
      }));
    });

    it('specs/0361 AC-7: e-mail de domínio descartável → 400 "Use um e-mail permanente." e nada é criado', async () => {
      const { resellerRepository, routes } = setup();
      const handler = routes['POST /reseller/signup'][1];

      await expect(
        handler(
          { user: { uid: 'u-1', email: 'teste@guerrillamailblock.com' }, body: { name: 'Teste', phone: '11999999999', contractAccepted: true } } as unknown as Request,
          { json: jest.fn() } as unknown as Response,
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Use um e-mail permanente.', signupCode: 'DISPOSABLE_EMAIL' });
      expect(resellerRepository.create).not.toHaveBeenCalled();
    });

    it('recusa cadastrar de novo um e-mail que já é revendedor', async () => {
      const { resellerRepository, routes } = setup({
        reseller: { findByEmail: jest.fn().mockResolvedValue(buildReseller({ email: 'ana@revenda.com' })) },
      });
      const handler = routes['POST /reseller/signup'][1];

      await expect(
        handler(
          { user: { uid: 'u-1', email: 'ana@revenda.com' }, body: { name: 'Ana', phone: '11999999999', contractAccepted: true } } as unknown as Request,
          { json: jest.fn() } as unknown as Response,
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(resellerRepository.create).not.toHaveBeenCalled();
    });

    // specs/0205-comissao-revendedor REQ-18 — validação de servidor, nunca confia só na UI.
    it('recusa o cadastro sem o aceite explícito do contrato', async () => {
      const { resellerRepository, routes } = setup();
      const handler = routes['POST /reseller/signup'][1];

      await expect(
        handler(
          { user: { uid: 'u-1', email: 'nova@revenda.com' }, body: { name: 'Nova Revendedora', phone: '11988887777' } } as unknown as Request,
          { json: jest.fn() } as unknown as Response,
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(resellerRepository.create).not.toHaveBeenCalled();
    });
  });

  // REQ-9.
  it('GET /reseller/me devolve os dados do revendedor com o link de indicação pronto', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runChain(routes['GET /reseller/me'], { resellerId: 'reseller-1' }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      code: 'ABC123',
      referralLink: 'https://bsdelivery.com.br/gratis?revenda=ABC123',
    }));
  });

  // specs/0205-comissao-revendedor REQ-12.
  it('GET /reseller/me/commissions devolve a lista com nome do restaurante resolvido e os totais pendente/pago', async () => {
    const { routes } = setup({
      commission: {
        listByReseller: jest.fn().mockResolvedValue([
          { id: 'c-1', resellerId: 'reseller-1', restaurantId: 'r-1', subscriptionObligationId: 'ob-1', obligationKind: 'monthly', obligationAmountCents: 7990, commissionCents: 7990, status: 'pendente', createdAt: new Date('2026-10-05') },
          { id: 'c-2', resellerId: 'reseller-1', restaurantId: 'r-1', subscriptionObligationId: 'ob-2', obligationKind: 'monthly', obligationAmountCents: 7990, commissionCents: 7990, status: 'pago', createdAt: new Date('2026-09-05'), paidAt: new Date('2026-09-10') },
        ]),
      },
    });
    const json = jest.fn();

    await runChain(routes['GET /reseller/me/commissions'], { resellerId: 'reseller-1' }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      pendingCents: 7990,
      paidCents: 7990,
      commissions: [
        expect.objectContaining({ id: 'c-1', restaurantName: 'Pizzaria do João', status: 'pendente' }),
        expect.objectContaining({ id: 'c-2', restaurantName: 'Pizzaria do João', status: 'pago' }),
      ],
    }));
  });

  // Pedido explícito do usuário (follow-up) — dados bancários autoatendidos, sem precisar chamar
  // o financeiro no WhatsApp.
  it('PATCH /reseller/me/bank-data salva a chave Pix do revendedor logado', async () => {
    const { resellerRepository, routes } = setup();
    const json = jest.fn();

    await runChain(
      routes['PATCH /reseller/me/bank-data'],
      { resellerId: 'reseller-1', body: { pixKey: 'ana@pix.com' } },
      { json },
    );

    expect(resellerRepository.updatePixKey).toHaveBeenCalledWith('reseller-1', 'ana@pix.com');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
      pixKey: 'ana@pix.com',
      referralLink: 'https://bsdelivery.com.br/gratis?revenda=ABC123',
    }));
  });

  it('rejeita PATCH /reseller/me/bank-data sem chave Pix', async () => {
    const { routes } = setup();

    await expect(
      runChain(routes['PATCH /reseller/me/bank-data'], { resellerId: 'reseller-1', body: {} }, { json: jest.fn() }),
    ).rejects.toThrow();
  });

  // AC-4.
  it('AC-4: POST /reseller/me/prospects cria o prospect vinculado ao revendedor logado', async () => {
    const { prospectRepository, routes } = setup();
    const json = jest.fn();

    await runChain(
      routes['POST /reseller/me/prospects'],
      { resellerId: 'reseller-1', body: { establishmentName: 'Pizzaria do João' } },
      { json },
    );

    expect(prospectRepository.create).toHaveBeenCalledWith({ resellerId: 'reseller-1', establishmentName: 'Pizzaria do João' });
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'em_prospeccao' }));
  });

  // plan.md decisão 2 — editar um prospect já convertido falha (404), não sobrescreve o histórico.
  it('plan.md decisão 2: editar um prospect já convertido falha com 404', async () => {
    const { prospectRepository, routes } = setup({ prospect: { update: jest.fn().mockResolvedValue(null) } });

    await expect(runChain(
      routes['PATCH /reseller/me/prospects/:id'],
      { resellerId: 'reseller-1', params: { id: 'prospect-1' }, body: { establishmentName: 'Novo nome' } },
      { json: jest.fn() },
    )).rejects.toThrow();
    expect(prospectRepository.update).toHaveBeenCalledWith('prospect-1', 'reseller-1', { establishmentName: 'Novo nome' });
  });

  // specs/0361 REQ-22/AC-18 — a conversão por escolha de loja deixou de existir.
  it('specs/0361 AC-18: PATCH .../convert com restaurantId responde 410 e não cria vínculo nem converte', async () => {
    const { prospectRepository, clientRepository, routes } = setup();

    await expect(runChain(
      routes['PATCH /reseller/me/prospects/:id/convert'],
      { resellerId: 'reseller-1', params: { id: 'prospect-1' }, body: { restaurantId: 'r-1' } },
      { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 410 });
    expect(prospectRepository.markConverted).not.toHaveBeenCalled();
    expect(clientRepository.create).not.toHaveBeenCalled();
  });

  it('specs/0361 AC-18: a lista de lojas sem revendedor não existe mais (404 do roteador)', () => {
    const { routes } = setup();
    expect(routes['GET /reseller/me/convertible-restaurants']).toBeUndefined();
    expect(Object.keys(routes).some((route) => route.includes('convertible'))).toBe(false);
  });

  describe('specs/0361 REQ-19 — revendedor pendente de aprovação', () => {
    // Aqui roda a chain a partir do 3º handler: inclui a guarda de aprovação.
    it('AC-16: pendente → 403 reseller_pending em /reseller/me/*; GET /reseller/me continua 200 com approvalStatus', async () => {
      const { routes } = setup({ reseller: { findById: jest.fn().mockResolvedValue(buildReseller({ approvalStatus: 'pendente' })) } });

      for (const route of ['GET /reseller/me/prospects', 'GET /reseller/me/clients', 'GET /reseller/me/commissions', 'POST /reseller/me/prospects', 'PATCH /reseller/me/bank-data', 'GET /reseller/me/support-agreements']) {
        const error = await runChain(routes[route], { resellerId: 'reseller-1', params: {}, query: {}, body: { establishmentName: 'X', pixKey: 'x' } }, { json: jest.fn() })
          .then(() => null, (caught: unknown) => caught);
        expect(error).toMatchObject({ statusCode: 403, name: 'ResellerPendingError' });
        handleError({ method: 'GET', getPath: () => '/x' } as unknown as Request, {} as never, error as never, () => undefined);
        expect(JSON.parse(JSON.stringify(error))).toEqual({ message: 'Seu cadastro de revendedor está em análise pela BsDelivery', code: 'reseller_pending' });
      }

      const json = jest.fn();
      await runChain(routes['GET /reseller/me'], { resellerId: 'reseller-1' }, { json });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ approvalStatus: 'pendente' }));
    });

    it('AC-16: aprovado (ou cadastro antigo sem o campo) → 200', async () => {
      for (const reseller of [buildReseller({ approvalStatus: 'aprovado' }), buildReseller()]) {
        const { routes } = setup({ reseller: { findById: jest.fn().mockResolvedValue(reseller) } });
        const json = jest.fn();
        await runChain(routes['GET /reseller/me/prospects'], { resellerId: 'reseller-1' }, { json });
        expect(json).toHaveBeenCalledWith(200, []);
      }
    });

    it('recusado → 403 reseller_rejected', async () => {
      const { routes } = setup({ reseller: { findById: jest.fn().mockResolvedValue(buildReseller({ approvalStatus: 'recusado' })) } });
      await expect(runChain(routes['GET /reseller/me/clients'], { resellerId: 'reseller-1' }, { json: jest.fn() }))
        .rejects.toMatchObject({ statusCode: 403, name: 'ResellerRejectedError' });
    });

    it('o autocadastro nasce pendente', async () => {
      const { resellerRepository, routes } = setup();
      await routes['POST /reseller/signup'][1](
        { user: { uid: 'uid-1', email: 'nova@revenda.com' }, body: { name: 'Nova', phone: '11988887777', contractAccepted: true } } as unknown as Request,
        { json: jest.fn() } as unknown as Response,
      );
      expect(resellerRepository.create).toHaveBeenCalledWith(expect.objectContaining({ approvalStatus: 'pendente' }));
    });
  });

  // REQ-7 — lista de clientes efetivados com o nome do restaurante resolvido.
  it('REQ-7: GET /reseller/me/clients resolve o nome do restaurante de cada vínculo', async () => {
    const { routes } = setup({ client: { listByReseller: jest.fn().mockResolvedValue([buildClient()]) } });
    const json = jest.fn();

    await runChain(routes['GET /reseller/me/clients'], { resellerId: 'reseller-1' }, { json });

    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ restaurantId: 'r-1', restaurantName: 'Pizzaria do João', origin: 'link' })]);
  });

  // ---------------- specs/0309 — suporte pelo revendedor ----------------
  const req = { resellerId: 'reseller-1' } as unknown as Partial<Request>;

  it('specs/0309 AC-1: cadastra o contato de suporte (WhatsApp, horário) e audita a mudança', async () => {
    const updateSupportContact = jest.fn().mockImplementation(async (_id, supportContact) => buildReseller({ supportContact }));
    const { routes, auditRepository } = setup({ reseller: { updateSupportContact } });
    const json = jest.fn();

    await runChain(routes['PATCH /reseller/me/support-contact'], { ...req, body: { whatsapp: '11988887777', email: '', businessHours: 'Seg a sex, 9h às 18h' } }, { json });

    expect(updateSupportContact).toHaveBeenCalledWith('reseller-1', { whatsapp: '11988887777', email: undefined, businessHours: 'Seg a sex, 9h às 18h' });
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ supportContact: expect.objectContaining({ whatsapp: '11988887777' }) }));
    expect(auditRepository.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'support_contact_changed', actor: { kind: 'reseller', email: 'ana@revenda.com' } }));
  });

  it('specs/0309 AC-1: WhatsApp sem DDD é recusado', async () => {
    const { routes } = setup();
    await expect(runChain(routes['PATCH /reseller/me/support-contact'], { ...req, body: { whatsapp: '988887777', businessHours: 'x' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  it('specs/0309 AC-1: aceite do aditivo exige accepted: true e a versão atual; grava data e versão', async () => {
    const acceptSupportAddendum = jest.fn().mockImplementation(async (_id, at, version) => buildReseller({ supportAddendumAcceptedAt: at, supportAddendumVersion: version }));
    const { routes } = setup({ reseller: { acceptSupportAddendum } });

    await expect(runChain(routes['POST /reseller/me/support-addendum'], { ...req, body: { accepted: false, version: '2026-12-v1' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(runChain(routes['POST /reseller/me/support-addendum'], { ...req, body: { accepted: true, version: '2025-01-v0' } }, { json: jest.fn() }))
      .rejects.toMatchObject({ statusCode: 409 });

    const json = jest.fn();
    await runChain(routes['POST /reseller/me/support-addendum'], { ...req, body: { accepted: true, version: '2026-12-v1' } }, { json });
    expect(acceptSupportAddendum).toHaveBeenCalledWith('reseller-1', expect.any(Date), '2026-12-v1');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ supportAddendumVersion: '2026-12-v1' }));
  });

  it('specs/0309 REQ-22: clientes mostram se o suporte é do revendedor e desde quando', async () => {
    const since = new Date('2026-12-01T12:00:00Z');
    const { routes } = setup({
      client: { listByReseller: jest.fn().mockResolvedValue([buildClient(), buildClient({ id: 'client-2', restaurantId: 'r-2' })]) },
      supportAgreement: { listActiveByReseller: jest.fn().mockResolvedValue([{ id: 'ag-1', restaurantId: 'r-1', startedAt: since }]) },
    });
    const json = jest.fn();

    await runChain(routes['GET /reseller/me/clients'], req, { json });

    const rows = json.mock.calls[0][1];
    expect(rows[0].support).toEqual({ byReseller: true, since });
    expect(rows[1].support).toEqual({ byReseller: false });
  });

  it('specs/0309 AC-14: extrato com regra, percentual e base; filtros e totais batem com as linhas filtradas', async () => {
    const commission = (overrides: Partial<IResellerCommission>): IResellerCommission => ({
      id: 'c', resellerId: 'reseller-1', restaurantId: 'r-1', subscriptionObligationId: 'ob', obligationKind: 'monthly',
      obligationAmountCents: 7990, commissionCents: 3196, status: 'pendente', createdAt: new Date('2026-12-05T15:00:00Z'),
      rule: 'suporte_mensal', rateBps: 4000, baseCents: 7990, referenceMonth: '2026-11', ...overrides,
    });
    const { routes } = setup({
      commission: {
        listByReseller: jest.fn().mockResolvedValue([
          commission({ id: 'c1' }),
          commission({ id: 'c2', status: 'pago', createdAt: new Date('2026-11-05T15:00:00Z') }),
          commission({ id: 'c3', rule: 'venda_mensal', rateBps: 10000, commissionCents: 7990 }),
          commission({ id: 'c4', rule: 'suporte_anual', obligationKind: 'annual-renewal', obligationAmountCents: 79900, baseCents: 79900, commissionCents: 31960, referenceMonth: undefined }),
          commission({ id: 'c5', rule: 'venda_anual', rateBps: 3333, obligationKind: 'annual-initial', commissionCents: 26633, status: 'pago' }),
        ]),
      },
    });

    const all = jest.fn();
    await runChain(routes['GET /reseller/me/commissions'], { ...req, query: {} }, { json: all });
    expect(all.mock.calls[0][1].commissions[0]).toMatchObject({ rule: 'suporte_mensal', rateBps: 4000, baseCents: 7990, referenceMonth: '2026-11', commissionCents: 3196 });
    expect(all.mock.calls[0][1]).toMatchObject({ pendingCents: 3196 + 7990 + 31960, paidCents: 3196 + 26633 });

    const filtered = jest.fn();
    await runChain(routes['GET /reseller/me/commissions'], { ...req, query: { rule: 'suporte_mensal', from: '2026-12-01', to: '2026-12-31' } }, { json: filtered });
    expect(filtered.mock.calls[0][1].commissions.map((c: { id: string }) => c.id)).toEqual(['c1']);
    expect(filtered.mock.calls[0][1]).toMatchObject({ pendingCents: 3196, paidCents: 0 });
  });

  it('specs/0309 REQ-24: histórico de vínculos com cliente, início, fim e motivo', async () => {
    const { routes } = setup({
      supportAgreement: {
        listByReseller: jest.fn().mockResolvedValue([{
          id: 'ag-1', restaurantId: 'r-1', rateBps: 4000, startedAt: new Date('2026-10-01'), endedAt: new Date('2026-11-01'), endReason: 'qualidade',
        }]),
      },
    });
    const json = jest.fn();

    await runChain(routes['GET /reseller/me/support-agreements'], req, { json });

    expect(json).toHaveBeenCalledWith(200, {
      addendumVersion: '2026-12-v1',
      agreements: [expect.objectContaining({ restaurantName: 'Pizzaria do João', endReason: 'qualidade', rateBps: 4000 })],
    });
  });
});
