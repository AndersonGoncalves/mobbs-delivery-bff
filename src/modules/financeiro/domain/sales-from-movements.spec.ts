import { salesFromMovements } from './sales-from-movements';

describe('salesFromMovements (specs/0276-ajustes-valores-caixa REQ-1)', () => {
  const movements = [
    { type: 'entrada' as const, amount: 183.99, orderId: 'o-2', createdAt: '2026-12-10T12:51:00.000Z' },
    { type: 'entrada' as const, amount: 16, orderId: 'o-3', paymentId: 'p-1', createdAt: '2026-12-10T13:00:00.000Z' },
    { type: 'saida' as const, amount: 1, orderId: 'o-3', paymentId: 'p-2', createdAt: '2026-12-10T13:05:00.000Z' },
    { type: 'entrada' as const, amount: 50, createdAt: '2026-12-10T13:10:00.000Z' },
    { type: 'entrada' as const, amount: 30, orderId: 'o-4', createdAt: '2026-12-10T15:00:00.000Z' },
  ];

  it('AC-1: mesa/balcão pelo paymentId, delivery/retirada sem ele, saída subtrai e manual fica de fora', () => {
    expect(salesFromMovements(movements)).toEqual({ tableSales: 15, deliverySales: 213.99 });
  });

  it('AC-1: sessão fechada ignora os lançamentos tardios (depois do fechamento), igual à tela', () => {
    expect(salesFromMovements(movements, '2026-12-10T14:00:00.000Z')).toEqual({ tableSales: 15, deliverySales: 183.99 });
  });
});
