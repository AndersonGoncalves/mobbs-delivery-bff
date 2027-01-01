import { NotAcceptableError } from 'restify-errors';
import type { Request, Response } from 'restify';
import { handleError } from './error.handler';
import { CashRegisterHasOpenTablesError } from './cash-register-has-open-tables.error';

jest.mock('@sentry/node', () => ({ captureException: jest.fn() }));

const req = { method: 'POST', getPath: () => '/x' } as unknown as Request;
const res = {} as Response;

// specs/0307 T022 — o restify reaproveita o mesmo objeto de erro; o 2º erro igual derrubava a API.
describe('handleError — mesmo objeto de erro em duas requisições (specs/0307 T022)', () => {
  it('não lança "Cannot redefine property: toJSON" no 2º uso e mantém a resposta em JSON', () => {
    const shared = new NotAcceptableError('Server accepts: application/json') as unknown as Parameters<typeof handleError>[2];
    const done = jest.fn();

    expect(() => handleError(req, res, shared, done)).not.toThrow();
    expect(() => handleError(req, res, shared, done)).not.toThrow();
    expect(() => handleError(req, res, shared, done)).not.toThrow();

    expect(done).toHaveBeenCalledTimes(3);
    expect(shared.toJSON?.()).toEqual({ message: 'Server accepts: application/json' });
    expect(Object.keys(shared)).not.toContain('toJSON');
  });
});

describe('handleError — specs/0380 caixa com mesa, balcão ou comanda aberta', () => {
  it('responde 409 com o code e a lista por grupo', () => {
    const empty = { count: 0, orders: [] };
    const blockers = { mesas: { count: 1, orders: [] }, balcao: empty, comandas: { count: 2, orders: [] }, total: 3 };
    const error = new CashRegisterHasOpenTablesError(blockers) as unknown as Parameters<typeof handleError>[2];

    handleError(req, res, error, jest.fn());

    expect(error.statusCode).toBe(409);
    expect(error.toJSON?.()).toEqual({
      message: 'Não dá para fechar o caixa: 1 mesa aberta, 2 comandas abertas',
      code: 'CASH_REGISTER_HAS_OPEN_TABLES',
      blockers,
    });
  });
});
