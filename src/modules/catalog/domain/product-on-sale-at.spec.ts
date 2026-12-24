import { isProductOnSaleAt } from './product-on-sale-at';

// specs/0365 REQ-8/AC-7 — instantes em UTC; a loja está em America/Sao_Paulo (UTC-3).
const mondayNight = new Date('2026-12-22T01:30:00.000Z'); // segunda, 21/12, 22:30 em Brasília
const tuesdayLunch = new Date('2026-12-22T15:00:00.000Z'); // terça, 22/12, 12:00 em Brasília

describe('isProductOnSaleAt (specs/0365 REQ-8)', () => {
  it('sem dias nem horário: sempre à venda', () => {
    expect(isProductOnSaleAt({}, undefined, mondayNight)).toBe(true);
  });

  it('AC-7: 22:30 de segunda em Brasília ainda é segunda (não terça, como seria em UTC)', () => {
    expect(isProductOnSaleAt({ activeDays: ['monday'] }, undefined, mondayNight)).toBe(true);
    expect(isProductOnSaleAt({ activeDays: ['tuesday'] }, undefined, mondayNight)).toBe(false);
  });

  it('AC-2: peixe de terça está à venda no almoço de terça; frango de segunda não', () => {
    expect(isProductOnSaleAt({ activeDays: ['tuesday'] }, undefined, tuesdayLunch)).toBe(true);
    expect(isProductOnSaleAt({ activeDays: ['monday'] }, undefined, tuesdayLunch)).toBe(false);
  });

  it('dias da categoria também contam', () => {
    expect(isProductOnSaleAt({}, ['monday'], tuesdayLunch)).toBe(false);
    expect(isProductOnSaleAt({}, ['tuesday'], tuesdayLunch)).toBe(true);
    expect(isProductOnSaleAt({}, [], tuesdayLunch)).toBe(true);
  });

  it('faixa de horário do produto: início incluso, fim excluído', () => {
    expect(isProductOnSaleAt({ scheduleStartTime: '11:00', scheduleEndTime: '14:00' }, undefined, tuesdayLunch)).toBe(true);
    expect(isProductOnSaleAt({ scheduleStartTime: '12:00', scheduleEndTime: '14:00' }, undefined, tuesdayLunch)).toBe(true);
    expect(isProductOnSaleAt({ scheduleStartTime: '10:00', scheduleEndTime: '12:00' }, undefined, tuesdayLunch)).toBe(false);
    expect(isProductOnSaleAt({ scheduleStartTime: '18:00', scheduleEndTime: '23:00' }, undefined, tuesdayLunch)).toBe(false);
  });

  it('só um dos horários preenchido = sem restrição de horário', () => {
    expect(isProductOnSaleAt({ scheduleStartTime: '18:00' }, undefined, tuesdayLunch)).toBe(true);
  });
});
