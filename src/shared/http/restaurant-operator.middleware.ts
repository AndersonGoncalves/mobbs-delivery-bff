import type { Request } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { OperatorRole } from '../../modules/restaurant-operators/domain/entities/restaurant-operator.entity';
import { IRestaurantOperatorRepository } from '../../modules/restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { isBillingBlocked } from '../../modules/billing/domain/billing';
import { IRestaurant } from '../../modules/restaurants/domain/entities/restaurant.entity';
import { BillingBlockedError } from './billing-blocked.error';
import { OperatorRemovedError } from './operator-removed.error';

declare module 'restify' {
  interface Request {
    restaurantId?: string;
    /** specs/0021-papeis-operador REQ-1 — papel do operador logado, populado aqui. */
    operatorRole?: OperatorRole;
    /** specs/0021-papeis-operador REQ-9 — id do próprio operador logado (auto-rebaixamento). */
    operatorId?: string;
    hasFullAccess?: boolean;
    /** specs/0241 — nome e e-mail do operador logado, para o registro de atividades (quem fez). */
    operatorName?: string;
    operatorEmail?: string;
  }
}

/**
 * specs/0002-autenticacao REQ-8/REQ-9 (T010/T020) — resolve o restaurante do operador logado a
 * partir do e-mail do token Firebase já validado por `firebaseAuthMiddleware` (sempre encadeado
 * depois dele). Sem vínculo ativo -> 403 (rejeitado, mesmo com token válido — a conta existe, só
 * não tem acesso a NENHUMA retaguarda). `req.restaurantId` fica disponível pras rotas
 * `/restaurants/me/...` (specs/0010), nunca resolvido por parâmetro de rota (isolamento
 * multi-tenant, plan.md de 0010).
 *
 * specs/0021-papeis-operador (plan.md, "Confirmado lendo o código real") — amplia pra também
 * anexar `req.operatorRole`/`req.operatorId`, consumidos por `requireOperatorRole` (sempre
 * encadeado depois deste middleware) pra checar permissão por módulo.
 *
 * Assinatura `async (req)`, sem `res`/`next` — mesma regra de arity do Restify que
 * `firebaseAuthMiddleware` (ver comentário lá).
 */
export function buildRestaurantOperatorMiddleware(
  repository: IRestaurantOperatorRepository,
  // specs/0042 REQ-7 — quando informado, bloqueia a retaguarda inteira de um restaurante inadimplente.
  restaurantRepository?: { findById(id: string): Promise<IRestaurant | null> },
) {
  return async function restaurantOperatorMiddleware(req: Request): Promise<void> {
    const email = req.user?.email;
    if (!email) {
      throw new ForbiddenError('Conta sem e-mail associado');
    }
    const operator = await repository.findActiveOperatorByEmail(email);
    if (!operator) {
      // specs/0249 S52 — já teve vínculo (removido/desativado) -> erro próprio, com `code: 'operator_removed'`;
      // e-mail que nunca foi operador segue com o 403 genérico de sempre.
      const previous = await repository.findByEmail(email);
      if (previous) throw new OperatorRemovedError();
      throw new ForbiddenError('E-mail sem acesso a nenhuma retaguarda');
    }
    if (restaurantRepository) {
      const restaurant = await restaurantRepository.findById(operator.restaurantId);
      if (restaurant && isBillingBlocked(restaurant.billing)) throw new BillingBlockedError();
    }
    req.restaurantId = operator.restaurantId;
    req.operatorRole = operator.role;
    req.operatorId = operator.id;
    req.hasFullAccess = operator.role === 'gerente' && operator.hasFullAccess === true;
    req.operatorName = operator.name;
    req.operatorEmail = operator.email;
  };
}
