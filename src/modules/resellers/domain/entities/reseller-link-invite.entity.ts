import { createHash, randomBytes } from 'crypto';

/**
 * specs/0361 REQ-23 — convite de vínculo "loja ↔ revendedor". O revendedor gera o link na conversão do prospect; o
 * dono da loja abre logado no painel e aceita ou recusa. Uso único, 7 dias. Só o hash do token fica no banco.
 * `cancelado`: substituído por um convite novo do mesmo prospect.
 */
export type ResellerLinkInviteStatus = 'pendente' | 'aceito' | 'recusado' | 'cancelado';

/** O que o revendedor vê (nunca a loja antes do aceite, REQ-23 item 5 / AC-20). */
export type ResellerInviteDisplayStatus = 'enviado' | 'aceito' | 'recusado' | 'expirado';

export const RESELLER_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface IResellerLinkInvite {
  id: string;
  resellerId: string;
  prospectId: string;
  /** sha256 (hex) do token; o token em claro só existe no link entregue ao revendedor. */
  tokenHash: string;
  status: ResellerLinkInviteStatus;
  expiresAt: Date;
  createdAt: Date;
  decidedAt?: Date;
  /** Loja que aceitou ou recusou. Nunca devolvida ao revendedor antes do aceite. */
  restaurantId?: string;
  decidedByOperatorId?: string;
}

/** 32 bytes de `crypto.randomBytes`, em base64url (cabe na URL sem escapar). */
export function generateResellerInviteToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashResellerInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isResellerInviteUsable(invite: Pick<IResellerLinkInvite, 'status' | 'expiresAt'>, now: Date): boolean {
  return invite.status === 'pendente' && invite.expiresAt.getTime() > now.getTime();
}

export function resellerInviteDisplayStatus(invite: Pick<IResellerLinkInvite, 'status' | 'expiresAt'>, now: Date): ResellerInviteDisplayStatus {
  if (invite.status === 'aceito') return 'aceito';
  if (invite.status === 'recusado') return 'recusado';
  if (invite.status === 'cancelado') return 'expirado';
  return invite.expiresAt.getTime() > now.getTime() ? 'enviado' : 'expirado';
}
