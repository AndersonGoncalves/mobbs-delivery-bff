import { IResellerLinkInvite } from '../entities/reseller-link-invite.entity';

/** specs/0361 REQ-23. */
export interface IResellerLinkInviteRepository {
  create(input: { resellerId: string; prospectId: string; tokenHash: string; expiresAt: Date }): Promise<IResellerLinkInvite>;
  /** Um convite novo do mesmo prospect substitui o anterior ainda pendente. */
  cancelPendingByProspect(prospectId: string): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<IResellerLinkInvite | null>;
  /** Uso único: só troca o status se ainda `pendente` e dentro da validade; `null` se outro pedido chegou antes. */
  decide(id: string, decision: 'aceito' | 'recusado', restaurantId: string, operatorId: string, now: Date): Promise<IResellerLinkInvite | null>;
  /** Desfaz um aceite cujo vínculo não pôde ser criado (corrida com outro revendedor). */
  reopen(id: string): Promise<void>;
  /** O convite mais recente de cada prospect do revendedor. */
  listLatestByReseller(resellerId: string): Promise<IResellerLinkInvite[]>;
}
