/** specs/0309 REQ-5 — motivo do encerramento do vínculo de suporte. */
export type SupportAgreementEndReason = 'pedido_revendedor' | 'pedido_restaurante' | 'qualidade' | 'revendedor_inativado' | 'outro';

/**
 * specs/0309 REQ-3/REQ-5/REQ-7 — período em que o suporte de um cliente (`IResellerClient`) foi feito pelo
 * revendedor que o vendeu. Um documento por período; encerrado nunca é editado nem reaberto (religar cria outro).
 * `rateBps` é o percentual da plataforma congelado no momento de ligar (4000 = 40%, REQ-8).
 */
export interface IResellerSupportAgreement {
  id: string;
  resellerId: string;
  restaurantId: string;
  resellerClientId: string;
  rateBps: number;
  startedAt: Date;
  startedBy: string;
  endedAt?: Date;
  endedBy?: string;
  endReason?: SupportAgreementEndReason;
  endNote?: string;
}
