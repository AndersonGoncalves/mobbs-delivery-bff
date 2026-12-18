import { BUSINESS_TYPES } from './business-type';
import { DEFAULT_PRIMARY_COLOR, defaultPrimaryColorFor } from './default-primary-color';

describe('defaultPrimaryColorFor (specs/0324-cor-primaria-por-ramo REQ-1)', () => {
  it('AC-1: cor do ramo escolhido no cadastro', () => {
    // specs/0332 — Açaí mantém o roxo; Sorveteria rosa; loja antiga `acai_sorveteria` continua roxa.
    expect(defaultPrimaryColorFor('acai')).toBe('#7B1FA2');
    expect(defaultPrimaryColorFor('sorveteria')).toBe('#C2185B');
    expect(defaultPrimaryColorFor('acai_sorveteria')).toBe('#7B1FA2');
    expect(defaultPrimaryColorFor('pizzaria')).toBe('#EB0031');
    expect(defaultPrimaryColorFor('comida_japonesa')).toBe('#EB0031');
    expect(defaultPrimaryColorFor('hamburgueria')).toBe('#F57C00');
    expect(defaultPrimaryColorFor('marmitaria')).toBe('#5D4037');
    expect(defaultPrimaryColorFor('restaurante')).toBe('#5D4037');
    expect(defaultPrimaryColorFor('pastelaria')).toBe(DEFAULT_PRIMARY_COLOR);
    expect(defaultPrimaryColorFor('lanches_gerais')).toBe(DEFAULT_PRIMARY_COLOR);
    // specs/0334 AC-3.
    expect(defaultPrimaryColorFor('doceria')).toBe('#C2185B');
    expect(defaultPrimaryColorFor('emporio')).toBe('#5D4037');
    expect(defaultPrimaryColorFor('espetaria')).toBe('#EB0031');
    expect(defaultPrimaryColorFor('padaria')).toBe('#FFA000');
    expect(defaultPrimaryColorFor('produtos_naturais')).toBe('#2E7D32');
  });

  it('todo ramo tem uma cor hexadecimal válida', () => {
    for (const type of BUSINESS_TYPES) expect(defaultPrimaryColorFor(type)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('ramo ausente ou desconhecido cai no azul padrão', () => {
    expect(defaultPrimaryColorFor(undefined)).toBe('#3E44E8');
    expect(defaultPrimaryColorFor(null)).toBe('#3E44E8');
    expect(defaultPrimaryColorFor('churrascaria')).toBe('#3E44E8');
  });
});
