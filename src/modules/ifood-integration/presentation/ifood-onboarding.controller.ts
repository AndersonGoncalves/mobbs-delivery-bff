import type { Request, Response, Server } from 'restify';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { BadRequestError } from 'restify-errors';
import { isIFoodPlatformAppConfigured } from '../domain/ifood-credentials';
import { IFOOD_PLATFORM_APP_MISSING_MESSAGE, saveIFoodMerchantSchema } from './ifood-onboarding.schemas';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/**
 * specs/0090-integracao-ifood REQ-9 / specs/0236 — vínculo do restaurante com o iFood (só o Merchant ID),
 * restrito a dono/gerente (mesmo padrão de `AsaasOnboardingController`). Status
 * conectado/desconectado é lido direto de `GET /restaurants/me` (`ifoodMerchantId`/
 * `ifoodConnectedAt` já voltam ali via `toOperatorRestaurant` — `ifoodClientSecret` nunca volta),
 * sem precisar de uma rota de status dedicada.
 */
export class IFoodOnboardingController extends BaseRouter {
  constructor(
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono'),
    ];

    application.post('/restaurants/me/ifood/credentials', ...operatorAuthenticated, async (req: Request, res: Response) => {
      // specs/0236 REQ-2/REQ-3 — só o Merchant ID; o app é o da plataforma (credenciais próprias antigas saem).
      const input = parseBody(saveIFoodMerchantSchema, req.body);
      if (!isIFoodPlatformAppConfigured()) throw new BadRequestError(IFOOD_PLATFORM_APP_MISSING_MESSAGE);
      await this.restaurantRepository.saveIFoodCredentials(req.restaurantId!, input);
      res.json(200, { ifoodMerchantId: input.ifoodMerchantId, connected: true });
    });

    application.del('/restaurants/me/ifood/credentials', ...operatorAuthenticated, async (req: Request, res: Response) => {
      await this.restaurantRepository.disconnectIFood(req.restaurantId!);
      res.send(204);
    });
  }
}
