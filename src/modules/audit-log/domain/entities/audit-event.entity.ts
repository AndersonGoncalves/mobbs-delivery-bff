import { OperatorRole } from '../../../restaurant-operators/domain/entities/restaurant-operator.entity';

/** specs/0241 — áreas do relatório "Atividades" (filtro da retaguarda). */
export type AuditArea = 'configuracoes' | 'operadores' | 'pedidos' | 'caixa' | 'cardapio' | 'marketing' | 'financeiro';

export const AUDIT_AREAS: readonly AuditArea[] = ['configuracoes', 'operadores', 'pedidos', 'caixa', 'cardapio', 'marketing', 'financeiro'];

export interface IAuditActor {
  operatorId: string;
  name?: string;
  email?: string;
  role: OperatorRole;
}

/** Campo alterado, já formatado como texto legível (ex. "R$ 40,00", "Ligado"). */
export interface IAuditChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface IAuditTarget {
  type: string;
  id?: string;
  label: string;
}

/**
 * specs/0241 REQ-1/REQ-2 — uma ação de um operador na retaguarda. Imutável: não existe update/delete no
 * repositório; os registros expiram sozinhos depois de 13 meses (TTL, REQ-6).
 */
export interface IAuditEvent {
  id: string;
  restaurantId: string;
  occurredAt: Date;
  actor: IAuditActor;
  area: AuditArea;
  action: string;
  description: string;
  target?: IAuditTarget;
  changes?: IAuditChange[];
  reason?: string;
}
