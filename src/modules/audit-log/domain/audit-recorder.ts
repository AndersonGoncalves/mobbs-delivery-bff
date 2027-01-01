import type { Request } from 'restify';

import { AuditArea, IAuditChange, IAuditTarget } from './entities/audit-event.entity';
import { IAuditEventRepository } from './repositories/audit-event.repository.interface';

/**
 * specs/0241 — fachada única do registro de atividades. Configurada uma vez no `main.ts`
 * (`configureAuditRecorder`); sem configurar (testes de controller), `recordAudit` não faz nada. Assim cada rota só
 * chama `recordAudit(req, {...})` depois do sucesso, sem mudar o construtor (e os testes) de cada controller.
 */
let repository: IAuditEventRepository | null = null;

export function configureAuditRecorder(auditRepository: IAuditEventRepository | null): void {
  repository = auditRepository;
}

export interface AuditInput {
  area: AuditArea;
  action: string;
  /** O que foi feito, em português, sem o autor (o relatório mostra quem fez à parte). Ex.: "Cancelou o pedido #45". */
  description: string;
  target?: IAuditTarget;
  changes?: IAuditChange[];
  reason?: string;
  /** REQ-5 — ação de edição: sem nenhum campo alterado, não grava. */
  onlyIfChanged?: boolean;
}

/**
 * REQ-1/REQ-3 — grava em segundo plano; erro na gravação nunca afeta a ação principal (só vai pro log). Requisição sem
 * operador (cliente do app, webhook, painel da plataforma) não gera registro.
 */
export function recordAudit(req: Request, input: AuditInput): void {
  if (!repository || !req.restaurantId || !req.operatorId || !req.operatorRole) return;
  if (input.onlyIfChanged && (!input.changes || input.changes.length === 0)) return;
  const event = {
    restaurantId: req.restaurantId,
    occurredAt: new Date(),
    actor: { operatorId: req.operatorId, name: req.operatorName, email: req.operatorEmail, role: req.operatorRole },
    area: input.area,
    action: input.action,
    description: input.description,
    ...(input.target ? { target: input.target } : {}),
    ...(input.changes && input.changes.length > 0 ? { changes: input.changes } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
  repository.create(event).catch((error: unknown) => {
    console.error('[audit-log] falha ao gravar registro de atividade:', error);
  });
}

/** specs/0362 REQ-7 — ação do painel da plataforma sobre uma loja (ex.: bloquear/desbloquear). A requisição não tem
 * operador da loja, então o autor entra como a plataforma (mesmo padrão do suporte, `SUPPORT_OPERATOR_ID`), com o
 * e-mail do admin; o registro aparece em "Atividades" da própria loja. */
export const PLATFORM_OPERATOR_ID = 'plataforma-bsdelivery';

export function recordPlatformAudit(restaurantId: string, adminEmail: string | undefined, input: Omit<AuditInput, 'onlyIfChanged'>): void {
  if (!repository) return;
  const event = {
    restaurantId,
    occurredAt: new Date(),
    actor: { operatorId: PLATFORM_OPERATOR_ID, name: 'Plataforma BsDelivery', email: adminEmail, role: 'dono' as const },
    area: input.area,
    action: input.action,
    description: input.description,
    ...(input.target ? { target: input.target } : {}),
    ...(input.changes && input.changes.length > 0 ? { changes: input.changes } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
  repository.create(event).catch((error: unknown) => {
    console.error('[audit-log] falha ao gravar registro de atividade da plataforma:', error);
  });
}

/** specs/0380 REQ-9 — ação do próprio sistema (worker sem requisição), ex.: fechamento automático do caixa adiado. */
export const SYSTEM_OPERATOR_ID = 'automatico';

export function recordSystemAudit(restaurantId: string, input: Omit<AuditInput, 'onlyIfChanged'>): void {
  if (!repository) return;
  const event = {
    restaurantId,
    occurredAt: new Date(),
    actor: { operatorId: SYSTEM_OPERATOR_ID, name: 'Automático', role: 'dono' as const },
    area: input.area,
    action: input.action,
    description: input.description,
    ...(input.target ? { target: input.target } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
  repository.create(event).catch((error: unknown) => {
    console.error('[audit-log] falha ao gravar registro de atividade do sistema:', error);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Diferença entre "antes" e "depois" (REQ-1, REQ-4, REQ-5)
// ---------------------------------------------------------------------------------------------------------------

export type AuditValueFormat = 'money' | 'moneyCents' | 'percent' | 'text';

/**
 * specs/0306 REQ-3 — `values` traduz valores fixos (enums) para o texto da tela ("automatic" → "Fechar
 * automaticamente"), tanto o valor sozinho quanto cada item de uma lista. Valor fora do mapa sai como está.
 */
export type AuditFieldSpec = string | { label: string; format?: AuditValueFormat; values?: Record<string, string> };

/** REQ-4 — nunca entram no registro, mesmo que venham no corpo. */
const SECRET_FIELD = /(token|secret|apikey|password|senha|certificate|certificado)/i;
const MAX_VALUE_LENGTH = 200;

const moneyFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function truncate(text: string): string {
  return text.length > MAX_VALUE_LENGTH ? `${text.slice(0, MAX_VALUE_LENGTH - 1)}…` : text;
}

export function formatAuditValue(value: unknown, format: AuditValueFormat = 'text'): string {
  if (value === undefined || value === null || value === '') return '(vazio)';
  if (typeof value === 'boolean') return value ? 'Ligado' : 'Desligado';
  if (typeof value === 'number') {
    if (format === 'money') return moneyFormatter.format(value);
    if (format === 'moneyCents') return moneyFormatter.format(value / 100);
    if (format === 'percent') return `${value}%`;
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    if (value.length === 0) return '(vazio)';
    return truncate(value.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', '));
  }
  if (typeof value === 'object') return truncate(JSON.stringify(value));
  return truncate(String(value));
}

/** specs/0306 REQ-3 — troca o valor (ou cada item da lista) pelo texto de `values`, quando houver. */
function translateAuditValue(value: unknown, values: Record<string, string>): unknown {
  if (typeof value === 'string') return values[value] ?? value;
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'string' ? values[item] ?? item : item));
  return value;
}

function sameValue(before: unknown, after: unknown): boolean {
  const normalize = (value: unknown) => (value === undefined || value === null || value === '' ? null : value);
  return JSON.stringify(normalize(before)) === JSON.stringify(normalize(after));
}

/**
 * Campos de `patch` cujo valor difere de `before`, com rótulo em português (`fields`). Campos sem rótulo usam o nome
 * técnico; campos com cara de segredo são sempre ignorados (REQ-4). Só olha as chaves presentes em `patch`.
 */
export function diffFields(
  before: Record<string, unknown> | null | undefined,
  patch: Record<string, unknown>,
  fields: Record<string, AuditFieldSpec> = {},
): IAuditChange[] {
  const changes: IAuditChange[] = [];
  for (const [field, after] of Object.entries(patch)) {
    if (SECRET_FIELD.test(field)) continue;
    const previous = before?.[field];
    if (sameValue(previous, after)) continue;
    const spec = fields[field];
    const label = typeof spec === 'string' ? spec : spec?.label ?? field;
    const format = typeof spec === 'object' ? spec.format : undefined;
    const values = typeof spec === 'object' ? spec.values : undefined;
    const translate = (value: unknown) => (values ? translateAuditValue(value, values) : value);
    changes.push({ field, label, from: formatAuditValue(translate(previous), format), to: formatAuditValue(translate(after), format) });
  }
  return changes;
}
