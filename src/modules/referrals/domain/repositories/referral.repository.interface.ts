import { IReferral, ReferralQualificationReason, ReferralStatus } from '../entities/referral.entity';

export interface IReferralRepository {
  /** specs/0361 REQ-17 — nasce `aguardando`. */
  create(input: { referrerCustomerId: string; referredRestaurantId: string; rewardCents: number }): Promise<IReferral>;
  /** Indicações de um cliente, da mais recente pra mais antiga (specs/0110 REQ-2). */
  findByReferrerCustomerId(customerId: string): Promise<IReferral[]>;
  /** Soma das recompensas `pendente` (a pagar) do cliente (saldo a receber, specs/0110 REQ-6). `aguardando` fica fora. */
  getPendingBalanceCents(customerId: string): Promise<number>;
  /** Todas as indicações de clientes, opcionalmente só de um status (painel da plataforma, REQ-8). */
  listAll(filter: { status?: ReferralStatus }): Promise<IReferral[]>;
  findById(id: string): Promise<IReferral | null>;
  /** Marca como `pago` só se estiver `pendente`, sem mexer na data de quem já estava pago (REQ-7). */
  markPaid(id: string, paidAt: Date): Promise<IReferral | null>;
  /** specs/0361 REQ-17 — indicações ainda `aguardando` (conferidas pelo worker). */
  listAwaiting(): Promise<IReferral[]>;
  /** specs/0361 REQ-17 — `aguardando` → `pendente`; `null` se já tinha saído de `aguardando`. */
  markQualified(id: string, qualifiedAt: Date, reason: ReferralQualificationReason): Promise<IReferral | null>;
}
