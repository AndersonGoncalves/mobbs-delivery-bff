import { computeAutoPrintHealth, countLatePendingOrders } from './compute-auto-print-health';

// specs/0239 REQ-2 — regras da bolinha "Impressão Automática".
describe('computeAutoPrintHealth (specs/0239)', () => {
  const now = new Date('2026-12-02T15:00:00.000Z');
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const base = { enabled: true, intervalSeconds: 10, openNow: true, latePendingCount: 0, now };

  it('desligada -> off, mesmo com o bridge parado (AC-5)', () => {
    expect(computeAutoPrintHealth({ ...base, enabled: false }).state).toBe('off');
  });

  it('bridge consultou há 30 s e nada atrasado -> ok (AC-2)', () => {
    expect(computeAutoPrintHealth({ ...base, lastPolledAt: minutesAgo(0.5) }).state).toBe('ok');
  });

  it('bridge sem consultar há 5 min com a loja aberta -> offline (AC-4)', () => {
    expect(computeAutoPrintHealth({ ...base, lastPolledAt: minutesAgo(5) }).state).toBe('offline');
  });

  it('bridge que nunca consultou -> offline', () => {
    expect(computeAutoPrintHealth(base).state).toBe('offline');
  });

  it('limite do offline é max(3× intervalo, 2 min): intervalo de 60 s tolera 2,5 min, não 4 min', () => {
    expect(computeAutoPrintHealth({ ...base, intervalSeconds: 60, lastPolledAt: minutesAgo(2.5) }).state).toBe('ok');
    expect(computeAutoPrintHealth({ ...base, intervalSeconds: 60, lastPolledAt: minutesAgo(4) }).state).toBe('offline');
  });

  it('bridge vivo com pedido atrasado -> late (AC-3); offline tem prioridade sobre late', () => {
    expect(computeAutoPrintHealth({ ...base, lastPolledAt: minutesAgo(0.5), latePendingCount: 2 }).state).toBe('late');
    expect(computeAutoPrintHealth({ ...base, lastPolledAt: minutesAgo(10), latePendingCount: 2 }).state).toBe('offline');
  });

  it('loja fechada: problema vira closed (sem alarme), mas bridge vivo continua ok (AC-5)', () => {
    expect(computeAutoPrintHealth({ ...base, openNow: false, lastPolledAt: minutesAgo(30) }).state).toBe('closed');
    expect(computeAutoPrintHealth({ ...base, openNow: false, lastPolledAt: minutesAgo(0.5), latePendingCount: 1 }).state).toBe('closed');
    expect(computeAutoPrintHealth({ ...base, openNow: false, lastPolledAt: minutesAgo(0.5) }).state).toBe('ok');
  });
});

describe('countLatePendingOrders (specs/0239)', () => {
  const now = new Date('2026-12-02T15:00:00.000Z');
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  it('conta só o que está na fila há mais de 2 min, pela confirmação (delivery/retirada) ou fechamento (mesa)', () => {
    const count = countLatePendingOrders(
      [
        { orderType: 'delivery', statusHistory: [{ status: 'confirmado', changedAt: at(3) }] },
        { orderType: 'pickup', statusHistory: [{ status: 'confirmado', changedAt: at(1) }] },
        { orderType: 'table', statusHistory: [], tableClosedAt: at(4) },
        { orderType: 'delivery', statusHistory: [] },
      ] as never,
      now,
    );
    expect(count).toBe(2);
  });
});
