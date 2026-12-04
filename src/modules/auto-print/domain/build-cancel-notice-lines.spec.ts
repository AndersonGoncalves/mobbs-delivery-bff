import { buildCancelNoticeLines } from './build-cancel-notice-lines';
import { IOrder } from '../../orders/domain/entities/order.entity';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';

function buildOrder(overrides: Partial<IOrder> = {}): IOrder {
  return {
    id: 'o-51', orderNumber: 51, trackingToken: 't', customerId: 'c-1', restaurantId: 'r-1', items: [],
    orderType: 'delivery', status: 'cancelado', subtotal: 0, deliveryFee: 0, discount: 0, total: 0, paymentMethod: 'cash',
    createdAt: '2026-12-04T11:18:00.000Z',
    statusHistory: [
      { status: 'confirmado', changedAt: '2026-12-04T11:22:18.000Z' },
      { status: 'cancelado', changedAt: '2026-12-04T11:22:30.000Z', reason: 'Cliente desistiu do pedido' },
    ],
    ...overrides,
  };
}

const restaurant = { id: 'r-1', name: 'Pizzaria Açaí' } as IRestaurant;

describe('buildCancelNoticeLines — specs/0249 S68', () => {
  it('imprime "PEDIDO #N CANCELADO", o motivo e a hora de Brasília, sem acentos', () => {
    const texts = buildCancelNoticeLines(buildOrder(), restaurant).map((line) => line.text);
    expect(texts).toContain('PIZZARIA ACAI');
    expect(texts).toContain('PEDIDO #51 CANCELADO');
    expect(texts).toContain('Motivo: Cliente desistiu do pedido');
    expect(texts).toContain('Cancelado em: 04/12/2026 08:22');
    expect(texts).toContain('NAO PREPARE NEM ENTREGUE ESTE PEDIDO');
  });

  it('sem motivo registrado (cancelado pelo cliente): "Motivo: nao informado"', () => {
    const order = buildOrder({ statusHistory: [{ status: 'cancelado', changedAt: '2026-12-04T11:22:30.000Z' }] });
    expect(buildCancelNoticeLines(order, restaurant).map((line) => line.text)).toContain('Motivo: nao informado');
  });

  it('o título sai em negrito e centralizado', () => {
    const title = buildCancelNoticeLines(buildOrder(), restaurant).find((line) => line.text === 'PEDIDO #51 CANCELADO');
    expect(title).toMatchObject({ bold: true, center: true });
  });
});
