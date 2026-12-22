import type { Request, Response, Server } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { type AuthenticatedUser, firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { GoogleLoginRequiredError, isEmailTrusted, isGoogleLogin } from '../../../shared/http/email-verification';
import { isSupportEmail, type ResellerSupportAccess } from '../../../shared/http/support-access';
import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

/** specs/0254 REQ-9 — no máximo esta quantidade por busca; o total real vai em `X-Total-Count`. */
export const SUPPORT_RESTAURANTS_LIMIT = 50;

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * specs/0254 REQ-2 — a retaguarda pergunta se o login é de suporte (`GET /support-access/me`) e, se for, lista todos os
 * restaurantes para escolher (`GET /support-access/restaurants?search=`). Só exige o login Firebase: o suporte não tem
 * cadastro de operador.
 */
export class SupportAccessController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: { listAll(): Promise<IRestaurant[]> },
    private readonly supportEmails: string[],
    // specs/0309 REQ-21 — revendedor que faz o suporte de clientes: só vê esses clientes na escolha.
    private readonly resellerSupport?: ResellerSupportAccess,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    // specs/0309 REQ-21 — `platform` (todos os restaurantes) ou `reseller` (só os clientes com vínculo de suporte ativo).
    // specs/0361 — suporte só com login Google (REQ-2); revendedor com senha sem e-mail confirmado só se a conta cadastrou a
    // revenda (REQ-1). Sem isso, `GET /support-access/me` responde "não é suporte" e a lista recusa.
    const resolveKind = async (user: AuthenticatedUser | undefined): Promise<{ kind: 'platform' } | { kind: 'reseller'; restaurantIds: string[] } | null> => {
      const email = user?.email;
      if (isSupportEmail(email, this.supportEmails)) return isGoogleLogin(user) ? { kind: 'platform' } : null;
      if (email && this.resellerSupport) {
        const restaurantIds = await this.resellerSupport.listRestaurantIds(email, isEmailTrusted(user) ? undefined : user?.uid);
        if (restaurantIds.length > 0) return { kind: 'reseller', restaurantIds };
      }
      return null;
    };

    application.get('/support-access/me', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const access = await resolveKind(req.user);
      res.json(200, access ? { isSupport: true, kind: access.kind } : { isSupport: false });
    });

    application.get('/support-access/restaurants', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const access = await resolveKind(req.user);
      if (!access && isSupportEmail(req.user?.email, this.supportEmails)) throw new GoogleLoginRequiredError();
      if (!access) throw new ForbiddenError('Acesso restrito ao suporte');
      const search = typeof req.query?.search === 'string' ? normalize(req.query.search.trim()) : '';
      const allowed = access.kind === 'reseller' ? new Set(access.restaurantIds) : null;
      const restaurants = (await this.restaurantRepository.listAll()).filter((restaurant) => !allowed || allowed.has(restaurant.id));
      const matches = restaurants
        .filter((restaurant) => !search || normalize(restaurant.name).includes(search) || restaurant.slug.includes(search))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      // REQ-9 — a lista pode crescer: só os primeiros, e o total para a tela pedir uma busca mais específica.
      res.header('X-Total-Count', String(matches.length));
      const rows = matches
        .slice(0, SUPPORT_RESTAURANTS_LIMIT)
        .map((restaurant) => ({
          id: restaurant.id,
          name: restaurant.name,
          slug: restaurant.slug,
          logoUrl: restaurant.logoUrl ?? null,
          isActive: restaurant.isActive,
        }));
      res.json(200, rows);
    });
  }
}
