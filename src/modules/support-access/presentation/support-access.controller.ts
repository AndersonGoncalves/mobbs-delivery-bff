import type { Request, Response, Server } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { isSupportEmail } from '../../../shared/http/support-access';
import type { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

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
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const supportOnly: AsyncHandler = async (req) => {
      if (!isSupportEmail(req.user?.email, this.supportEmails)) throw new ForbiddenError('Acesso restrito ao suporte');
    };

    application.get('/support-access/me', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      res.json(200, { isSupport: isSupportEmail(req.user?.email, this.supportEmails) });
    });

    application.get('/support-access/restaurants', firebaseAuthMiddleware, supportOnly, async (req: Request, res: Response) => {
      const search = typeof req.query?.search === 'string' ? normalize(req.query.search.trim()) : '';
      const restaurants = await this.restaurantRepository.listAll();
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
