import type { Request, Response, Server } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { signupAccountRateLimitMiddleware } from '../../../shared/http/rate-limits';
import { accountCredentialsSchema } from '../../../shared/auth/account-credentials.schema';
import { type IFirebaseAccountService, withNewFirebaseAccount } from '../../../shared/auth/firebase-account.service';
import type { IRestaurantOperatorRepository } from '../domain/repositories/restaurant-operator.repository.interface';
import type { IResellerRepository } from '../../resellers/domain/repositories/reseller.repository.interface';

/**
 * specs/0378 REQ-10 — "Criar seu acesso" (`/criar-acesso`): o operador convidado pelo dono (ou o revendedor cadastrado
 * pela plataforma) cria a senha. Antes a web criava a conta no Firebase direto do navegador, para qualquer e-mail; agora
 * o BFF só cria a conta se o e-mail já estiver convidado (operador ativo ou revendedor), sem login (a pessoa ainda não
 * tem conta). Não cria operador nem revendedor: o vínculo já existe e é reconhecido pelo e-mail, como antes.
 */
export class CreateAccessController extends BaseRouter {
  constructor(
    private readonly restaurantOperatorRepository: IRestaurantOperatorRepository,
    private readonly resellerRepository: IResellerRepository,
    private readonly firebaseAccounts: IFirebaseAccountService,
  ) {
    super();
  }

  initializeRoutes(application: Server): void {
    application.post('/auth/create-access', signupAccountRateLimitMiddleware, async (req: Request, res: Response) => {
      const { email, password } = parseBody(accountCredentialsSchema, req.body);
      const operator = await this.restaurantOperatorRepository.findActiveOperatorByEmail(email);
      const reseller = operator ? null : await this.resellerRepository.findByEmail(email);
      if (!operator && !(reseller && reseller.isActive)) {
        throw new ForbiddenError('Este e-mail não foi convidado. Peça ao dono da loja para cadastrar você em Operadores.');
      }
      await withNewFirebaseAccount(this.firebaseAccounts, email, password, async () => {
        res.json(201, { created: true });
      });
    });
  }
}
