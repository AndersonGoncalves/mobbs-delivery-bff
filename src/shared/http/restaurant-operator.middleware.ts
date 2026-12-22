import type { Request } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { IRestaurantOperator, OperatorRole } from '../../modules/restaurant-operators/domain/entities/restaurant-operator.entity';
import { IRestaurantOperatorRepository } from '../../modules/restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { IRestaurant } from '../../modules/restaurants/domain/entities/restaurant.entity';
import { assertRestaurantNotBlocked } from './billing-blocked.error';
import { assertEmailTrustedOrOwner, assertGoogleLogin, isEmailTrusted } from './email-verification';
import { OperatorRemovedError } from './operator-removed.error';
import {
  buildResellerSupportOperator,
  buildSupportOperator,
  isSupportEmail,
  type ResellerSupportAccess,
  SUPPORT_RESTAURANT_HEADER,
  SupportRestaurantRequiredError,
} from './support-access';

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
  // specs/0254 — e-mails de suporte (`SUPPORT_EMAILS`): entram em qualquer restaurante, escolhido pelo cabeçalho.
  support?: { emails: string[]; restaurantRepository: { findById(id: string): Promise<IRestaurant | null> } },
  // specs/0309 REQ-21 — revendedor que faz o suporte do restaurante (cabeçalho X-Restaurant-Id), papel Gerente.
  resellerSupport?: ResellerSupportAccess,
) {
  return async function restaurantOperatorMiddleware(req: Request): Promise<void> {
    const email = req.user?.email;
    if (!email) {
      throw new ForbiddenError('Conta sem e-mail associado');
    }
    if (support && isSupportEmail(email, support.emails)) {
      // specs/0361 REQ-2 — o suporte só entra com login Google (antes de olhar o restaurante escolhido).
      assertGoogleLogin(req.user);
      // REQ-7 — só o suporte usa o cabeçalho; o restaurante precisa existir. REQ-5 — sem checar cobrança.
      const header = req.headers[SUPPORT_RESTAURANT_HEADER];
      const restaurantId = (Array.isArray(header) ? header[0] : header)?.trim();
      const restaurant = restaurantId ? await support.restaurantRepository.findById(restaurantId) : null;
      if (!restaurant) throw new SupportRestaurantRequiredError();
      applyOperator(req, buildSupportOperator(restaurant.id, email));
      return;
    }
    // specs/0309 REQ-21 — com o cabeçalho de restaurante, um revendedor com vínculo ativo ali entra como Gerente.
    // Checado a cada requisição: encerrar o vínculo corta o acesso na hora (AC-13). Diferente do suporte da
    // plataforma, respeita o bloqueio por cobrança (quem resolve cobrança é a plataforma).
    const headerValue = resellerSupport ? req.headers?.[SUPPORT_RESTAURANT_HEADER] : undefined;
    const requestedRestaurantId = (Array.isArray(headerValue) ? headerValue[0] : headerValue)?.trim();
    if (resellerSupport && requestedRestaurantId) {
      const access = await resellerSupport.resolve(email, requestedRestaurantId);
      if (access) {
        // specs/0361 REQ-1 — senha sem e-mail confirmado: só a conta que cadastrou a revenda.
        assertEmailTrustedOrOwner(req.user, access.signupUid);
        if (restaurantRepository) {
          const restaurant = await restaurantRepository.findById(requestedRestaurantId);
          if (restaurant) assertRestaurantNotBlocked(restaurant);
        }
        applyOperator(req, buildResellerSupportOperator(requestedRestaurantId, email, access.resellerId, access.resellerName));
        return;
      }
    }
    const operator = await repository.findActiveOperatorByEmail(email);
    if (!operator) {
      // specs/0309 REQ-21 — revendedor (sem loja própria) sem restaurante escolhido, ou com um sem vínculo ativo:
      // a retaguarda volta para a escolha "Seus clientes".
      if (resellerSupport && (await resellerSupport.listRestaurantIds(email, untrustedUid(req))).length > 0) throw new SupportRestaurantRequiredError();
      // specs/0249 S52 — já teve vínculo (removido/desativado) -> erro próprio, com `code: 'operator_removed'`;
      // e-mail que nunca foi operador segue com o 403 genérico de sempre.
      const previous = await repository.findByEmail(email);
      if (previous) throw new OperatorRemovedError();
      throw new ForbiddenError('E-mail sem acesso a nenhuma retaguarda');
    }
    // specs/0361 REQ-1 — senha com e-mail não confirmado só entra na loja que a própria conta cadastrou
    // (`createdByUid`); operador convidado precisa confirmar o e-mail (403 `EMAIL_NOT_VERIFIED`).
    assertEmailTrustedOrOwner(req.user, operator.createdByUid);
    if (restaurantRepository) {
      const restaurant = await restaurantRepository.findById(operator.restaurantId);
      if (restaurant) assertRestaurantNotBlocked(restaurant);
    }
    applyOperator(req, operator);
  };
}

/** specs/0361 REQ-1 — uid da conta quando o e-mail dela não é confiável (senha sem confirmar); senão `undefined`. */
function untrustedUid(req: Request): string | undefined {
  return isEmailTrusted(req.user) ? undefined : req.user?.uid;
}

function applyOperator(req: Request, operator: IRestaurantOperator): void {
  req.restaurantId = operator.restaurantId;
  req.operatorRole = operator.role;
  req.operatorId = operator.id;
  req.hasFullAccess = operator.role === 'gerente' && operator.hasFullAccess === true;
  req.operatorName = operator.name;
  req.operatorEmail = operator.email;
}
