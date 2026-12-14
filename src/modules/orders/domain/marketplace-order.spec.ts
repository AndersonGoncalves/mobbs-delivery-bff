import { initialPaymentStatus, isMarketplaceOrder } from './marketplace-order';

describe('marketplace-order (specs/0090 T016)', () => {
  it.each(['ifood', '99food', 'keeta', 'rappi'] as const)('pedido de %s é marketplace e o pagamento nasce aprovado', (source) => {
    expect(isMarketplaceOrder({ source })).toBe(true);
    expect(initialPaymentStatus({ source })).toBe('aprovado');
  });

  it.each([undefined, 'totem', 'operador-web', 'operador-extensao', 'comanda'] as const)('origem %s não é marketplace e o pagamento nasce pendente', (source) => {
    expect(isMarketplaceOrder({ source })).toBe(false);
    expect(initialPaymentStatus({ source })).toBe('pendente');
  });
});
