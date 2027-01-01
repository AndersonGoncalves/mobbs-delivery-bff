import { cashMovementOperatorFrom } from './cash-movement-operator';

describe('specs/0387 REQ-1 — cashMovementOperatorFrom', () => {
  it('usa o nome do operador; sem nome, o e-mail', () => {
    expect(cashMovementOperatorFrom({ operatorId: 'op-1', operatorName: 'Ana', operatorEmail: 'ana@exemplo.com' })).toEqual({ id: 'op-1', name: 'Ana' });
    expect(cashMovementOperatorFrom({ operatorId: 'op-2', operatorName: '  ', operatorEmail: 'bruno@exemplo.com' })).toEqual({ id: 'op-2', name: 'bruno@exemplo.com' });
  });

  it('sem operador logado = undefined (o movimento fica "Automático")', () => {
    expect(cashMovementOperatorFrom(undefined)).toBeUndefined();
    expect(cashMovementOperatorFrom({ operatorName: 'Ana' })).toBeUndefined();
  });
});
