/** specs/0309 REQ-25 — ações registradas no histórico do revendedor (painel da plataforma). */
export type ResellerAuditAction =
  | 'support_agreement_started'
  | 'support_agreement_ended'
  | 'support_contact_changed'
  | 'support_addendum_accepted'
  | 'program_rate_changed';

export interface ResellerAuditActor {
  kind: 'admin' | 'reseller' | 'system';
  email?: string;
}

/** Registro imutável (sem update/delete/TTL — é registro financeiro). `resellerId` ausente só em
 * `program_rate_changed`, que é da plataforma inteira. */
export interface IResellerAuditEvent {
  id: string;
  resellerId?: string;
  restaurantId?: string;
  occurredAt: Date;
  actor: ResellerAuditActor;
  action: ResellerAuditAction;
  changes: { field: string; from: unknown; to: unknown }[];
}

export interface IResellerAuditEventRepository {
  create(input: Omit<IResellerAuditEvent, 'id'>): Promise<IResellerAuditEvent>;
  /** Eventos do revendedor + as mudanças do percentual da plataforma, mais recentes primeiro. */
  listByReseller(resellerId: string): Promise<IResellerAuditEvent[]>;
}
