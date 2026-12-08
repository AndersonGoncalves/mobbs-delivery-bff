import { pendingOpeningMessage, pendingOpeningSteps } from './opening-confirmation';

// specs/0249 S12 — passos de abertura da loja do autocadastro.
describe('pendingOpeningSteps', () => {
  it('loja sem openingConfirmation (anterior à regra) não tem passo pendente', () => {
    expect(pendingOpeningSteps({})).toEqual([]);
  });

  it('autocadastro recém-criado tem os dois passos pendentes', () => {
    expect(pendingOpeningSteps({ openingConfirmation: { addressConfirmedAt: null, businessHoursConfirmedAt: null } }))
      .toEqual(['address', 'businessHours']);
  });

  it('com os dois confirmados, nada pendente', () => {
    const at = new Date('2026-12-07');
    expect(pendingOpeningSteps({ openingConfirmation: { addressConfirmedAt: at, businessHoursConfirmedAt: at } })).toEqual([]);
  });
});

describe('pendingOpeningMessage', () => {
  it('cita os dois passos quando os dois faltam', () => {
    expect(pendingOpeningMessage(['address', 'businessHours'])).toBe(
      'Antes de abrir a loja, confirme o endereço (salve a tela Perfil) e confirme o horário de funcionamento (salve a tela Horários).',
    );
  });
});
