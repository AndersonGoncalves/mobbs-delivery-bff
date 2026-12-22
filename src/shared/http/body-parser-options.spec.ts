import restify, { type Server } from 'restify';
import type { AddressInfo } from 'net';

import { BODY_PARSER_OPTIONS, MAX_BODY_SIZE_BYTES } from './body-parser-options';

// specs/0361 REQ-11/AC-9 — servidor Restify de verdade com a mesma configuração do `Server`.
describe('bodyParser com teto de 1 MB (specs/0361 AC-9)', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = restify.createServer();
    server.use(restify.plugins.bodyParser(BODY_PARSER_OPTIONS));
    server.post('/eco', (req, res, next) => {
      res.send(200, { size: JSON.stringify(req.body).length });
      return next();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const post = (body: string) => fetch(`${baseUrl}/eco`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  it('o teto é 1 MB', () => {
    expect(MAX_BODY_SIZE_BYTES).toBe(1_048_576);
  });

  it('AC-9: corpo maior que 1 MB → 413', async () => {
    const res = await post(JSON.stringify({ texto: 'x'.repeat(MAX_BODY_SIZE_BYTES + 10) }));
    expect(res.status).toBe(413);
  });

  it('corpo comum continua passando', async () => {
    const res = await post(JSON.stringify({ texto: 'x'.repeat(50_000) }));
    expect(res.status).toBe(200);
  });
});
