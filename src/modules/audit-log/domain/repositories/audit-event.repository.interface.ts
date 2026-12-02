import { AuditArea, IAuditEvent } from '../entities/audit-event.entity';

export type NewAuditEvent = Omit<IAuditEvent, 'id'>;

export interface AuditEventFilter {
  restaurantId: string;
  from?: Date;
  to?: Date;
  operatorId?: string;
  area?: AuditArea;
  /** Paginação: só eventos anteriores a este instante (cursor = `occurredAt` do último item da página). */
  before?: Date;
  limit: number;
}

/** specs/0241 REQ-2 — de propósito sem update/delete: o registro é imutável. */
export interface IAuditEventRepository {
  create(event: NewAuditEvent): Promise<void>;
  list(filter: AuditEventFilter): Promise<IAuditEvent[]>;
}
