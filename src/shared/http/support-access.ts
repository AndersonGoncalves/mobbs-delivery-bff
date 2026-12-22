import { ForbiddenError } from 'restify-errors';

import { IRestaurantOperator } from '../../modules/restaurant-operators/domain/entities/restaurant-operator.entity';
import { parsePlatformAdminEmails } from './platform-admin.middleware';

/**
 * specs/0254 — acesso do suporte a todos os restaurantes. Os e-mails de `SUPPORT_EMAILS` entram na retaguarda de
 * qualquer restaurante sem cadastro de operador: a retaguarda escolhe o restaurante e manda o id no cabeçalho
 * `X-Restaurant-Id`; o servidor usa um operador virtual (papel Dono) com o nome "Suporte BsDelivery".
 */
export const SUPPORT_RESTAURANT_HEADER = 'x-restaurant-id';
export const SUPPORT_OPERATOR_ID = 'suporte-bsdelivery';
export const SUPPORT_OPERATOR_NAME = 'Suporte BsDelivery';

/** REQ-1 — mesma regra de `PLATFORM_ADMIN_EMAILS`: separados por vírgula, sem diferença de maiúsculas. */
export function parseSupportEmails(raw: string | undefined): string[] {
  return parsePlatformAdminEmails(raw);
}

export function isSupportEmail(email: string | undefined, supportEmails: string[]): boolean {
  return !!email && supportEmails.includes(email.trim().toLowerCase());
}

/** REQ-3/REQ-6 — operador virtual do suporte no restaurante escolhido; não existe no banco. */
export function buildSupportOperator(restaurantId: string, email: string): IRestaurantOperator {
  return {
    id: SUPPORT_OPERATOR_ID,
    restaurantId,
    email,
    name: SUPPORT_OPERATOR_NAME,
    role: 'dono',
    isActive: true,
    createdAt: new Date(0),
  };
}

/**
 * specs/0309 REQ-21 (Q7) — revendedor que faz o suporte de um cliente entra na retaguarda DESSE cliente como Gerente,
 * só enquanto o vínculo estiver ativo (checado a cada requisição). Interface aqui em `shared`, implementada em
 * `modules/resellers` e ligada no `main.ts`.
 */
export interface ResellerSupportAccess {
  /** Revendedor ativo, com vínculo de suporte ativo neste restaurante; `null` se não. `signupUid` (specs/0361 REQ-1):
   * conta que cadastrou a revenda, para aceitar senha sem e-mail confirmado só nela. */
  resolve(email: string, restaurantId: string): Promise<{ resellerId: string; resellerName: string; signupUid?: string } | null>;
  /** Ids dos restaurantes com vínculo de suporte ativo deste e-mail de revendedor (vazio se não for revendedor ativo).
   * specs/0361 REQ-1 — com `untrustedUid` (conta com senha e e-mail não confirmado), só devolve algo se a revenda foi
   * cadastrada por essa mesma conta (`signupUid === untrustedUid`). */
  listRestaurantIds(email: string, untrustedUid?: string): Promise<string[]>;
}

export const RESELLER_SUPPORT_OPERATOR_PREFIX = 'revendedor-';

/** Operador virtual do revendedor (não existe no banco): papel Gerente, sem acesso total. */
export function buildResellerSupportOperator(restaurantId: string, email: string, resellerId: string, resellerName: string): IRestaurantOperator {
  return {
    id: `${RESELLER_SUPPORT_OPERATOR_PREFIX}${resellerId}`,
    restaurantId,
    email,
    name: `Revendedor ${resellerName}`,
    role: 'gerente',
    hasFullAccess: false,
    isActive: true,
    createdAt: new Date(0),
  };
}

/** REQ-7 — suporte sem restaurante escolhido (ou com um que não existe). O handler de erro acrescenta
 * `code: 'support_restaurant_required'`, para a retaguarda abrir a escolha do restaurante. */
export class SupportRestaurantRequiredError extends ForbiddenError {
  constructor() {
    super('Escolha o restaurante para entrar como suporte');
    this.name = 'SupportRestaurantRequiredError';
  }
}
