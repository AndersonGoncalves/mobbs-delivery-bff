import { computeScheduledOrderRelease, isKitchenReleased, releaseScheduledOrder } from './scheduled-order-release';
import { IOrder } from './entities/order.entity';

// Amanhã (23/12) às 12:00 BRT = 15:00 UTC; confirmado hoje (22/12) às 15:00 BRT.
const SCHEDULED = new Date('2026-12-23T15:00:00Z');
const CONFIRMED_TODAY = new Date('2026-12-22T18:00:00Z');
const MIDNIGHT_23 = '2026-12-23T03:00:00.000Z';

describe('computeScheduledOrderRelease (specs/0360 REQ-22/REQ-23)', () => {
  it('AC-11/AC-16: padrão (1 h antes) → cupom e KDS às 11:00 do dia', () => {
    const release = computeScheduledOrderRelease(SCHEDULED, undefined, CONFIRMED_TODAY);
    expect(release.printReleaseAt.toISOString()).toBe('2026-12-23T14:00:00.000Z');
    expect(release.kitchenReleaseAt.toISOString()).toBe('2026-12-23T14:00:00.000Z');
  });

  it('AC-11: confirmado depois do momento de imprimir → imprime ao confirmar', () => {
    const late = new Date('2026-12-23T14:30:00Z'); // 11:30 BRT
    const release = computeScheduledOrderRelease(SCHEDULED, { printTiming: 'beforeTime', printMinutesBefore: 60 }, late);
    expect(release.printReleaseAt).toEqual(late);
  });

  it('AC-15: "No dia do pedido" → meia-noite de Brasília do dia; para hoje, ao confirmar', () => {
    expect(computeScheduledOrderRelease(SCHEDULED, { printTiming: 'onDay' }, CONFIRMED_TODAY).printReleaseAt.toISOString()).toBe(MIDNIGHT_23);
    const sameDay = new Date('2026-12-23T12:00:00Z');
    expect(computeScheduledOrderRelease(SCHEDULED, { printTiming: 'onDay' }, sameDay).printReleaseAt).toEqual(sameDay);
  });

  it('AC-15: "Na hora em que eu confirmar" → cupom já; KDS só no dia', () => {
    const release = computeScheduledOrderRelease(SCHEDULED, { printTiming: 'onConfirm' }, CONFIRMED_TODAY);
    expect(release.printReleaseAt).toEqual(CONFIRMED_TODAY);
    expect(release.kitchenReleaseAt.toISOString()).toBe(MIDNIGHT_23);
  });

  it('isKitchenReleased: sem liberação = como hoje', () => {
    const now = new Date('2026-12-22T20:00:00Z');
    expect(isKitchenReleased({}, now)).toBe(true);
    expect(isKitchenReleased({ kitchenReleaseAt: MIDNIGHT_23 }, now)).toBe(false);
    expect(isKitchenReleased({ kitchenReleaseAt: '2026-12-22T19:00:00.000Z' }, now)).toBe(true);
  });
});

describe('releaseScheduledOrder', () => {
  const order = { id: 'o-1', restaurantId: 'r-1', status: 'confirmado', scheduledFor: SCHEDULED.toISOString() } as IOrder;

  it('grava a liberação de um agendado confirmado', async () => {
    const setScheduledRelease = jest.fn().mockResolvedValue({ ...order, printReleaseAt: 'x' });
    const result = await releaseScheduledOrder(order, { findById: jest.fn().mockResolvedValue({ scheduledOrders: undefined }) }, { setScheduledRelease }, CONFIRMED_TODAY);
    expect(setScheduledRelease).toHaveBeenCalledWith('o-1', { printReleaseAt: new Date('2026-12-23T14:00:00Z'), kitchenReleaseAt: new Date('2026-12-23T14:00:00Z') });
    expect(result.printReleaseAt).toBe('x');
  });

  it('pedido "para agora" não muda', async () => {
    const setScheduledRelease = jest.fn();
    const plain = { ...order, scheduledFor: undefined };
    expect(await releaseScheduledOrder(plain, { findById: jest.fn() }, { setScheduledRelease })).toBe(plain);
    expect(setScheduledRelease).not.toHaveBeenCalled();
  });
});
