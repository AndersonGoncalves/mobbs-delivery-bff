import restify, { type Server } from 'restify';
import type { AddressInfo } from 'net';
import { acceptParserExceptWebhooks } from './accept-parser';
import { handleError } from './error.handler';

jest.mock('@sentry/node', () => ({ captureException: jest.fn() }));

// specs/0307 T022 — webhooks não passam pelo acceptParser; as outras rotas continuam recusando com 406, sem cair.
describe('acceptParserExceptWebhooks (specs/0307 T022)', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = restify.createServer();
    server.use(acceptParserExceptWebhooks(server.acceptable));
    server.on('restifyError', handleError);
    server.post('/webhooks/lalamove', (_req, res, next) => {
      res.send(200, { ok: true });
      return next();
    });
    server.post('/orders', (_req, res, next) => {
      res.send(200, { ok: true });
      return next();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it.each(['text/html', 'application/xml', 'application/x-www-form-urlencoded'])('webhook com Accept %s responde 200 em JSON', async (accept) => {
    const response = await fetch(`${base}/webhooks/lalamove`, { method: 'POST', headers: { accept, 'content-type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  it('outra rota com Accept desconhecido continua 406, e o 2º 406 não derruba o servidor', async () => {
    for (let i = 0; i < 3; i += 1) {
      const response = await fetch(`${base}/orders`, { method: 'POST', headers: { accept: 'text/html', 'content-type': 'application/json' }, body: '{}' });
      expect(response.status).toBe(406);
    }
    const ok = await fetch(`${base}/orders`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: '{}' });
    expect(ok.status).toBe(200);
  });
});
