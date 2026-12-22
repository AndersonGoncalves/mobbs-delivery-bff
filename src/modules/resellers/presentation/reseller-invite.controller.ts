import type { Request, Response, Server } from 'restify';
import { ConflictError, ForbiddenError, GoneError, NotFoundError } from 'restify-errors';
import { z } from 'zod';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { parseBody } from '../../../shared/http/validate';
import { requireOwnerRole } from '../../../shared/http/require-operator-role.middleware';
import { SUPPORT_OPERATOR_ID } from '../../../shared/http/support-access';
import { recordAudit } from '../../audit-log/domain/audit-recorder';
import { IReseller, resellerApprovalStatus } from '../domain/entities/reseller.entity';
import {
  generateResellerInviteToken,
  hashResellerInviteToken,
  IResellerLinkInvite,
  isResellerInviteUsable,
  RESELLER_INVITE_TTL_MS,
  resellerInviteDisplayStatus,
} from '../domain/entities/reseller-link-invite.entity';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';
import { IResellerClientRepository } from '../domain/repositories/reseller-client.repository.interface';
import { IResellerLinkInviteRepository } from '../domain/repositories/reseller-link-invite.repository.interface';
import { IResellerProspectRepository } from '../domain/repositories/reseller-prospect.repository.interface';
import { buildResellerApprovalGuard } from './reseller-approval.guard';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

const inviteTokenSchema = z.object({ token: z.string().trim().min(20).max(200) });

/** O que a loja vê do convite: `valido` é o único estado em que dá para aceitar ou recusar. */
type InviteStateForRestaurant = 'valido' | 'expirado' | 'usado' | 'recusado' | 'invalido';

/**
 * specs/0361 REQ-23/REQ-24 — vínculo manual loja ↔ revendedor só por convite aceito pelo dono.
 *
 * Revendedor (aprovado): gera o link na conversão do prospect e acompanha "enviado / aceito / recusado / expirado",
 * sem saber qual loja até o aceite (AC-20). Loja (logada no painel): vê o revendedor e, se for o Dono, aceita ou
 * recusa; Gerente, outros papéis e o suporte da plataforma → 403 "peça ao dono". O token vai no corpo (POST), nunca
 * na URL do BFF, para não parar em log.
 */
export class ResellerInviteController extends BaseRouter {
  constructor(
    private readonly resellerRepository: IResellerRepository,
    private readonly prospectRepository: IResellerProspectRepository,
    private readonly clientRepository: IResellerClientRepository,
    private readonly inviteRepository: IResellerLinkInviteRepository,
    private readonly resellerMiddleware: AsyncHandler,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const resellerApproved: AsyncHandler[] = [firebaseAuthMiddleware, this.resellerMiddleware, buildResellerApprovalGuard(this.resellerRepository)];
    const operator: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware];
    const owner: AsyncHandler[] = [...operator, requireOwnerRole(), rejectPlatformSupport];

    // REQ-23 item 1 — gera (ou troca) o link do convite deste prospect. O token em claro só sai nesta resposta.
    application.post('/reseller/me/prospects/:id/invite', ...resellerApproved, async (req: Request, res: Response) => {
      const prospect = await this.prospectRepository.findById(req.params.id);
      if (!prospect || prospect.resellerId !== req.resellerId) throw new NotFoundError('Prospect não encontrado');
      if (prospect.status !== 'em_prospeccao') throw new ConflictError('Este prospect já foi convertido');

      await this.inviteRepository.cancelPendingByProspect(prospect.id);
      const token = generateResellerInviteToken();
      const now = this.now();
      const invite = await this.inviteRepository.create({
        resellerId: req.resellerId!,
        prospectId: prospect.id,
        tokenHash: hashResellerInviteToken(token),
        expiresAt: new Date(now.getTime() + RESELLER_INVITE_TTL_MS),
      });
      res.json(201, { token, ...toResellerView(invite, now) });
    });

    // REQ-23 item 5 / AC-20 — situação do convite mais recente de cada prospect, sem nenhum dado da loja.
    application.get('/reseller/me/prospect-invites', ...resellerApproved, async (req: Request, res: Response) => {
      const now = this.now();
      const invites = await this.inviteRepository.listLatestByReseller(req.resellerId!);
      res.json(200, invites.map((invite) => toResellerView(invite, now)));
    });

    // REQ-23 item 2 — a loja logada vê de quem é o convite e se pode decidir.
    application.post('/restaurants/me/reseller-invite/preview', ...operator, async (req: Request, res: Response) => {
      const { token } = parseBody(inviteTokenSchema, req.body);
      const invite = await this.findInviteOrThrow(token);
      const reseller = await this.resellerRepository.findById(invite.resellerId);
      const existingClient = await this.clientRepository.findByRestaurantId(req.restaurantId!);
      const isOwner = req.operatorRole === 'dono' && req.operatorId !== SUPPORT_OPERATOR_ID;
      res.json(200, {
        state: this.stateForRestaurant(invite, reseller),
        reseller: reseller ? resellerPublicView(reseller) : null,
        expiresAt: invite.expiresAt,
        // REQ-23 item 4 — "Esta loja já tem revendedor".
        restaurantHasReseller: existingClient !== null,
        alreadyLinkedToThisReseller: existingClient?.resellerId === invite.resellerId,
        canDecide: isOwner,
      });
    });

    // REQ-23 item 3 / AC-19 — aceite do Dono: nasce o vínculo `convite` e o prospect vira convertido.
    application.post('/restaurants/me/reseller-invite/accept', ...owner, async (req: Request, res: Response) => {
      const { token } = parseBody(inviteTokenSchema, req.body);
      const invite = await this.findInviteOrThrow(token);
      const reseller = await this.resellerRepository.findById(invite.resellerId);
      this.assertDecidable(invite, reseller);
      const prospect = await this.prospectRepository.findById(invite.prospectId);
      if (!prospect || prospect.resellerId !== invite.resellerId || prospect.status !== 'em_prospeccao') {
        throw new GoneError('Este convite não é mais válido. Peça um novo ao revendedor.');
      }
      const restaurantId = req.restaurantId!;
      if (await this.clientRepository.findByRestaurantId(restaurantId)) {
        throw new ConflictError('Esta loja já tem revendedor');
      }

      const claimed = await this.inviteRepository.decide(invite.id, 'aceito', restaurantId, req.operatorId!, this.now());
      if (!claimed) throw new GoneError('Este convite já foi usado ou expirou. Peça um novo ao revendedor.');
      try {
        await this.clientRepository.create({ resellerId: invite.resellerId, restaurantId, origin: 'convite' });
      } catch (error) {
        // Índice único de `restaurantId`: outro vínculo nasceu ao mesmo tempo. O convite volta a valer.
        await this.inviteRepository.reopen(invite.id);
        if ((error as { code?: number }).code === 11000) throw new ConflictError('Esta loja já tem revendedor');
        throw error;
      }
      await this.prospectRepository.markConverted(prospect.id, invite.resellerId, restaurantId);

      recordAudit(req, {
        area: 'configuracoes',
        action: 'reseller.invite_accepted',
        description: `Vinculou a loja ao revendedor ${reseller!.name}`,
        target: { type: 'revendedor', id: reseller!.id, label: reseller!.name },
      });
      res.json(200, { state: 'aceito', reseller: resellerPublicView(reseller!) });
    });

    // REQ-23 item 3 — recusa do Dono: o convite morre.
    application.post('/restaurants/me/reseller-invite/decline', ...owner, async (req: Request, res: Response) => {
      const { token } = parseBody(inviteTokenSchema, req.body);
      const invite = await this.findInviteOrThrow(token);
      const reseller = await this.resellerRepository.findById(invite.resellerId);
      if (!isResellerInviteUsable(invite, this.now())) throw new GoneError('Este convite já foi usado ou expirou.');

      const declined = await this.inviteRepository.decide(invite.id, 'recusado', req.restaurantId!, req.operatorId!, this.now());
      if (!declined) throw new GoneError('Este convite já foi usado ou expirou.');
      const name = reseller?.name ?? 'revendedor';
      recordAudit(req, {
        area: 'configuracoes',
        action: 'reseller.invite_declined',
        description: `Recusou o convite de vínculo do revendedor ${name}`,
        target: { type: 'revendedor', id: invite.resellerId, label: name },
      });
      res.json(200, { state: 'recusado' });
    });
  }

  private async findInviteOrThrow(token: string): Promise<IResellerLinkInvite> {
    const invite = await this.inviteRepository.findByTokenHash(hashResellerInviteToken(token));
    if (!invite) throw new NotFoundError('Convite não encontrado. Confira o link com o revendedor.');
    return invite;
  }

  private stateForRestaurant(invite: IResellerLinkInvite, reseller: IReseller | null): InviteStateForRestaurant {
    if (!reseller || !reseller.isActive || resellerApprovalStatus(reseller) !== 'aprovado') return 'invalido';
    if (invite.status === 'aceito') return 'usado';
    if (invite.status === 'recusado') return 'recusado';
    return isResellerInviteUsable(invite, this.now()) ? 'valido' : 'expirado';
  }

  private assertDecidable(invite: IResellerLinkInvite, reseller: IReseller | null): void {
    const state = this.stateForRestaurant(invite, reseller);
    if (state === 'valido') return;
    if (state === 'invalido') throw new GoneError('Este convite não é mais válido. Peça um novo ao revendedor.');
    throw new GoneError('Este convite já foi usado ou expirou. Peça um novo ao revendedor.');
  }
}

/** REQ-23 item 2 — "peça ao dono": o suporte da plataforma entra como Dono virtual, mas não decide pela loja. */
async function rejectPlatformSupport(req: Request): Promise<void> {
  if (req.operatorId === SUPPORT_OPERATOR_ID) throw new ForbiddenError('Só o dono da loja pode aceitar ou recusar o convite');
}

/** Nome e contato do revendedor que a loja vê no convite. */
function resellerPublicView(reseller: IReseller) {
  return {
    name: reseller.name,
    phone: reseller.supportContact?.whatsapp ?? reseller.phone,
    email: reseller.supportContact?.email ?? reseller.email,
  };
}

/** AC-20 — o revendedor nunca recebe `restaurantId` aqui; depois do aceite a loja aparece em "Clientes". */
function toResellerView(invite: IResellerLinkInvite, now: Date) {
  return {
    id: invite.id,
    prospectId: invite.prospectId,
    status: resellerInviteDisplayStatus(invite, now),
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
  };
}
