import { assertCashChangeCoversTotal } from './assert-cash-change';

describe('assertCashChangeCoversTotal (QA B14)', () => {
  it('recusa troco menor que o total, dizendo o total', () => {
    expect(() => assertCashChangeCoversTotal('cash', 10, 19.2)).toThrow(
      'O valor para troco deve ser igual ou maior que o total do pedido (R$ 19,20).',
    );
  });

  it.each([
    ['igual ao total', 'cash' as const, 19.2, 19.2],
    ['igual, com erro de ponto flutuante', 'cash' as const, 0.3, 0.1 + 0.2],
    ['maior que o total', 'cash' as const, 50, 19.2],
    ['sem troco', 'cash' as const, undefined, 19.2],
    ['outra forma de pagamento', 'pix' as const, 10, 19.2],
  ])('aceita: %s', (_label, method, change, total) => {
    expect(() => assertCashChangeCoversTotal(method, change, total)).not.toThrow();
  });
});
