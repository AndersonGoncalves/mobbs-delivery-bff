import { classifyOpenTables, describeCloseBlockers } from './cash-register-close-blockers';

type Input = Parameters<typeof classifyOpenTables>[0][number];

function order(overrides: Partial<Input>): Input {
  return { id: 'o-1', orderNumber: 1, orderType: 'table', status: 'recebido', total: 10, createdAt: '2026-12-30T12:00:00.000Z', ...overrides } as Input;
}

describe('specs/0380 classifyOpenTables', () => {
  it('separa mesa (com tableId), balcão (sem tableId) e comanda (com comandaNumber, nunca como balcão) — AC-13', () => {
    const result = classifyOpenTables([
      order({ id: 'm', tableId: 't-4', tableName: '4' }),
      order({ id: 'b' }),
      order({ id: 'c', tableName: 'Comanda 23', comandaNumber: 23 }),
    ]);
    expect(result.mesas.orders.map((item) => item.label)).toEqual(['Mesa 4']);
    expect(result.balcao.orders.map((item) => item.label)).toEqual(['Balcão']);
    expect(result.comandas.orders.map((item) => item.label)).toEqual(['Comanda 23']);
    expect(result.total).toBe(3);
  });

  it('ignora delivery, retirada e pedidos já entregues ou cancelados; mesa antiga conta (AC-5, AC-6)', () => {
    const result = classifyOpenTables([
      order({ id: 'd', orderType: 'delivery' }),
      order({ id: 'p', orderType: 'pickup' }),
      order({ id: 'e', tableId: 't-1', status: 'entregue' }),
      order({ id: 'x', tableId: 't-1', status: 'cancelado' }),
      order({ id: 'old', tableId: 't-2', tableName: '2', createdAt: '2026-12-27T12:00:00.000Z' }),
    ]);
    expect(result.total).toBe(1);
    expect(result.mesas.orders[0].orderId).toBe('old');
  });

  it('descreve só os grupos com pendência, no singular e no plural', () => {
    const empty = { count: 0, orders: [] };
    expect(describeCloseBlockers({ mesas: { count: 2, orders: [] }, balcao: { count: 1, orders: [] }, comandas: { count: 3, orders: [] } })).toBe(
      '2 mesas abertas, 1 balcão aberto, 3 comandas abertas',
    );
    expect(describeCloseBlockers({ mesas: empty, balcao: empty, comandas: { count: 1, orders: [] } })).toBe('1 comanda aberta');
  });
});
