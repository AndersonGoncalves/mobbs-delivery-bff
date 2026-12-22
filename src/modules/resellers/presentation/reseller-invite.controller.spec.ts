import type { Request, Response, Server } from 'restify';

import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';
import { IReseller } from '../domain/entities/reseller.entity';
import { hashResellerInviteToken, IResellerLinkInvite } from '../domain/entities/reseller-link-invite.entity';
import { IResellerProspect } from '../domain/entities/reseller-prospect.entity';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerLinkInviteRepository } from '../domain/repositories/reseller-link-invite.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { SUPPORT_OPERATOR_ID } from '../../../shared/http/support-access';
import { ResellerInviteController } from './reseller-invite.controller';

type RouteHandler = (req: Request, res: Response) => Promise<void>;

const NOW = new Date('2026-12-22T12:00:00Z');
const TOKEN = 'token-aleatorio-de-teste-com-mais-de-20-caracteres';

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const register = (method: string) => (path: string, ...handlers: RouteHandler[]) => {
    routes[`${method} ${path}`] = handlers;
  };
  return { application: { get: register('GET'), post: register('POST') } as unknown as Server, routes };
}

/** Pula `firebaseAuthMiddleware` + o middleware do revendedor/operador (mocks); roda as guardas e o handler. */
async function runChain(handlers: RouteHandler[], req: Record<string, unknown>, res: Record<string, unknown> = { json: jest.fn() }): Promise<void> {
  for (const handler of handlers.slice(2)) await handler(req as unknown as Request, res as unknown as Response);
}

function reseller(overrides: Partial<IReseller> = {}): IReseller {
  return { id: 'reseller-1', name: 'Ana Revendedora', email: 'ana@revenda.com', phone: '11999999999', code: 'ABC123', isActive: true, createdAt: new Date('2026-10-01'), ...overrides };
}

function prospect(overrides: Partial<IResellerProspect> = {}): IResellerProspect {
  return { id: 'prospect-1', resellerId: 'reseller-1', establishmentName: 'Pizzaria do João', status: 'em_prospeccao', createdAt: new Date('2026-12-01'), ...overrides };
}

function invite(overrides: Partial<IResellerLinkInvite> = {}): IResellerLinkInvite {
  return {
    id: 'inv-1', resellerId: 'reseller-1', prospectId: 'prospect-1', tokenHash: hashResellerInviteToken(TOKEN), status: 'pendente',
    expiresAt: new Date(NOW.getTime() + 3 * 24 * 3600 * 1000), createdAt: new Date(NOW.getTime() - 4 * 24 * 3600 * 1000), ...overrides,
  };
}

function setup(overrides: {
  reseller?: IReseller | null;
  prospect?: IResellerProspect | null;
  invite?: IResellerLinkInvite | null;
  existingClient?: { resellerId: string } | null;
  decide?: jest.Mock;
  createClient?: jest.Mock;
} = {}) {
  const resellerRepository = { findById: jest.fn().mockResolvedValue(overrides.reseller === undefined ? reseller() : overrides.reseller) } as unknown as IResellerRepository;
  const prospectRepository = {
    findById: jest.fn().mockResolvedValue(overrides.prospect === undefined ? prospect() : overrides.prospect),
    markConverted: jest.fn().mockResolvedValue(prospect({ status: 'convertido', convertedRestaurantId: 'r-1' })),
  } as unknown as IResellerProspectRepository;
  const clientRepository = {
    findByRestaurantId: jest.fn().mockResolvedValue(overrides.existingClient ?? null),
    create: overrides.createClient ?? jest.fn().mockResolvedValue({ id: 'c-1' }),
  } as unknown as IResellerClientRepository;
  const currentInvite = overrides.invite === undefined ? invite() : overrides.invite;
  const inviteRepository = {
    create: jest.fn().mockImplementation(async (input) => invite({ ...input, id: 'inv-2', createdAt: NOW })),
    cancelPendingByProspect: jest.fn().mockResolvedValue(undefined),
    findByTokenHash: jest.fn().mockImplementation(async (hash: string) => (currentInvite && currentInvite.tokenHash === hash ? currentInvite : null)),
    decide: overrides.decide ?? jest.fn().mockImplementation(async (_id, status, restaurantId) => ({ ...currentInvite, status, restaurantId })),
    reopen: jest.fn().mockResolvedValue(undefined),
    listLatestByReseller: jest.fn().mockResolvedValue([]),
  } as unknown as jest.Mocked<IResellerLinkInviteRepository>;
  const { application, routes } = buildFakeApplication();
  new ResellerInviteController(resellerRepository, prospectRepository, clientRepository, inviteRepository, jest.fn(), jest.fn(), () => NOW).initializeRoutes(application);
  return { routes, resellerRepository, prospectRepository, clientRepository, inviteRepository };
}

const ownerReq = (body: Record<string, unknown> = { token: TOKEN }) => ({ body, restaurantId: 'r-1', operatorId: 'op-1', operatorRole: 'dono' });

describe('ResellerInviteController (specs/0361 REQ-23/REQ-24)', () => {
  const auditCreate = jest.fn().mockResolvedValue(undefined);
  beforeAll(() => configureAuditRecorder({ create: auditCreate } as never));
  afterAll(() => configureAuditRecorder(null));
  beforeEach(() => auditCreate.mockClear());

  describe('lado do revendedor', () => {
    it('gera um token aleatório de uso único, guarda só o hash, validade de 7 dias, e troca o convite anterior', async () => {
      const { routes, inviteRepository } = setup();
      const json = jest.fn();

      await runChain(routes['POST /reseller/me/prospects/:id/invite'], { resellerId: 'reseller-1', params: { id: 'prospect-1' } }, { json });

      const [status, body] = json.mock.calls[0];
      expect(status).toBe(201);
      expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(inviteRepository.cancelPendingByProspect).toHaveBeenCalledWith('prospect-1');
      const created = (inviteRepository.create as jest.Mock).mock.calls[0][0];
      expect(created.tokenHash).toBe(hashResellerInviteToken(body.token));
      expect(JSON.stringify(created)).not.toContain(body.token);
      expect(created.expiresAt).toEqual(new Date(NOW.getTime() + 7 * 24 * 3600 * 1000));
      expect(body).toEqual(expect.objectContaining({ status: 'enviado', prospectId: 'prospect-1' }));
    });

    it('prospect de outro revendedor → 404, sem convite', async () => {
      const { routes, inviteRepository } = setup({ prospect: prospect({ resellerId: 'outro' }) });
      await expect(runChain(routes['POST /reseller/me/prospects/:id/invite'], { resellerId: 'reseller-1', params: { id: 'prospect-1' } }))
        .rejects.toMatchObject({ statusCode: 404 });
      expect(inviteRepository.create).not.toHaveBeenCalled();
    });

    it('AC-20: a situação dos convites nunca traz nome nem id da loja, nem depois de recusado', async () => {
      const { routes, inviteRepository } = setup();
      (inviteRepository.listLatestByReseller as jest.Mock).mockResolvedValue([
        invite(),
        invite({ id: 'inv-x', prospectId: 'p-2', status: 'recusado', restaurantId: 'r-secreto' }),
        invite({ id: 'inv-y', prospectId: 'p-3', expiresAt: new Date(NOW.getTime() - 1000) }),
      ]);
      const json = jest.fn();

      await runChain(routes['GET /reseller/me/prospect-invites'], { resellerId: 'reseller-1' }, { json });

      const body = json.mock.calls[0][1];
      expect(body.map((row: { status: string }) => row.status)).toEqual(['enviado', 'recusado', 'expirado']);
      expect(JSON.stringify(body)).not.toContain('r-secreto');
      expect(JSON.stringify(body)).not.toContain('restaurant');
    });
  });

  describe('lado da loja', () => {
    it('preview mostra o revendedor (nome e contato) e se quem abriu pode decidir', async () => {
      const { routes } = setup();
      const json = jest.fn();

      await runChain(routes['POST /restaurants/me/reseller-invite/preview'], { ...ownerReq(), operatorRole: 'gerente' }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({
        state: 'valido',
        reseller: { name: 'Ana Revendedora', phone: '11999999999', email: 'ana@revenda.com' },
        restaurantHasReseller: false,
        canDecide: false,
      }));
    });

    it('token desconhecido → 404', async () => {
      const { routes } = setup();
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/preview'], ownerReq({ token: 'outro-token-qualquer-com-tamanho-suficiente' })))
        .rejects.toMatchObject({ statusCode: 404 });
    });

    it('AC-19: aceite do Dono cria o vínculo "convite", converte o prospect e registra a auditoria', async () => {
      const { routes, clientRepository, prospectRepository, inviteRepository } = setup();
      const json = jest.fn();

      await runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq(), { json });

      expect(inviteRepository.decide).toHaveBeenCalledWith('inv-1', 'aceito', 'r-1', 'op-1', NOW);
      expect(clientRepository.create).toHaveBeenCalledWith({ resellerId: 'reseller-1', restaurantId: 'r-1', origin: 'convite' });
      expect(prospectRepository.markConverted).toHaveBeenCalledWith('prospect-1', 'reseller-1', 'r-1');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ state: 'aceito' }));
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: 'r-1', action: 'reseller.invite_accepted', area: 'configuracoes' }));
    });

    it('AC-19: Gerente → 403, sem vínculo', async () => {
      const { routes, clientRepository } = setup();
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], { ...ownerReq(), operatorRole: 'gerente' }))
        .rejects.toMatchObject({ statusCode: 403 });
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it('suporte da plataforma (Dono virtual) → 403', async () => {
      const { routes, clientRepository } = setup();
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], { ...ownerReq(), operatorId: SUPPORT_OPERATOR_ID }))
        .rejects.toMatchObject({ statusCode: 403 });
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it.each([
      ['usado', invite({ status: 'aceito' })],
      ['recusado', invite({ status: 'recusado' })],
      ['com mais de 7 dias', invite({ expiresAt: new Date(NOW.getTime() - 1) })],
      ['substituído por outro', invite({ status: 'cancelado' })],
    ])('AC-19: convite %s → 410, não vincula', async (_label, current) => {
      const { routes, clientRepository, inviteRepository } = setup({ invite: current });
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq())).rejects.toMatchObject({ statusCode: 410 });
      expect(inviteRepository.decide).not.toHaveBeenCalled();
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it('revendedor ainda pendente de aprovação → 410, não vincula', async () => {
      const { routes, clientRepository } = setup({ reseller: reseller({ approvalStatus: 'pendente' }) });
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq())).rejects.toMatchObject({ statusCode: 410 });
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it('AC-19: loja que já tem revendedor → 409, sem vínculo e sem gastar o convite', async () => {
      const { routes, clientRepository, inviteRepository } = setup({ existingClient: { resellerId: 'outro' } });
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq())).rejects.toMatchObject({ statusCode: 409 });
      expect(inviteRepository.decide).not.toHaveBeenCalled();
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it('dois aceites ao mesmo tempo: o que perde a corrida pelo convite recebe 410', async () => {
      const { routes, clientRepository } = setup({ decide: jest.fn().mockResolvedValue(null) });
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq())).rejects.toMatchObject({ statusCode: 410 });
      expect(clientRepository.create).not.toHaveBeenCalled();
    });

    it('vínculo criado por outro caminho no meio do aceite (índice único) → 409 e o convite volta a valer', async () => {
      const duplicate = Object.assign(new Error('E11000'), { code: 11000 });
      const { routes, inviteRepository, prospectRepository } = setup({ createClient: jest.fn().mockRejectedValue(duplicate) });
      await expect(runChain(routes['POST /restaurants/me/reseller-invite/accept'], ownerReq())).rejects.toMatchObject({ statusCode: 409 });
      expect(inviteRepository.reopen).toHaveBeenCalledWith('inv-1');
      expect(prospectRepository.markConverted).not.toHaveBeenCalled();
    });

    it('recusa do Dono mata o convite e registra a auditoria; não cria vínculo', async () => {
      const { routes, clientRepository, inviteRepository } = setup();
      const json = jest.fn();

      await runChain(routes['POST /restaurants/me/reseller-invite/decline'], ownerReq(), { json });

      expect(inviteRepository.decide).toHaveBeenCalledWith('inv-1', 'recusado', 'r-1', 'op-1', NOW);
      expect(clientRepository.create).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, { state: 'recusado' });
      expect(auditCreate).toHaveBeenCalledWith(expect.objectContaining({ action: 'reseller.invite_declined' }));
    });
  });
});
