import type { Request, Response, Server } from 'restify';
import { ConflictError, NotFoundError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerCommissionRepository } from '../domain/repositories/reseller-commission.repository.interface';
import { generateUniqueResellerCode } from '../domain/generate-reseller-code';
import { createResellerSchema, endSupportAgreementSchema, resellerApprovalSchema, resellerProgramSettingsSchema, setResellerActiveSchema } from './resellers.schemas';
import { resellerApprovalStatus } from '../domain/entities/reseller.entity';
import { buildCommissionsSummary, parseCommissionsFilter } from './build-commissions-summary';
import type { IResellerSupportAgreementRepository } from '../domain/repositories/reseller-support-agreement.repository.interface';
import type { IResellerAuditEventRepository } from '../domain/entities/reseller-audit-event.entity';
import type { IResellerProgramSettingsRepository } from '../domain/entities/reseller-program-settings';
import { ResellerSupportError, supportEnablementIssues, type ResellerSupportService } from '../domain/services/reseller-support.service';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0189-painel-revenda REQ-12 a REQ-16 — painel administrativo (`painel.bsdelivery.com.br`):
 * cadastra revendedores, lista com contagens, abre o detalhe completo de um, ativa/inativa.
 * Protegido pelo mesmo `platformAdminMiddleware` de `PlatformController` (`PLATFORM_ADMIN_EMAILS`).
 */
export class PlatformResellersController extends BaseRouter {
  constructor(
    private readonly resellerRepository: IResellerRepository,
    private readonly prospectRepository: IResellerProspectRepository,
    private readonly clientRepository: IResellerClientRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly commissionRepository: IResellerCommissionRepository,
    private readonly platformAdminMiddleware: AsyncHandler,
    // specs/0309 — suporte pelo revendedor.
    private readonly supportAgreementRepository: IResellerSupportAgreementRepository,
    private readonly supportService: ResellerSupportService,
    private readonly programSettingsRepository: IResellerProgramSettingsRepository,
    private readonly auditRepository: IResellerAuditEventRepository,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const adminAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.platformAdminMiddleware];

    // REQ-13 — nome, e-mail, status, contagem de prospects e de clientes efetivados.
    application.get('/platform/resellers', ...adminAuthenticated, async (_req: Request, res: Response) => {
      const resellers = await this.resellerRepository.listAll();
      const rows = await Promise.all(resellers.map(async (reseller) => ({
        ...reseller,
        // specs/0361 REQ-19 — ausente = aprovado.
        approvalStatus: resellerApprovalStatus(reseller),
        prospectsCount: (await this.prospectRepository.listByReseller(reseller.id)).length,
        clientsCount: await this.clientRepository.countByReseller(reseller.id),
      })));
      res.json(200, rows);
    });

    // REQ-2/REQ-15.
    application.post('/platform/resellers', ...adminAuthenticated, async (req: Request, res: Response) => {
      const input = parseBody(createResellerSchema, req.body);
      const code = await generateUniqueResellerCode(this.resellerRepository);
      const reseller = await this.resellerRepository.create({ ...input, code });
      res.json(201, reseller);
    });

    // REQ-14 — dados do revendedor + prospects completos + clientes efetivados completos.
    application.get('/platform/resellers/:id', ...adminAuthenticated, async (req: Request, res: Response) => {
      const reseller = await this.resellerRepository.findById(req.params.id);
      if (!reseller) throw new NotFoundError('Revendedor não encontrado');

      const [prospects, clients, actives] = await Promise.all([
        this.prospectRepository.listByReseller(reseller.id),
        this.clientRepository.listByReseller(reseller.id),
        this.supportAgreementRepository.listActiveByReseller(reseller.id),
      ]);
      const activeByRestaurant = new Map(actives.map((agreement) => [agreement.restaurantId, agreement]));
      const restaurants = await Promise.all(clients.map((client) => this.restaurantRepository.findById(client.restaurantId)));

      res.json(200, {
        reseller: { ...reseller, approvalStatus: resellerApprovalStatus(reseller) },
        // specs/0309 REQ-4 — o que falta para poder ligar o suporte (vazio = habilitado).
        supportIssues: supportEnablementIssues(reseller),
        prospects,
        clients: clients.map((client, index) => ({
          id: client.id,
          restaurantId: client.restaurantId,
          restaurantName: restaurants[index]?.name ?? null,
          origin: client.origin,
          createdAt: client.createdAt,
          // specs/0309 REQ-22.
          support: activeByRestaurant.has(client.restaurantId)
            ? { byReseller: true, since: activeByRestaurant.get(client.restaurantId)!.startedAt, rateBps: activeByRestaurant.get(client.restaurantId)!.rateBps }
            : { byReseller: false },
        })),
      });
    });

    // specs/0361 REQ-19 — aprova ou recusa o autocadastro do revendedor.
    application.patch('/platform/resellers/:id/approval', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { decision } = parseBody(resellerApprovalSchema, req.body);
      const updated = await this.resellerRepository.setApproval(
        req.params.id, decision === 'aprovar' ? 'aprovado' : 'recusado', req.user!.email!, new Date(),
      );
      if (!updated) throw new NotFoundError('Revendedor não encontrado');
      res.json(200, { ...updated, approvalStatus: resellerApprovalStatus(updated) });
    });

    // REQ-16.
    application.patch('/platform/resellers/:id/active', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { isActive } = parseBody(setResellerActiveSchema, req.body);
      const updated = await this.resellerRepository.setActive(req.params.id, isActive);
      if (!updated) throw new NotFoundError('Revendedor não encontrado');
      // specs/0309 REQ-6 — inativar devolve o suporte de todos os clientes à plataforma (reativar não religa).
      if (!isActive) await this.supportService.endAllForReseller(updated.id);
      res.json(200, updated);
    });

    // specs/0205-comissao-revendedor REQ-13 — comissões de qualquer revendedor + totais.
    application.get('/platform/resellers/:id/commissions', ...adminAuthenticated, async (req: Request, res: Response) => {
      const reseller = await this.resellerRepository.findById(req.params.id);
      if (!reseller) throw new NotFoundError('Revendedor não encontrado');
      res.json(200, await buildCommissionsSummary(
        reseller.id, this.commissionRepository, this.restaurantRepository, parseCommissionsFilter(req.query as Record<string, unknown>),
      ));
    });

    // specs/0309 REQ-3/REQ-4/REQ-7 — liga o suporte pelo revendedor para um cliente dele.
    application.post('/platform/resellers/:id/clients/:restaurantId/support-agreement', ...adminAuthenticated, async (req: Request, res: Response) => {
      const agreement = await this.withSupportErrors(() =>
        this.supportService.start(req.params.id, req.params.restaurantId, req.user!.email!));
      res.json(201, agreement);
    });

    // specs/0309 REQ-5 — devolve o suporte à plataforma, com motivo.
    application.del('/platform/resellers/:id/clients/:restaurantId/support-agreement', ...adminAuthenticated, async (req: Request, res: Response) => {
      const input = parseBody(endSupportAgreementSchema, req.body);
      const agreement = await this.withSupportErrors(() =>
        this.supportService.end(req.params.id, req.params.restaurantId, input, { kind: 'admin', email: req.user!.email! }));
      res.json(200, agreement);
    });

    // specs/0309 REQ-25 — histórico (somente leitura).
    application.get('/platform/resellers/:id/audit', ...adminAuthenticated, async (req: Request, res: Response) => {
      const reseller = await this.resellerRepository.findById(req.params.id);
      if (!reseller) throw new NotFoundError('Revendedor não encontrado');
      const events = await this.auditRepository.listByReseller(reseller.id);
      const restaurantIds = [...new Set(events.map((event) => event.restaurantId).filter((id): id is string => Boolean(id)))];
      const restaurants = await Promise.all(restaurantIds.map((id) => this.restaurantRepository.findById(id)));
      const nameById = new Map(restaurantIds.map((id, index) => [id, restaurants[index]?.name ?? null]));
      res.json(200, events.map((event) => ({ ...event, restaurantName: event.restaurantId ? nameById.get(event.restaurantId) ?? null : null })));
    });

    // specs/0309 REQ-8 — percentual da modalidade (vale para vínculos ligados depois).
    application.get('/platform/reseller-program-settings', ...adminAuthenticated, async (_req: Request, res: Response) => {
      res.json(200, await this.programSettingsRepository.get());
    });

    application.put('/platform/reseller-program-settings', ...adminAuthenticated, async (req: Request, res: Response) => {
      const { supportRateBps } = parseBody(resellerProgramSettingsSchema, req.body);
      res.json(200, await this.supportService.updateProgramRate(supportRateBps, req.user!.email!));
    });

    // REQ-11 — mesmo padrão idempotente de `PlatformReferralsController` (`markPaid` só troca
    // status/data se ainda `pendente`; cancelada não pode ser paga).
    application.patch('/platform/resellers/commissions/:commissionId/paid', ...adminAuthenticated, async (req: Request, res: Response) => {
      const commission = await this.commissionRepository.findById(req.params.commissionId);
      if (!commission) throw new NotFoundError('Comissão não encontrada');
      if (commission.status === 'cancelada') throw new ConflictError('Comissão cancelada não pode ser marcada como paga');

      const updated = await this.commissionRepository.markPaid(commission.id, new Date());
      res.json(200, updated ?? commission);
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
}
