/** specs/0110 REQ-6/REQ-7 — recompensa fixa de R$ 100,00 por indicação. */
export const REFERRAL_REWARD_CENTS = 10000;

/**
 * specs/0110 REQ-6/REQ-7 + specs/0361 REQ-17 — situação da recompensa:
 * - `aguardando`: a loja indicada ainda não cumpriu a regra (1ª mensalidade paga, ou 30 dias ativa com 10 pedidos
 *   entregues). Não conta no saldo e não pode ser marcada como paga;
 * - `pendente`: "a pagar" — conta no saldo do cliente e o dono da plataforma já pode pagar;
 * - `pago`: quitada pelo dono da plataforma.
 */
export type ReferralStatus = 'aguardando' | 'pendente' | 'pago';

export const REFERRAL_STATUSES: readonly ReferralStatus[] = ['aguardando', 'pendente', 'pago'];

/** specs/0361 REQ-17 — qual regra liberou a recompensa. */
export type ReferralQualificationReason = 'mensalidade' | 'pedidos';

export interface IReferral {
  id: string;
  referrerCustomerId: string;
  referredRestaurantId: string;
  rewardCents: number;
  status: ReferralStatus;
  createdAt: Date;
  paidAt?: Date;
  /** specs/0361 REQ-17 — quando passou de `aguardando` para `pendente` (a pagar). */
  qualifiedAt?: Date;
  qualificationReason?: ReferralQualificationReason;
}
