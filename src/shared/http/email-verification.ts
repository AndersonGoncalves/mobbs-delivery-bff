import { ForbiddenError } from 'restify-errors';

import type { AuthenticatedUser } from './firebase-auth.middleware';

/**
 * specs/0361 REQ-1 — conta com senha e e-mail nunca confirmado tentando um acesso decidido pelo e-mail que ela não
 * criou (operador convidado, revenda de outra conta). O handler de erro acrescenta `code: 'EMAIL_NOT_VERIFIED'`, para a
 * retaguarda abrir a tela "Confirme seu e-mail".
 */
export class EmailNotVerifiedError extends ForbiddenError {
  constructor() {
    super('Confirme seu e-mail para continuar');
    this.name = 'EmailNotVerifiedError';
  }
}

/**
 * specs/0361 REQ-2 — admin da plataforma e suporte só entram com login Google (e-mail confirmado com senha não basta).
 * Código próprio (`GOOGLE_LOGIN_REQUIRED`), e não `EMAIL_NOT_VERIFIED`: confirmar o e-mail não resolve, então a
 * retaguarda não pode oferecer "Já confirmei".
 */
export class GoogleLoginRequiredError extends ForbiddenError {
  constructor() {
    super('Este acesso exige entrar com a conta Google');
    this.name = 'GoogleLoginRequiredError';
  }
}

export const GOOGLE_SIGN_IN_PROVIDER = 'google.com';
export const PASSWORD_SIGN_IN_PROVIDER = 'password';

/**
 * specs/0361 REQ-1 — o e-mail do token só é confiável se foi confirmado ou se o login não é por senha (Google confirma o
 * e-mail pela própria conta). Só o provedor **senha** com `email_verified !== true` deixa de ser confiável.
 */
export function isEmailTrusted(user: Pick<AuthenticatedUser, 'emailVerified' | 'signInProvider'> | undefined): boolean {
  if (!user) return false;
  return user.signInProvider !== PASSWORD_SIGN_IN_PROVIDER || user.emailVerified === true;
}

/** specs/0361 REQ-2 — login Google. */
export function isGoogleLogin(user: Pick<AuthenticatedUser, 'signInProvider'> | undefined): boolean {
  return user?.signInProvider === GOOGLE_SIGN_IN_PROVIDER;
}

/**
 * specs/0361 REQ-1 — e-mail confiável passa; senão só passa se o registro foi criado por esta mesma conta
 * (`createdByUid`/`signupUid === uid`). Caso contrário, 403 `EMAIL_NOT_VERIFIED`.
 */
export function assertEmailTrustedOrOwner(user: AuthenticatedUser | undefined, ownerUid: string | undefined): void {
  if (isEmailTrusted(user)) return;
  if (user && ownerUid && ownerUid === user.uid) return;
  throw new EmailNotVerifiedError();
}

/** specs/0361 REQ-2 — admin e suporte: só login Google. */
export function assertGoogleLogin(user: AuthenticatedUser | undefined): void {
  if (!isGoogleLogin(user)) throw new GoogleLoginRequiredError();
}
