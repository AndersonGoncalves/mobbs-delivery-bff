import type { Request, Response, Server } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { parseBody } from '../../../shared/http/validate';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { RappiStoreBindingService, toRappiBindingView } from '../domain/rappi-store-binding.service';
import { saveRappiStoreSchema } from './rappi-onboarding.schemas';
import { toRappiBindingHttpError } from './rappi-binding-errors';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

export const RAPPI_DISABLED_MESSAGE = 'A integração com a Rappi ainda não está disponível.';

/**
 * specs/0308-integracao-rappi REQ-2/REQ-3/REQ-13 — o dono informa o Store ID da loja Rappi (mesmo
 * molde do iFood pós-`specs/0236`: credencial só da plataforma). O status volta em
 * `GET /restaurants/me` (`rappiStoreId`/`rappiStoreName`/`rappiConnectedAt`). Com o switch global
 * desligado, vincular é recusado (plan.md ADR-3); desvincular continua permitido.
 */
export class RappiOnboardingController extends BaseRouter {
  constructor(
    private readonly bindingService: RappiStoreBindingService,
    private readonly platformConfigRepository: IPlatformConfigRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [firebaseAuthMiddleware, this.restaurantOperatorMiddleware, requireOperatorRole('dono')];

    application.put('/restaurants/me/rappi/store', ...operatorAuthenticated, async (req: Request, res: Response) => {
      if (!(await this.platformConfigRepository.isRappiIntegrationEnabled())) throw new ForbiddenError(RAPPI_DISABLED_MESSAGE);
      const input = parseBody(saveRappiStoreSchema, req.body);
      try {
        const restaurant = await this.bindingService.bind(req.restaurantId!, input.storeId);
        res.json(200, toRappiBindingView(restaurant));
      } catch (error) {
        throw toRappiBindingHttpError(error);
      }
    });

    application.del('/restaurants/me/rappi/store', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.bindingService.unbind(req.restaurantId!);
      res.send(204);
    });
  }
}
