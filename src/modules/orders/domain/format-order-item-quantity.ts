import { IOrderItem } from './entities/order.entity';

type QuantityItem = Pick<IOrderItem, 'quantity' | 'unitPrice' | 'soldByWeight' | 'weighedKg'>;

/** specs/0379 REQ-8 — peso em kg com 3 casas e vírgula (0,452). */
export function formatKg(kg: number): string {
  return kg.toFixed(3).replace('.', ',');
}

function moneyAscii(value: number): string {
  return `R$${value.toFixed(2).replace('.', ',')}`;
}

/** specs/0379 REQ-8 — "2x" para item por unidade, "0,452 kg" para item por peso. */
export function orderItemQuantityPrefix(item: QuantityItem): string {
  return item.soldByWeight ? `${formatKg(item.quantity)} kg` : `${item.quantity}x`;
}

/** specs/0379 REQ-8 — contagem de itens: cada pesagem conta 1 (não soma quilos com unidades). */
export function countOrderItems(items: QuantityItem[]): number {
  return items.reduce((sum, item) => sum + (item.soldByWeight ? 1 : item.quantity), 0);
}

/**
 * specs/0379 REQ-8/D8 — linhas de detalhe de um item por peso no cupom (texto sem acento):
 * "0,452 kg x R$59,90/kg" e, se a cobrança mínima foi aplicada, "Peso 0,250 kg - cobrado minimo 0,300 kg".
 * Item por unidade não tem detalhe (lista vazia).
 */
export function weighedItemDetailLines(item: QuantityItem): string[] {
  if (!item.soldByWeight) return [];
  const lines = [`${formatKg(item.quantity)} kg x ${moneyAscii(item.unitPrice)}/kg`];
  if (item.weighedKg !== undefined && item.weighedKg < item.quantity) {
    lines.push(`Peso ${formatKg(item.weighedKg)} kg - cobrado minimo ${formatKg(item.quantity)} kg`);
  }
  return lines;
}
