import { customerDisplayFirstName, toCustomerDisplayOrders } from './customer-display';
import { IOrder } from './entities/order.entity';

const NOW = new Date('2026-12-15T15:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function buildOrder(overrides: Partial<IOrder> = {}): IOrder {
  return {
    id: 'o-1',
    orderNumber: 1,
    customerId: 'c-1',
    restaurantId: 'r-1',
    orderType: 'pickup',
    status: 'confirmado',
    statusHistory: [{ status: 'confirmado', changedAt: minutesAgo(5) }],
    items: [],
    subtotal: 30,
    deliveryFee: 0,
    discount: 0,
    total: 30,
    createdAt: minutesAgo(6),
    ...overrides,
  } as IOrder;
}

describe('specs/0238-painel-de-senhas — toCustomerDisplayOrders', () => {
  it('AC-2: só retirada, nunca delivery, mesa ou marketplace', () => {
    const orders = [
      buildOrder({ id: 'pickup' }),
      buildOrder({ id: 'totem', source: 'totem' }),
      buildOrder({ id: 'pdv', source: 'operador-web' }),
      buildOrder({ id: 'delivery', orderType: 'delivery' }),
      buildOrder({ id: 'table', orderType: 'table' }),
      buildOrder({ id: 'ifood', source: 'ifood' }),
      buildOrder({ id: '99food', source: '99food' }),
      buildOrder({ id: 'keeta', source: 'keeta' }),
    ];

    expect(toCustomerDisplayOrders(orders, new Map(), NOW).map((order) => order.id)).toEqual(['pickup', 'totem', 'pdv']);
  });

  it('AC-3/REQ-3: confirmado e emPreparo em "preparing", por ordem de confirmação; aguardando confirmação fica de fora', () => {
    const orders = [
      buildOrder({ id: 'late', status: 'emPreparo', statusHistory: [{ status: 'confirmado', changedAt: minutesAgo(2) }] }),
      buildOrder({ id: 'early', statusHistory: [{ status: 'confirmado', changedAt: minutesAgo(9) }] }),
      buildOrder({ id: 'waiting', status: 'aguardandoConfirmacao', statusHistory: [] }),
    ];

    const result = toCustomerDisplayOrders(orders, new Map(), NOW);

    expect(result.map((order) => [order.id, order.column])).toEqual([
      ['early', 'preparing'],
      ['late', 'preparing'],
    ]);
  });

  it('AC-4/REQ-4: pronto (saiuParaEntrega) em "ready" com readyAt, o mais recente primeiro', () => {
    const ready = (id: string, minutes: number) =>
      buildOrder({
        id,
        status: 'saiuParaEntrega',
        statusHistory: [
          { status: 'confirmado', changedAt: minutesAgo(30) },
          { status: 'saiuParaEntrega', changedAt: minutesAgo(minutes) },
        ],
      });

    const result = toCustomerDisplayOrders([ready('old', 8), ready('new', 1)], new Map(), NOW);

    expect(result.map((order) => order.id)).toEqual(['new', 'old']);
    expect(result[0]).toMatchObject({ column: 'ready', readyAt: minutesAgo(1) });
  });

  it('REQ-2: descarta em preparo de mais de 12 h e prontos de mais de 1 h', () => {
    const orders = [
      buildOrder({ id: 'stale-preparing', statusHistory: [{ status: 'confirmado', changedAt: minutesAgo(13 * 60) }] }),
      buildOrder({
        id: 'stale-ready',
        status: 'saiuParaEntrega',
        statusHistory: [{ status: 'saiuParaEntrega', changedAt: minutesAgo(61) }],
      }),
    ];

    expect(toCustomerDisplayOrders(orders, new Map(), NOW)).toEqual([]);
  });

  it('AC-8/REQ-9: só o primeiro nome; "Cliente balcão" e sem cliente ficam sem nome (painel mostra a senha); nada de valor, itens ou telefone', () => {
    const orders = [
      buildOrder({ id: 'app', customerId: 'c-maria', orderNumber: 41 }),
      buildOrder({ id: 'pdv', customerId: 'c-balcao', orderNumber: 42, source: 'operador-web' }),
      buildOrder({ id: 'unknown', customerId: 'c-sumiu', orderNumber: 43 }),
    ];
    const names = new Map([
      ['c-maria', 'Maria Aparecida Souza'],
      ['c-balcao', 'Cliente balcão'],
    ]);

    const result = toCustomerDisplayOrders(orders, names, NOW);

    expect(result[0].displayName).toBe('Maria');
    expect(result[1]).not.toHaveProperty('displayName');
    expect(result[2]).not.toHaveProperty('displayName');
    for (const order of result) {
      expect(Object.keys(order).sort()).toEqual(expect.arrayContaining(['column', 'id', 'orderNumber']));
      for (const forbidden of ['total', 'subtotal', 'items', 'customer', 'customerId', 'deliveryAddress', 'payment']) {
        expect(order).not.toHaveProperty(forbidden);
      }
    }
  });
});

describe('customerDisplayFirstName', () => {
  it.each([
    ['  joão  da silva ', 'João'],
    ['ANA', 'Ana'],
    ['cliente BALCÃO', undefined],
    ['   ', undefined],
    [undefined, undefined],
  ])('%p -> %p', (input, expected) => {
    expect(customerDisplayFirstName(input)).toBe(expected);
  });
});
