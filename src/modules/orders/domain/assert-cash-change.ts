import { BadRequestError } from 'restify-errors';

import { PaymentMethod } from './entities/order.entity';

/** specs/0080 REQ-4 (QA B14) — "Troco para" precisa cobrir o total. Igual ao total é aceito. */
export function assertCashChangeCoversTotal(paymentMethod: PaymentMethod, cashChangeFor: number | undefined, total: number): void {
  if (paymentMethod !== 'cash' || cashChangeFor === undefined) return;
  if (Math.round(cashChangeFor * 100) >= Math.round(total * 100)) return;
  throw new BadRequestError(`O valor para troco deve ser igual ou maior que o total do pedido (R$ ${total.toFixed(2).replace('.', ',')}).`);
}
