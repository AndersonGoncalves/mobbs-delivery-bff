import { buildPayerSuggestion } from './payer-suggestion';

describe('buildPayerSuggestion (specs/0175 T060)', () => {
  it('usa nome, CNPJ, telefone (sem o 55) e endereço do restaurante + e-mail do usuário logado', () => {
    const suggestion = buildPayerSuggestion(
      {
        name: 'Pizzaria Teste',
        document: '28.144.488/0001-40',
        phone: '5585999990000',
        address: { street: 'Rua Major Veríssimo', number: '555', neighborhood: 'Ellery', city: 'Fortaleza', state: 'CE', zipCode: '60320-360' },
      },
      'dono@exemplo.com',
    );

    expect(suggestion).toEqual({
      legalName: 'Pizzaria Teste',
      document: '28144488000140',
      email: 'dono@exemplo.com',
      phone: '85999990000',
      address: { street: 'Rua Major Veríssimo', number: '555', neighborhood: 'Ellery', city: 'Fortaleza', state: 'CE', zipCode: '60320360' },
    });
  });

  it('o que não existe no perfil vem vazio', () => {
    expect(buildPayerSuggestion({ name: 'Hamburgueria' }, undefined)).toEqual({
      legalName: 'Hamburgueria',
      document: '',
      email: '',
      phone: '',
      address: { street: '', number: '', neighborhood: '', city: '', state: '', zipCode: '' },
    });
  });
});
