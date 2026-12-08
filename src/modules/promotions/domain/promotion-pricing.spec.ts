import { IPromotion, PromotionSchedule } from './entities/promotion.entity';
import { computePromotionalPrice, isPromotionCurrentlyActive, isPromotionScheduledAt } from './promotion-pricing';

function buildPromotion(overrides: Partial<IPromotion> = {}): IPromotion {
  return {
    id: 'promo-1',
    restaurantId: 'r-1',
    name: 'Promoção de terça',
    discountPercentage: 20,
    productIds: ['p-1'],
    isActive: true,
    startDate: '2026-09-01T00:00:00.000Z',
    endDate: '2026-09-30T23:59:59.000Z',
    createdAt: '2026-08-25T00:00:00.000Z',
    ...overrides,
  };
}

describe('isPromotionCurrentlyActive (specs/0044-promocoes-produtos REQ-7)', () => {
  it('AC-2: isActive:true e dentro da janela -> ativa', () => {
    const promotion = buildPromotion();
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-09-15T12:00:00.000Z'))).toBe(true);
  });

  it('isActive:false, mesmo dentro da janela -> inativa (REQ-6 tem prioridade)', () => {
    const promotion = buildPromotion({ isActive: false });
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-09-15T12:00:00.000Z'))).toBe(false);
  });

  it('AC-6: antes de startDate -> inativa, mesmo com isActive:true', () => {
    const promotion = buildPromotion();
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-08-30T00:00:00.000Z'))).toBe(false);
  });

  it('AC-7: depois de endDate -> inativa, mesmo com isActive:true', () => {
    const promotion = buildPromotion();
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-10-01T00:00:00.000Z'))).toBe(false);
  });

  // specs/0084-promocao-sem-data-fim
  it('sem endDate: continua ativa indefinidamente após startDate (nunca expira sozinha)', () => {
    const promotion = buildPromotion({ endDate: undefined });
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-09-15T12:00:00.000Z'))).toBe(true);
    expect(isPromotionCurrentlyActive(promotion, new Date('2030-01-01T00:00:00.000Z'))).toBe(true);
  });

  it('sem endDate: ainda respeita startDate (inativa antes de começar)', () => {
    const promotion = buildPromotion({ endDate: undefined });
    expect(isPromotionCurrentlyActive(promotion, new Date('2026-08-30T00:00:00.000Z'))).toBe(false);
  });
});

describe('computePromotionalPrice (specs/0044-promocoes-produtos REQ-2)', () => {
  it('AC-2: R$ 50,00 com 20% de desconto -> R$ 40,00', () => {
    expect(computePromotionalPrice(50, 20)).toBe(40);
  });

  it('AC-8: R$ 10,00 (priceDelta de opção vinculada) com 20% -> R$ 8,00', () => {
    expect(computePromotionalPrice(10, 20)).toBe(8);
  });

  it('arredonda a 2 casas decimais', () => {
    expect(computePromotionalPrice(19.99, 33)).toBe(13.39);
  });

  it('100% de desconto -> preço zero', () => {
    expect(computePromotionalPrice(50, 100)).toBe(0);
  });
});

// specs/0249 S22 — agendamento por dia da semana e faixa de horário, no fuso America/Sao_Paulo
// (UTC-3, sem horário de verão). 15/09/2026 = terça; 18/09/2026 = sexta; 20/09/2026 = domingo.
describe('isPromotionScheduledAt (specs/0249 S22)', () => {
  /** Instante a partir do horário de Brasília (`2026-09-15T18:00` BRT = `21:00Z`). */
  const brt = (localIso: string) => new Date(`${localIso}:00-03:00`);

  it('sem agendamento: vale qualquer dia e hora (promoção antiga não muda)', () => {
    expect(isPromotionScheduledAt({}, brt('2026-09-15T03:00'))).toBe(true);
    expect(isPromotionScheduledAt({ activeDays: [] }, brt('2026-09-19T23:59'))).toBe(true);
  });

  it('só dias: vale o dia inteiro nos dias marcados', () => {
    const schedule: PromotionSchedule = { activeDays: ['tuesday', 'thursday'] };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-15T00:00'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-17T23:59'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T12:00'))).toBe(false);
  });

  it('fuso: terça 22:30 em Brasília já é quarta em UTC, mas a promoção de terça continua valendo', () => {
    const instant = brt('2026-09-15T22:30');
    expect(instant.getUTCDay()).toBe(3);
    expect(isPromotionScheduledAt({ activeDays: ['tuesday'] }, instant)).toBe(true);
    expect(isPromotionScheduledAt({ activeDays: ['wednesday'] }, instant)).toBe(false);
  });

  it('só faixa (18:00–22:00): início incluso, fim excluído, todos os dias', () => {
    const schedule = { scheduleStartTime: '18:00', scheduleEndTime: '22:00' };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-15T17:59'))).toBe(false);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-15T18:00'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T21:59'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T22:00'))).toBe(false);
  });

  it('dia + faixa: terça 18:00–22:00 não vale quarta no mesmo horário', () => {
    const schedule = { activeDays: ['tuesday' as const], scheduleStartTime: '18:00', scheduleEndTime: '22:00' };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-15T19:00'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T19:00'))).toBe(false);
  });

  it('passa da meia-noite (sexta 22:00–02:00): a madrugada pertence ao dia em que a faixa começou', () => {
    const schedule = { activeDays: ['friday' as const], scheduleStartTime: '22:00', scheduleEndTime: '02:00' };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-18T21:59'))).toBe(false);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-18T22:00'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-18T23:30'))).toBe(true);
    // Sábado de madrugada = continuação da faixa de sexta.
    expect(isPromotionScheduledAt(schedule, brt('2026-09-19T01:30'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-19T02:00'))).toBe(false);
    // Sexta de madrugada é a continuação de quinta (não marcada) -> não vale.
    expect(isPromotionScheduledAt(schedule, brt('2026-09-18T01:30'))).toBe(false);
    // Sábado à noite não está marcado.
    expect(isPromotionScheduledAt(schedule, brt('2026-09-19T23:00'))).toBe(false);
  });

  it('passa da meia-noite de domingo para segunda: segunda 01:00 é a faixa de domingo', () => {
    const schedule = { activeDays: ['sunday' as const], scheduleStartTime: '22:00', scheduleEndTime: '02:00' };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-21T01:00'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-20T01:00'))).toBe(false);
  });

  it('passa da meia-noite sem dias marcados: vale toda noite, fora da faixa não', () => {
    const schedule = { scheduleStartTime: '22:00', scheduleEndTime: '02:00' };
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T00:30'))).toBe(true);
    expect(isPromotionScheduledAt(schedule, brt('2026-09-16T12:00'))).toBe(false);
  });

  it('só um dos horários preenchido: ignora a faixa (dia inteiro)', () => {
    expect(isPromotionScheduledAt({ scheduleStartTime: '18:00' }, brt('2026-09-15T08:00'))).toBe(true);
  });
});

describe('isPromotionCurrentlyActive com agendamento (specs/0249 S22)', () => {
  const brt = (localIso: string) => new Date(`${localIso}:00-03:00`);

  it('dentro da vigência mas fora da faixa -> volta ao preço normal', () => {
    const promotion = buildPromotion({ activeDays: ['tuesday'], scheduleStartTime: '18:00', scheduleEndTime: '22:00' });
    expect(isPromotionCurrentlyActive(promotion, brt('2026-09-15T19:00'))).toBe(true);
    expect(isPromotionCurrentlyActive(promotion, brt('2026-09-15T12:00'))).toBe(false);
    expect(isPromotionCurrentlyActive(promotion, brt('2026-09-16T19:00'))).toBe(false);
  });

  it('no dia/horário certo mas fora das datas, ou desligada -> inativa', () => {
    const promotion = buildPromotion({ activeDays: ['tuesday'], scheduleStartTime: '18:00', scheduleEndTime: '22:00' });
    expect(isPromotionCurrentlyActive(promotion, brt('2026-10-06T19:00'))).toBe(false);
    expect(isPromotionCurrentlyActive({ ...promotion, isActive: false }, brt('2026-09-15T19:00'))).toBe(false);
  });
});
