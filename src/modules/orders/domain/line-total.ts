import { IOrderItem } from './entities/order.entity';

export function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * specs/0379 REQ-7 — valor de uma linha do pedido: `arredondar_centavos(preço × quantidade)`. Para item por
 * unidade com preço em centavos o resultado é o mesmo de sempre; para item por peso (0,452 kg × R$ 59,90) é o
 * que o cliente vê na tela "Pesar", no cupom, na NFC-e (`valor_bruto`) e no caixa — tudo soma as linhas já
 * arredondadas, então o total do pedido sempre bate com a soma dos itens da nota.
 */
export function orderItemLineTotal(item: Pick<IOrderItem, 'unitPrice' | 'quantity'>): number {
  return roundCents(item.unitPrice * item.quantity);
}
