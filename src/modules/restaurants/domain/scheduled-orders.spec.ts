import { IBusinessHours } from './entities/restaurant.entity';
import { DEFAULT_SCHEDULED_ORDERS, filterSchedulingDaysForProducts, buildSchedulingSlots, findSchedulingSlot, formatScheduledFor, localDateKey } from './scheduled-orders';

const ALL_DAYS: IBusinessHours['dayOfWeek'][] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function restaurant(overrides: Record<string, unknown> = {}, hours: Partial<Record<IBusinessHours['dayOfWeek'], Partial<IBusinessHours>>> = {}) {
  return {
    isActive: true,
    businessHours: ALL_DAYS.map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '11:00', closeTime: '14:00', ...(hours[dayOfWeek] ?? {}) })),
    scheduledOrders: { ...DEFAULT_SCHEDULED_ORDERS, enabled: true, maxDaysAhead: 2, ...overrides },
  };
}

// Terça, 22/12/2026, 11:10 em Brasília (14:10 UTC).
const NOW = new Date('2026-12-22T14:10:00Z');

describe('buildSchedulingSlots (specs/0360 REQ-4/REQ-5)', () => {
  it('AC-1: agendamento desligado → nenhum horário', () => {
    expect(buildSchedulingSlots({ ...restaurant(), scheduledOrders: undefined }, NOW)).toEqual([]);
    expect(buildSchedulingSlots(restaurant({ enabled: false }), NOW)).toEqual([]);
  });

  it('AC-4: antecedência de 60 min às 11:10, intervalo de 30 → primeiro horário 12:30', () => {
    const [today] = buildSchedulingSlots(restaurant(), NOW);
    expect(today.date).toBe('2026-12-22');
    expect(today.label).toBe('ter., 22/12');
    expect(today.slots.map((slot) => `${slot.label}-${slot.endLabel}`)).toEqual(['12:30-13:00', '13:00-13:30', '13:30-14:00']);
    expect(today.slots[0].start).toBe('2026-12-22T15:30:00.000Z');
  });

  it('AC-4: respeita os dias à frente, o intervalo e pula dia fechado', () => {
    const days = buildSchedulingSlots(restaurant({ slotIntervalMinutes: 60, maxDaysAhead: 3 }, { wednesday: { isClosed: true } }), NOW);
    expect(days.map((day) => day.date)).toEqual(['2026-12-22', '2026-12-24', '2026-12-25']);
    expect(days[1].slots.map((slot) => slot.label)).toEqual(['11:00', '12:00', '13:00']);
  });

  it('0 dias à frente = só hoje; dia sem horário livre não aparece', () => {
    expect(buildSchedulingSlots(restaurant({ maxDaysAhead: 0 }), NOW).map((day) => day.date)).toEqual(['2026-12-22']);
    const late = new Date('2026-12-22T16:30:00Z'); // 13:30 BRT: 14:30 já passou do fechamento
    expect(buildSchedulingSlots(restaurant({ maxDaysAhead: 0 }), late)).toEqual([]);
  });

  it('AC-5: loja fechada só oferece horários quando aceita agendar com ela fechada', () => {
    const closedNow = new Date('2026-12-22T11:00:00Z'); // 08:00 BRT, antes de abrir
    expect(buildSchedulingSlots(restaurant({ allowWhenClosed: false }), closedNow)).toEqual([]);
    expect(buildSchedulingSlots(restaurant({ allowWhenClosed: true }), closedNow)[0].slots[0].label).toBe('11:00');
  });

  it('AC-14: às 22:30 de Brasília (01:30 UTC do dia seguinte) "hoje" ainda é o dia de Brasília', () => {
    const night = new Date('2026-12-23T01:30:00Z');
    expect(localDateKey(night)).toBe('2026-12-22');
    const days = buildSchedulingSlots(restaurant(), night);
    expect(days[0].date).toBe('2026-12-23');
    expect(days[0].slots[0].start).toBe('2026-12-23T14:00:00.000Z');
  });
});

describe('findSchedulingSlot / formatScheduledFor', () => {
  it('AC-6: só aceita um início da lista', () => {
    expect(findSchedulingSlot(restaurant(), new Date('2026-12-22T15:30:00Z'), NOW)?.label).toBe('12:30');
    expect(findSchedulingSlot(restaurant(), new Date('2026-12-22T15:00:00Z'), NOW)).toBeUndefined(); // antecedência
    expect(findSchedulingSlot(restaurant(), new Date('2026-12-22T15:40:00Z'), NOW)).toBeUndefined(); // fora do intervalo
  });

  it('formata no fuso da loja', () => {
    expect(formatScheduledFor('2026-12-22T15:30:00.000Z')).toBe('22/12 12:30');
  });
});

describe('filterSchedulingDaysForProducts (specs/0365 REQ-7/REQ-9)', () => {
  // terça 22/12 e quarta 23/12; horários em Brasília 11:00 e 18:00 (UTC-3).
  const days = [
    {
      date: '2026-12-22',
      label: 'ter., 22/12',
      slots: [
        { start: '2026-12-22T14:00:00.000Z', end: '2026-12-22T14:30:00.000Z', label: '11:00', endLabel: '11:30' },
        { start: '2026-12-22T21:00:00.000Z', end: '2026-12-22T21:30:00.000Z', label: '18:00', endLabel: '18:30' },
      ],
    },
    {
      date: '2026-12-23',
      label: 'qua., 23/12',
      slots: [{ start: '2026-12-23T14:00:00.000Z', end: '2026-12-23T14:30:00.000Z', label: '11:00', endLabel: '11:30' }],
    },
  ];

  it('sem produtos: devolve todos os dias', () => {
    expect(filterSchedulingDaysForProducts(days, [])).toEqual(days);
  });

  it('peixe só de terça: quarta sai da lista', () => {
    expect(filterSchedulingDaysForProducts(days, [{ activeDays: ['tuesday'] }]).map((day) => day.date)).toEqual(['2026-12-22']);
  });

  it('AC-4: só os horários em que todos os itens estão à venda (faixa de horário do almoço)', () => {
    const result = filterSchedulingDaysForProducts(days, [{ activeDays: ['tuesday'] }, { scheduleStartTime: '10:00', scheduleEndTime: '15:00' }]);
    expect(result).toEqual([{ ...days[0], slots: [days[0].slots[0]] }]);
  });

  it('dias da categoria também filtram', () => {
    expect(filterSchedulingDaysForProducts(days, [{ categoryActiveDays: ['wednesday'] }]).map((day) => day.date)).toEqual(['2026-12-23']);
  });

  it('sem horário em comum: lista vazia', () => {
    expect(filterSchedulingDaysForProducts(days, [{ activeDays: ['monday'] }])).toEqual([]);
  });
});
