import type { Request, Response, Server } from 'restify';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import type { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import type { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { findSimilarSignups, SIMILAR_SIGNUPS_WINDOW_MS } from '../../restaurants/domain/similar-signups';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0361 REQ-9 — aviso "Cadastros parecidos" do painel da plataforma: lojas criadas nas últimas 24 h que têm o
 * mesmo IP, WhatsApp, domínio de e-mail do dono (fora provedores comuns) ou navegador idêntico. Só leitura, só admin.
 */
export class PlatformSimilarSignupsController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: Pick<IRestaurantRepository, 'listSignupsSince'>,
    private readonly operatorRepository: Pick<IRestaurantOperatorRepository, 'listOwnersByRestaurantIds'>,
    private readonly platformAdminMiddleware: AsyncHandler,
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.get('/platform/similar-signups', firebaseAuthMiddleware, this.platformAdminMiddleware, async (_req: Request, res: Response) => {
      const since = new Date(this.now().getTime() - SIMILAR_SIGNUPS_WINDOW_MS);
      const signups = await this.restaurantRepository.listSignupsSince(since);
      const owners = await this.operatorRepository.listOwnersByRestaurantIds(signups.map((signup) => signup.id));
      // O dono que criou a loja (o mais antigo) representa o e-mail do cadastro.
      const ownerEmailByRestaurant = new Map<string, string>();
      for (const owner of [...owners].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) {
        if (!ownerEmailByRestaurant.has(owner.restaurantId)) ownerEmailByRestaurant.set(owner.restaurantId, owner.email);
      }
      const groups = findSimilarSignups(signups.map((signup) => ({ ...signup, ownerEmail: ownerEmailByRestaurant.get(signup.id) })));
      res.json(200, { windowHours: SIMILAR_SIGNUPS_WINDOW_MS / 3_600_000, groups });
    });
  }
}
