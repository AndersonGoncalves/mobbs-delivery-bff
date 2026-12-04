import { IOrder } from '../../orders/domain/entities/order.entity';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { formatBrasiliaDateTime } from '../../../shared/utils/brasilia-date-time';
import { stripAccents } from '../../../shared/utils/strip-accents';
import type { ReceiptLine } from './build-receipt-lines';

/** O último registro de cancelamento do histórico (motivo e hora). */
function lastCancellation(order: IOrder) {
  return [...(order.statusHistory ?? [])].reverse().find((entry) => entry.status === 'cancelado');
}

/**
 * specs/0249 S68 (REQ-68) — aviso impresso quando um pedido que já tinha saído na impressora é cancelado: a cozinha
 * não pode continuar preparando um pedido que não existe mais. Sem acentos, como o ticket normal (a impressora
 * térmica não tem a tabela de acentos configurada).
 */
export function buildCancelNoticeLines(order: IOrder, restaurant: IRestaurant): ReceiptLine[] {
  const cancellation = lastCancellation(order);
  const lines: ReceiptLine[] = [
    { text: stripAccents(restaurant.name).toUpperCase(), bold: true },
    { text: '', divider: true },
    { text: `PEDIDO #${order.orderNumber} CANCELADO`, bold: true, center: true },
    { text: '', divider: true },
  ];
  const reason = cancellation?.reason?.trim();
  lines.push({ text: `Motivo: ${reason ? stripAccents(reason) : 'nao informado'}` });
  if (cancellation?.changedAt) lines.push({ text: `Cancelado em: ${formatBrasiliaDateTime(cancellation.changedAt)}` });
  lines.push({ text: '' });
  lines.push({ text: 'NAO PREPARE NEM ENTREGUE ESTE PEDIDO', bold: true });
  lines.push({ text: '' });
  lines.push({ text: '-- BsDelivery --' });
  return lines;
}
