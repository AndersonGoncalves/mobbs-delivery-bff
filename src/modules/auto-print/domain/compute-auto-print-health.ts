import { IOrder } from '../../orders/domain/entities/order.entity';

/**
 * specs/0239 REQ-2 — estado da impressão automática, base da bolinha do menu "Impressão Automática".
 * - `off`: impressão desligada (escolha do restaurante, sem alarme);
 * - `offline`: ligada, mas o bridge não consulta a fila há mais de max(3× o intervalo, 2 min);
 * - `late`: bridge consultando, mas há pedido na fila há mais de 2 min sem imprimir (impressora com problema);
 * - `ok`: ligada, bridge consultando, nada atrasado;
 * - `closed`: loja fechada (selo "Fechado", `isActive`) com o estado que seria `offline`/`late` — computador
 *   desligado à noite não é alarme.
 */
export type AutoPrintHealthState = 'off' | 'offline' | 'late' | 'ok' | 'closed';

export interface AutoPrintHealth {
  state: AutoPrintHealthState;
  lastPolledAt: string | null;
  latePendingCount: number;
}

export const AUTO_PRINT_LATE_AFTER_MS = 2 * 60_000;
const MIN_OFFLINE_AFTER_MS = 2 * 60_000;

export function autoPrintOfflineAfterMs(intervalSeconds: number): number {
  return Math.max(3 * intervalSeconds * 1000, MIN_OFFLINE_AFTER_MS);
}

/** Referência da fila: confirmação (delivery/retirada) ou fechamento da mesa — mesma de `findPendingAutoPrint`. */
function queuedSince(order: Pick<IOrder, 'orderType' | 'statusHistory' | 'tableClosedAt'> & Partial<Pick<IOrder, 'printReleaseAt'>>): number | null {
  if (order.orderType === 'table') return order.tableClosedAt ? new Date(order.tableClosedAt).getTime() : null;
  // specs/0360 REQ-22 — agendado entra na fila na liberação do cupom.
  if (order.printReleaseAt) return new Date(order.printReleaseAt).getTime();
  const confirmed = order.statusHistory.find((entry) => entry.status === 'confirmado');
  return confirmed ? new Date(confirmed.changedAt).getTime() : null;
}

export function countLatePendingOrders(
  pendingOrders: (Pick<IOrder, 'orderType' | 'statusHistory' | 'tableClosedAt'> & Partial<Pick<IOrder, 'printReleaseAt'>>)[],
  now: Date,
): number {
  const cutoff = now.getTime() - AUTO_PRINT_LATE_AFTER_MS;
  return pendingOrders.filter((order) => {
    const since = queuedSince(order);
    return since !== null && since < cutoff;
  }).length;
}

export function computeAutoPrintHealth(input: {
  enabled: boolean;
  intervalSeconds: number;
  lastPolledAt?: string;
  openNow: boolean;
  latePendingCount: number;
  now: Date;
}): AutoPrintHealth {
  const lastPolledAt = input.lastPolledAt ?? null;
  const base = { lastPolledAt, latePendingCount: input.latePendingCount };
  if (!input.enabled) return { ...base, state: 'off' };

  const silentForMs = lastPolledAt ? input.now.getTime() - new Date(lastPolledAt).getTime() : Infinity;
  const problem: AutoPrintHealthState | null =
    silentForMs > autoPrintOfflineAfterMs(input.intervalSeconds) ? 'offline' : input.latePendingCount > 0 ? 'late' : null;

  if (problem === null) return { ...base, state: 'ok' };
  return { ...base, state: input.openNow ? problem : 'closed' };
}
