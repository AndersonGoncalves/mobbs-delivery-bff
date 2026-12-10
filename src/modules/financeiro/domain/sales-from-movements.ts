import { ICashMovementEntry } from './entities/cash-register.entity';

/**
 * specs/0276-ajustes-valores-caixa REQ-1 — "Vendas de mesa e balcão" / "Vendas de delivery/retirada"
 * de uma sessão, calculadas pelos lançamentos (o razão do caixa), na mesma regra da tela
 * `CashRegisterPage.tsx` (web): mesa/balcão = `orderId` + `paymentId`; delivery/retirada = `orderId`
 * sem `paymentId`; saída (estorno/troco) subtrai. Sessão fechada: só o que entrou até o fechamento
 * (os tardios ficam de fora, iguais à tela). Antes o fechamento somava os pedidos entregues no período
 * (`getDeliverySalesBetween`), que ignora a regra do Pix/cartão online (entra na confirmação) e por
 * isso divergia da tela e do comprovante.
 */
export function salesFromMovements(
  movements: Pick<ICashMovementEntry, 'type' | 'amount' | 'orderId' | 'paymentId' | 'createdAt'>[],
  closedAt?: Date | string,
): { tableSales: number; deliverySales: number } {
  const limit = closedAt ? new Date(closedAt).getTime() : undefined;
  let tableSales = 0;
  let deliverySales = 0;
  for (const movement of movements) {
    if (!movement.orderId) continue;
    if (limit !== undefined && new Date(movement.createdAt).getTime() > limit) continue;
    const signed = movement.type === 'entrada' ? movement.amount : -movement.amount;
    if (movement.paymentId) tableSales += signed;
    else deliverySales += signed;
  }
  return { tableSales: round2(tableSales), deliverySales: round2(deliverySales) };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
