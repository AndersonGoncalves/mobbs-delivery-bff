import type { Request, Response, Server } from 'restify';
import { ConflictError, GoneError, NotFoundError } from 'restify-errors';
import type { IResellerSupportAgreementRepository } from '../domain/repositories/reseller-support-agreement.repository.interface';
import { RESELLER_SUPPORT_ADDENDUM_VERSION, ResellerSupportError, type ResellerSupportService } from '../domain/services/reseller-support.service';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import { signupRejected } from '../../../shared/http/signup-rejected.error';
import { isDisposableEmail } from '../../../shared/utils/disposable-email';
import { signupAccountRateLimitMiddleware } from '../../../shared/http/rate-limits';
import { type IFirebaseAccountService, withNewFirebaseAccount } from '../../../shared/auth/firebase-account.service';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerCommissionRepository } from '../domain/repositories/reseller-commission.repository.interface';
import { generateUniqueResellerCode } from '../domain/generate-reseller-code';
import {
  resellerProspectInputSchema,
  resellerSignupSchema,
  resellerSignupWithAccountSchema,
  resellerSupportAddendumSchema,
  resellerSupportContactSchema,
  updateResellerPixKeySchema,
} from './resellers.schemas';
import { buildCommissionsSummary, parseCommissionsFilter } from './build-commissions-summary';
import { buildResellerApprovalGuard } from './reseller-approval.guard';
import { resellerApprovalStatus } from '../domain/entities/reseller.entity';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

const REFERRAL_LINK_BASE = 'https://bsdelivery.com.br/gratis?revenda=';

/**
 * specs/0189-painel-revenda — painel do revendedor logado (`revenda.bsdelivery.com.br`). Todas as
 * rotas isolam por `req.resellerId` (nunca por parâmetro de rota) — mesmo padrão multi-tenant de
 * `/restaurants/me/...`.
 */
export class ResellerController extends BaseRouter {
  constructor(
    private readonly resellerRepository: IResellerRepository,
    private readonly prospectRepository: IResellerProspectRepository,
    private readonly clientRepository: IResellerClientRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly commissionRepository: IResellerCommissionRepository,
    private readonly resellerMiddleware: AsyncHandler,
    // specs/0309 — suporte pelo revendedor.
    private readonly supportAgreementRepository: IResellerSupportAgreementRepository,
    private readonly supportService: ResellerSupportService,
    // specs/0378 — opcional: sem ele (testes antigos), só a rota antiga (com login) funciona.
    private readonly firebaseAccounts?: IFirebaseAccountService,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const authenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.resellerMiddleware];
    // specs/0361 REQ-19 — todo `/reseller/me/*` (menos `GET /reseller/me`) exige o cadastro aprovado pelo admin.
    const approved: AsyncHandler[] = [...authenticated, buildResellerApprovalGuard(this.resellerRepository)];

    // Ajuste explícito do usuário (02/11/2026) — achado real: o único jeito de virar revendedor
    // era o administrador cadastrar nome/e-mail em /platform/resellers (REQ-2, inalterado) e o
    // revendedor "reclamar" a senha depois em `/criar-acesso` (REQ-19) — mas quem se cadastra
    // pelo botão público da home (`/revenda/cadastro`) quer informar a própria senha na hora, sem
    // essa volta. Só `firebaseAuthMiddleware` aqui (não `resellerMiddleware`, que exige um
    // `Reseller` já existente — contraditório pra quem está se cadastrando agora): o front chama
    // `signUpWithEmail` primeiro (cria a conta Firebase), só então esta rota, autenticado — e-mail
    // sempre de `req.user.email`, nunca do corpo (ninguém cria um Reseller pra e-mail alheio).
    // specs/0361 REQ-19 — nasce `pendente`: o painel e o link de indicação só valem depois que o
    // admin aprovar em Plataforma → Revendedores.
    application.post('/reseller/signup', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const input = parseBody(resellerSignupSchema, req.body);
      const email = req.user!.email!;
      await this.checkResellerSignup(email);
      await this.registerReseller(res, input, email, req.user!.uid);
    });

    // specs/0378 REQ-2/REQ-3/REQ-4/REQ-9 — cadastro sem login: travas antes; só aprovado o BFF cria a conta no Firebase
    // (Admin SDK) e o revendedor. Falha depois de criar a conta → conta apagada.
    application.post('/reseller/signup/account', signupAccountRateLimitMiddleware, async (req: Request, res: Response) => {
      const { email, password, ...input } = parseBody(resellerSignupWithAccountSchema, req.body);
      if (!this.firebaseAccounts) throw new Error('Cadastro com criação de conta indisponível (serviço do Firebase não configurado).');
      await this.checkResellerSignup(email);
      await withNewFirebaseAccount(this.firebaseAccounts, email, password, (uid) => this.registerReseller(res, input, email, uid));
    });

    // REQ-9 — dados do revendedor + link de indicação pronto.
    application.get('/reseller/me', ...authenticated, async (req: Request, res: Response) => {
      const reseller = await this.resellerRepository.findById(req.resellerId!);
      if (!reseller) throw new NotFoundError('Revendedor não encontrado');
      // specs/0361 REQ-19 — `approvalStatus` sempre presente: o painel mostra "Cadastro em análise" enquanto pendente.
      res.json(200, { ...reseller, approvalStatus: resellerApprovalStatus(reseller), referralLink: `${REFERRAL_LINK_BASE}${reseller.code}` });
    });

    // Pedido explícito do usuário (follow-up) — dados bancários (chave Pix) autoatendidos, sem
    // precisar chamar o financeiro no WhatsApp pra cadastrar.
    application.patch('/reseller/me/bank-data', ...approved, async (req: Request, res: Response) => {
      const { pixKey } = parseBody(updateResellerPixKeySchema, req.body);
      const updated = await this.resellerRepository.updatePixKey(req.resellerId!, pixKey);
      if (!updated) throw new NotFoundError('Revendedor não encontrado');
      res.json(200, { ...updated, referralLink: `${REFERRAL_LINK_BASE}${updated.code}` });
    });

    // REQ-5.
    application.get('/reseller/me/prospects', ...approved, async (req: Request, res: Response) => {
      const prospects = await this.prospectRepository.listByReseller(req.resellerId!);
      res.json(200, prospects);
    });

    // REQ-6.
    application.post('/reseller/me/prospects', ...approved, async (req: Request, res: Response) => {
      const input = parseBody(resellerProspectInputSchema, req.body);
      const prospect = await this.prospectRepository.create({ resellerId: req.resellerId!, ...input });
      res.json(201, prospect);
    });

    // plan.md decisão 2 — só enquanto `em_prospeccao`.
    application.patch('/reseller/me/prospects/:id', ...approved, async (req: Request, res: Response) => {
      const input = parseBody(resellerProspectInputSchema, req.body);
      const updated = await this.prospectRepository.update(req.params.id, req.resellerId!, input);
      if (!updated) throw new NotFoundError('Prospect não encontrado, ou já convertido (não pode mais ser editado)');
      res.json(200, updated);
    });

    application.del('/reseller/me/prospects/:id', ...approved, async (req: Request, res: Response) => {
      const deleted = await this.prospectRepository.delete(req.params.id, req.resellerId!);
      if (!deleted) throw new NotFoundError('Prospect não encontrado, ou já convertido (não pode mais ser excluído)');
      res.send(204);
    });

    // REQ-7 — clientes efetivados, com o nome do restaurante resolvido.
    application.get('/reseller/me/clients', ...approved, async (req: Request, res: Response) => {
      const clients = await this.clientRepository.listByReseller(req.resellerId!);
      const restaurants = await Promise.all(clients.map((client) => this.restaurantRepository.findById(client.restaurantId)));
      // specs/0309 REQ-22 — de quem é o suporte de cada cliente, e desde quando.
      const actives = await this.supportAgreementRepository.listActiveByReseller(req.resellerId!);
      const activeByRestaurant = new Map(actives.map((agreement) => [agreement.restaurantId, agreement]));
      res.json(200, clients.map((client, index) => ({
        id: client.id,
        restaurantId: client.restaurantId,
        restaurantName: restaurants[index]?.name ?? null,
        origin: client.origin,
        createdAt: client.createdAt,
        support: activeByRestaurant.has(client.restaurantId)
          ? { byReseller: true, since: activeByRestaurant.get(client.restaurantId)!.startedAt }
          : { byReseller: false },
      })));
    });

    // specs/0205-comissao-revendedor REQ-12 — comissões do revendedor logado + totais.
    application.get('/reseller/me/commissions', ...approved, async (req: Request, res: Response) => {
      res.json(200, await buildCommissionsSummary(
        req.resellerId!, this.commissionRepository, this.restaurantRepository, parseCommissionsFilter(req.query as Record<string, unknown>),
      ));
    });

    // specs/0309 REQ-1 — contato de suporte que o restaurante verá.
    application.patch('/reseller/me/support-contact', ...approved, async (req: Request, res: Response) => {
      const contact = parseBody(resellerSupportContactSchema, req.body);
      const updated = await this.withSupportErrors(() => this.supportService.updateContact(req.resellerId!, contact));
      res.json(200, { ...updated, referralLink: `${REFERRAL_LINK_BASE}${updated.code}` });
    });

    // specs/0309 REQ-2 — aceite do aditivo, validado no servidor (`accepted: true` e a versão atual do texto).
    application.post('/reseller/me/support-addendum', ...approved, async (req: Request, res: Response) => {
      const { version } = parseBody(resellerSupportAddendumSchema, req.body);
      const updated = await this.withSupportErrors(() => this.supportService.acceptAddendum(req.resellerId!, version));
      res.json(200, { ...updated, referralLink: `${REFERRAL_LINK_BASE}${updated.code}` });
    });

    // specs/0309 REQ-24 — histórico de vínculos de suporte (cliente, início, fim, motivo).
    application.get('/reseller/me/support-agreements', ...approved, async (req: Request, res: Response) => {
      const agreements = await this.supportAgreementRepository.listByReseller(req.resellerId!);
      const restaurants = await Promise.all(agreements.map((agreement) => this.restaurantRepository.findById(agreement.restaurantId)));
      res.json(200, {
        addendumVersion: RESELLER_SUPPORT_ADDENDUM_VERSION,
        agreements: agreements.map((agreement, index) => ({
          id: agreement.id,
          restaurantId: agreement.restaurantId,
          restaurantName: restaurants[index]?.name ?? null,
          rateBps: agreement.rateBps,
          startedAt: agreement.startedAt,
          endedAt: agreement.endedAt ?? null,
          endReason: agreement.endReason ?? null,
          endNote: agreement.endNote ?? null,
        })),
      });
    });

    // specs/0361 REQ-22/AC-18 — a lista de lojas sem revendedor (`GET /reseller/me/convertible-restaurants`) e a
    // escolha da loja na conversão deixaram de existir: o revendedor não vê nenhuma loja que não seja dele. O vínculo
    // manual agora é só por convite aceito pelo dono (`POST /reseller/me/prospects/:id/invite`, specs/0361 REQ-23).
    application.patch('/reseller/me/prospects/:id/convert', ...approved, async () => {
      throw new GoneError('A conversão por escolha de loja foi substituída pelo convite: gere o link e mande ao dono da loja');
    });
  }

  private async withSupportErrors<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof ResellerSupportError) throw new ConflictError(error.message);
      throw error;
    }
  }
  /** specs/0361 REQ-8 + specs/0378 REQ-2 — o que recusa o cadastro de revendedor, antes de criar qualquer coisa. */
  private async checkResellerSignup(email: string): Promise<void> {
    // specs/0361 REQ-8 — caixa de e-mail descartável não vira revendedor.
    if (isDisposableEmail(email)) {
      throw signupRejected('DISPOSABLE_EMAIL');
    }
    const existing = await this.resellerRepository.findByEmail(email);
    if (existing) {
      throw new ConflictError('Este e-mail já está cadastrado como revendedor — entre normalmente em vez de se cadastrar de novo.');
    }
  }

  private async registerReseller(res: Response, input: { name: string; phone: string }, email: string, uid: string): Promise<void> {
    const code = await generateUniqueResellerCode(this.resellerRepository);
    // REQ-17 — zod já garantiu contractAccepted === true (REQ-18); a data do aceite é gravada
    // aqui, no momento exato em que o cadastro é efetivado.
    const reseller = await this.resellerRepository.create({
      name: input.name, email, phone: input.phone, code, contractAcceptedAt: new Date(),
      // specs/0361 REQ-1 — esta conta é a dona da revenda: entra nela mesmo antes de confirmar o e-mail.
      signupUid: uid,
      // specs/0361 REQ-19 — o painel só libera depois da aprovação do admin (Plataforma → Revendedores).
      approvalStatus: 'pendente',
    });
    res.json(201, { ...reseller, referralLink: `${REFERRAL_LINK_BASE}${reseller.code}` });
  }
}
