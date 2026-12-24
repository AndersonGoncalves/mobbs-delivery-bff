import { formatScheduledFor } from '../../restaurants/domain/scheduled-orders';
import { IOrder, IOrderItemSelection } from './entities/order.entity';

export interface ScheduledSummaryItem {
  name: string;
  additionals: string[];
  quantity: number;
  notes: string[];
}

export interface ScheduledSummaryOrder {
  id: string;
  orderNumber: number;
  scheduledFor: string;
  /** "12:00" */
  time: string;
  customerName?: string;
  orderType: IOrder['orderType'];
  status: IOrder['status'];
  items: { quantity: number; name: string; additionals: string[]; notes?: string }[];
}

export interface ScheduledProductionSummary {
  date: string;
  items: ScheduledSummaryItem[];
  orders: ScheduledSummaryOrder[];
  /** Agendados do dia ainda aguardando a confirmação da loja (fora do resumo). */
  awaitingConfirmation: number;
}

function flattenSelections(selections: IOrderItemSelection[] | undefined): string[] {
  return (selections ?? []).flatMap((selection) => [
    `${selection.groupName}: ${selection.optionName}`,
    ...flattenSelections(selection.nestedSelections),
  ]);
}

/**
 * specs/0360 REQ-27 — resumo de produção de um dia: soma dos itens (por produto + adicionais) dos agendados já
 * confirmados, a lista de pedidos por horário e quantos ainda aguardam confirmação. Cancelados ficam de fora.
 */
export function buildScheduledProductionSummary(
  date: string,
  orders: (IOrder & { customer?: { name: string } })[],
): ScheduledProductionSummary {
  const confirmed = orders
    .filter((order) => order.scheduledFor && order.status !== 'cancelado' && order.status !== 'aguardandoConfirmacao')
    .sort((a, b) => new Date(a.scheduledFor!).getTime() - new Date(b.scheduledFor!).getTime() || a.orderNumber - b.orderNumber);

  const byKey = new Map<string, ScheduledSummaryItem>();
  for (const order of confirmed) {
    for (const item of order.items) {
      const additionals = flattenSelections(item.selections);
      const key = JSON.stringify([item.productName, [...additionals].sort()]);
      const entry = byKey.get(key) ?? { name: item.productName, additionals, quantity: 0, notes: [] };
      entry.quantity += item.quantity;
      if (item.notes?.trim()) entry.notes.push(`${item.notes.trim()} (#${order.orderNumber})`);
      byKey.set(key, entry);
    }
  }

  return {
    date,
    items: [...byKey.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'pt-BR')),
    orders: confirmed.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      scheduledFor: order.scheduledFor!,
      time: formatScheduledFor(order.scheduledFor!).split(' ')[1],
      ...(order.customer?.name ? { customerName: order.customer.name } : {}),
      orderType: order.orderType,
      status: order.status,
      items: order.items.map((item) => ({
        quantity: item.quantity,
        name: item.productName,
        additionals: flattenSelections(item.selections),
        ...(item.notes?.trim() ? { notes: item.notes.trim() } : {}),
      })),
    })),
    awaitingConfirmation: orders.filter((order) => order.status === 'aguardandoConfirmacao').length,
  };
}
