import { savePromotionSchema } from './promotions.schemas';

// specs/0249 S22 — validação do agendamento opcional (dias da semana + faixa HH:MM).
describe('savePromotionSchema — agendamento (specs/0249 S22)', () => {
  const base = { name: 'Happy hour', discountPercentage: 10, productIds: ['p-1'], startDate: '2026-12-01T00:00:00.000Z' };

  it('sem agendamento continua válido (promoção como antes)', () => {
    const result = savePromotionSchema.safeParse(base);
    expect(result.success).toBe(true);
  });

  it('aceita dias + faixa, inclusive faixa que passa da meia-noite', () => {
    expect(savePromotionSchema.safeParse({ ...base, activeDays: ['tuesday', 'thursday'], scheduleStartTime: '18:00', scheduleEndTime: '22:00' }).success).toBe(true);
    expect(savePromotionSchema.safeParse({ ...base, activeDays: ['friday'], scheduleStartTime: '22:00', scheduleEndTime: '02:00' }).success).toBe(true);
  });

  it('recusa dia repetido ou desconhecido', () => {
    expect(savePromotionSchema.safeParse({ ...base, activeDays: ['monday', 'monday'] }).success).toBe(false);
    expect(savePromotionSchema.safeParse({ ...base, activeDays: ['segunda'] }).success).toBe(false);
  });

  it('recusa horário fora de HH:MM', () => {
    expect(savePromotionSchema.safeParse({ ...base, scheduleStartTime: '24:00', scheduleEndTime: '02:00' }).success).toBe(false);
    expect(savePromotionSchema.safeParse({ ...base, scheduleStartTime: '8:00', scheduleEndTime: '12:00' }).success).toBe(false);
    expect(savePromotionSchema.safeParse({ ...base, scheduleStartTime: '08:60', scheduleEndTime: '12:00' }).success).toBe(false);
  });

  it('recusa só um dos horários', () => {
    const result = savePromotionSchema.safeParse({ ...base, scheduleStartTime: '18:00' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].path).toEqual(['scheduleEndTime']);
  });

  it('recusa início igual ao fim', () => {
    const result = savePromotionSchema.safeParse({ ...base, scheduleStartTime: '18:00', scheduleEndTime: '18:00' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toBe('O horário de fim precisa ser diferente do de início');
  });
});
