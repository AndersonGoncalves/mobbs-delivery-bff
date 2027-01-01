import type { IOrder } from '../../orders/domain/entities/order.entity';

/**
 * specs/0380 REQ-3/D1/D6/D7 — o que impede fechar o caixa: mesas, balcão e comandas (self-service, spec 0379) em
 * andamento, de qualquer data. Delivery e retirada (inclusive totem e plataformas) não contam.
 */
export interface CloseBlockerOrder {
  orderId: string;
  orderNumber: number;
  /** "Mesa 4", "Balcão" ou "Comanda 23". */
  label: string;
  status: IOrder['status'];
  total: number;
  createdAt: string;
}

export interface CloseBlockerGroup {
  count: number;
  orders: CloseBlockerOrder[];
}

export interface CashRegisterCloseBlockers {
  mesas: CloseBlockerGroup;
  balcao: CloseBlockerGroup;
  comandas: CloseBlockerGroup;
  total: number;
}

export interface CashRegisterCloseBlockersResponse extends CashRegisterCloseBlockers {
  /** REQ-1 — `cashRegisterBlockOpenTables` da loja (padrão ligado). */
  blockEnabled: boolean;
}

type OpenOrderInput = Pick<IOrder, 'id' | 'orderNumber' | 'orderType' | 'status' | 'total' | 'createdAt' | 'tableId' | 'tableName' | 'comandaNumber'>;

const FINISHED_STATUSES: ReadonlySet<IOrder['status']> = new Set(['entregue', 'cancelado']);

function group(orders: CloseBlockerOrder[]): CloseBlockerGroup {
  return { count: orders.length, orders };
}

export function classifyOpenTables(orders: OpenOrderInput[]): CashRegisterCloseBlockers {
  const mesas: CloseBlockerOrder[] = [];
  const balcao: CloseBlockerOrder[] = [];
  const comandas: CloseBlockerOrder[] = [];
  for (const order of orders) {
    if (order.orderType !== 'table' || FINISHED_STATUSES.has(order.status)) continue;
    const base = { orderId: order.id, orderNumber: order.orderNumber, status: order.status, total: order.total, createdAt: order.createdAt };
    if (order.comandaNumber !== undefined && order.comandaNumber !== null) {
      comandas.push({ ...base, label: `Comanda ${order.comandaNumber}` });
    } else if (order.tableId) {
      mesas.push({ ...base, label: order.tableName ? `Mesa ${order.tableName}` : 'Mesa' });
    } else {
      balcao.push({ ...base, label: 'Balcão' });
    }
  }
  return { mesas: group(mesas), balcao: group(balcao), comandas: group(comandas), total: mesas.length + balcao.length + comandas.length };
}

/** REQ-5/REQ-6/REQ-9 — "2 mesas abertas, 1 balcão aberto, 3 comandas abertas" (só os grupos com pendência). */
export function describeCloseBlockers(blockers: Pick<CashRegisterCloseBlockers, 'mesas' | 'balcao' | 'comandas'>): string {
  const parts: string[] = [];
  if (blockers.mesas.count > 0) parts.push(`${blockers.mesas.count} ${blockers.mesas.count === 1 ? 'mesa aberta' : 'mesas abertas'}`);
  if (blockers.balcao.count > 0) parts.push(`${blockers.balcao.count} ${blockers.balcao.count === 1 ? 'balcão aberto' : 'balcões abertos'}`);
  if (blockers.comandas.count > 0) parts.push(`${blockers.comandas.count} ${blockers.comandas.count === 1 ? 'comanda aberta' : 'comandas abertas'}`);
  return parts.join(', ');
}
