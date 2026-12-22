import { DEFAULT_SCHEDULED_ORDERS } from '../../restaurants/domain/scheduled-orders';
import { IBusinessHours } from '../../restaurants/domain/entities/restaurant.entity';
import { SCHEDULED_SLOT_UNAVAILABLE_MESSAGE, assertScheduledOrder } from './assert-scheduled-order';

const ALL_DAYS: IBusinessHours['dayOfWeek'][] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const businessHours = ALL_DAYS.map((dayOfWeek) => ({ dayOfWeek, isClosed: false, openTime: '11:00', closeTime: '14:00' }));
const OPEN_NOW = new Date('2026-12-22T14:10:00Z'); // 11:10 BRT
const CLOSED_NOW = new Date('2026-12-22T11:00:00Z'); // 08:00 BRT

const withScheduling = (overrides = {}) => ({
  isActive: true,
  businessHours,
  scheduledOrders: { ...DEFAULT_SCHEDULED_ORDERS, enabled: true, ...overrides },
});

describe('assertScheduledOrder (specs/0360 REQ-11/REQ-12)', () => {
  it('AC-1: sem agendamento, pedido "para agora" segue a regra de sempre', () => {
    expect(assertScheduledOrder({ isActive: true, businessHours }, undefined, OPEN_NOW)).toBeUndefined();
    expect(() => assertScheduledOrder({ isActive: true, businessHours }, undefined, CLOSED_NOW)).toThrow('Restaurante fechado no momento');
  });

  it('recusa horário quando a loja não aceita agendamento', () => {
    expect(() => assertScheduledOrder({ isActive: true, businessHours }, '2026-12-22T15:30:00.000Z', OPEN_NOW)).toThrow(
      'Este restaurante não aceita pedidos agendados',
    );
  });

  it('AC-2: horário da lista é aceito', () => {
    expect(assertScheduledOrder(withScheduling(), '2026-12-22T15:30:00.000Z', OPEN_NOW)?.toISOString()).toBe('2026-12-22T15:30:00.000Z');
  });

  it('AC-6: horário fora da lista → 400 com a mensagem combinada', () => {
    expect(() => assertScheduledOrder(withScheduling(), '2026-12-22T14:30:00.000Z', OPEN_NOW)).toThrow(SCHEDULED_SLOT_UNAVAILABLE_MESSAGE);
  });

  it('AC-3: modo "só agendados" recusa pedido sem horário', () => {
    expect(() => assertScheduledOrder(withScheduling({ mode: 'required' }), undefined, OPEN_NOW)).toThrow('Escolha o horário do pedido');
  });

  it('AC-5: loja fechada aceita agendado só com "aceitar com a loja fechada"', () => {
    expect(assertScheduledOrder(withScheduling({ allowWhenClosed: true }), '2026-12-22T14:00:00.000Z', CLOSED_NOW)).toBeDefined();
    expect(() => assertScheduledOrder(withScheduling({ allowWhenClosed: false }), '2026-12-22T14:00:00.000Z', CLOSED_NOW)).toThrow(
      SCHEDULED_SLOT_UNAVAILABLE_MESSAGE,
    );
    expect(() => assertScheduledOrder(withScheduling({ allowWhenClosed: true }), undefined, CLOSED_NOW)).toThrow('Restaurante fechado no momento');
  });
});
