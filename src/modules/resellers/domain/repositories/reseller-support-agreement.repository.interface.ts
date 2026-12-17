import type { IResellerSupportAgreement, SupportAgreementEndReason } from '../entities/reseller-support-agreement.entity';

export interface IResellerSupportAgreementRepository {
  create(input: {
    resellerId: string;
    restaurantId: string;
    resellerClientId: string;
    rateBps: number;
    startedAt: Date;
    startedBy: string;
  }): Promise<IResellerSupportAgreement>;
  /** REQ-7 — no máximo um ativo por restaurante. */
  findActiveByRestaurant(restaurantId: string): Promise<IResellerSupportAgreement | null>;
  /** Q3 — o vínculo que cobria aquele instante (`startedAt <= date` e sem fim ou fim depois de `date`). */
  findCoveringDate(restaurantId: string, date: Date): Promise<IResellerSupportAgreement | null>;
  /** REQ-24 — histórico, mais recente primeiro. */
  listByReseller(resellerId: string): Promise<IResellerSupportAgreement[]>;
  listActiveByReseller(resellerId: string): Promise<IResellerSupportAgreement[]>;
  /** REQ-5 — só encerra se ainda ativo; `null` se já estava encerrado. */
  end(id: string, input: { endedAt: Date; endedBy: string; endReason: SupportAgreementEndReason; endNote?: string }): Promise<IResellerSupportAgreement | null>;
}
