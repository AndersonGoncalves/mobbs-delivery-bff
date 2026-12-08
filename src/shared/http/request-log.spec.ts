import restify, { type Server } from 'restify';
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from 'restify-errors';
import type { AddressInfo } from 'net';

jest.mock('@sentry/node', () => ({ captureException: jest.fn() }));

import { handleError } from './error.handler';
import {
  formatActionErrorLogLine,
  formatSuccessLogLine,
  getSuccessLogMark,
  markSuccessLog,
  registerActionErrorLog,
  registerSuccessLog,
  shouldLogActionError,
  formatServerErrorLogLine,
  formatWebhookLogLine,
  isWebhookPath,
  pathWithoutQuery,
  registerWebhookRequestLog,
  sanitizeLogMessage,
} from './request-log';

// specs/0215-ambiente-homologacao T019.
describe('request-log — funções puras', () => {
  it('tira a query string (o webhook da Uber leva o token em ?token=)', () => {
    expect(pathWithoutQuery('/webhooks/uber-direct/r1?token=SEGREDO')).toBe('/webhooks/uber-direct/r1');
    expect(pathWithoutQuery('/webhooks/asaas/r1')).toBe('/webhooks/asaas/r1');
  });

  it('reconhece só rotas de webhook', () => {
    expect(isWebhookPath('/webhooks/mercadopago')).toBe(true);
    expect(isWebhookPath('/webhooks/uber-direct/r1?token=x')).toBe(true);
    expect(isWebhookPath('/restaurants/me/orders')).toBe(false);
    expect(isWebhookPath('/webhooksfalso')).toBe(false);
  });

  it('mensagem numa linha só e com no máximo 200 caracteres', () => {
    expect(sanitizeLogMessage('linha 1\nlinha 2\t  fim')).toBe('linha 1 linha 2 fim');
    expect(sanitizeLogMessage('x'.repeat(500))).toHaveLength(201);
  });

  it('monta a linha de webhook com método, caminho sem query, status, duração e erro', () => {
    expect(formatWebhookLogLine({ method: 'POST', path: '/webhooks/uber-direct/r1?token=SEGREDO', statusCode: 401, durationMs: 3.4, errorMessage: 'Token inválido' })).toBe(
      '[webhook] POST /webhooks/uber-direct/r1 → 401 (3ms) Token inválido',
    );
    expect(formatWebhookLogLine({ method: 'POST', path: '/webhooks/mercadopago', statusCode: 200, durationMs: 84 })).toBe(
      '[webhook] POST /webhooks/mercadopago → 200 (84ms)',
    );
  });

  it('monta a linha de erro 500 sem query string', () => {
    expect(formatServerErrorLogLine({ method: 'GET', path: '/x?token=SEGREDO', errorName: 'TypeError', errorMessage: 'boom' })).toBe(
      '[erro 500] GET /x — TypeError: boom',
    );
  });
});

describe('request-log — servidor Restify de verdade', () => {
  let server: Server;
  let baseUrl: string;
  let logged: string[];
  const spies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    server = restify.createServer();
    server.use(restify.plugins.queryParser());
    server.use(restify.plugins.bodyParser());
    server.on('restifyError', handleError);
    registerWebhookRequestLog(server);
    registerActionErrorLog(server);
    // specs/0245 — rotas de ação com erro de regra/permissão/conflito.
    server.patch('/restaurants/me/orders/:id/cancel', (_req, _res, next) => next(new BadRequestError('Pedido não pode mais ser cancelado')));
    server.del('/restaurants/me/accounts-payable/:id', (_req, _res, next) => next(new ConflictError('Só é possível excluir conta em aberto')));
    server.put('/restaurants/me/slug', (_req, _res, next) => next(new ForbiddenError('Papel do operador não tem acesso a este módulo')));
    server.get('/restaurants/me/private', (_req, _res, next) => next(new UnauthorizedError('Token ausente')));
    server.post('/webhooks/ok', (_req, res, next) => {
      res.send(200, { ok: true });
      return next();
    });
    server.post('/webhooks/uber-direct/:restaurantId', (_req, _res, next) => next(new UnauthorizedError('Token inválido')));
    // Mesmo formato das rotas reais do BFF (async, erro lançado dentro do handler).
    server.post('/webhooks/boom', async () => {
      throw new Error('falhou processando o aviso');
    });
    server.get('/restaurants/me', (_req, res, next) => {
      res.send(200, {});
      return next();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    logged = [];
    const capture = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    };
    spies.push(jest.spyOn(console, 'log').mockImplementation(capture));
    spies.push(jest.spyOn(console, 'warn').mockImplementation(capture));
    spies.push(jest.spyOn(console, 'error').mockImplementation(capture));
  });

  afterEach(() => {
    spies.splice(0).forEach((spy) => spy.mockRestore());
  });

  // O evento `after` do Restify dispara depois da resposta — espera a linha aparecer.
  async function waitForLog(fragment: string): Promise<string[]> {
    for (let i = 0; i < 50 && !logged.some((line) => line.includes(fragment)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return logged;
  }

  it('webhook aceito: 1 linha com status 200', async () => {
    const res = await fetch(`${baseUrl}/webhooks/ok`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cpf: '12345678900' }) });
    expect(res.status).toBe(200);
    const lines = await waitForLog('/webhooks/ok');
    expect(lines.filter((line) => line.startsWith('[webhook]'))).toEqual([expect.stringMatching(/^\[webhook\] POST \/webhooks\/ok → 200 \(\d+ms\)$/)]);
    // Corpo da requisição nunca vai pro log.
    expect(lines.join('\n')).not.toContain('12345678900');
  });

  it('webhook recusado: status + motivo, e o token da query NÃO aparece', async () => {
    const res = await fetch(`${baseUrl}/webhooks/uber-direct/r1?token=SEGREDO-UBER`, { method: 'POST' });
    expect(res.status).toBe(401);
    const lines = await waitForLog('/webhooks/uber-direct/r1');
    expect(lines).toContainEqual(expect.stringMatching(/^\[webhook\] POST \/webhooks\/uber-direct\/r1 → 401 \(\d+ms\) Token inválido$/));
    expect(lines.join('\n')).not.toContain('SEGREDO-UBER');
  });

  it('webhook com erro inesperado: linha de webhook 500 + linha [erro 500] com a pilha', async () => {
    const res = await fetch(`${baseUrl}/webhooks/boom`, { method: 'POST' });
    expect(res.status).toBe(500);
    const lines = await waitForLog('[webhook] POST /webhooks/boom');
    expect(lines).toContainEqual(expect.stringMatching(/^\[webhook\] POST \/webhooks\/boom → 500 \(\d+ms\) falhou processando o aviso$/));
    expect(lines).toContainEqual(expect.stringContaining('[erro 500] POST /webhooks/boom — Error: falhou processando o aviso'));
  });

  it('URL de webhook errada (404) também aparece — ajuda a achar URL mal configurada no parceiro', async () => {
    const res = await fetch(`${baseUrl}/webhooks/nao-existe?token=SEGREDO-404`, { method: 'POST' });
    expect(res.status).toBe(404);
    const lines = await waitForLog('/webhooks/nao-existe');
    expect(lines).toContainEqual(expect.stringMatching(/^\[webhook\] POST \/webhooks\/nao-existe → 404/));
    expect(lines.join('\n')).not.toContain('SEGREDO-404');
  });

  it('rota comum (não webhook) não gera linha de webhook', async () => {
    const res = await fetch(`${baseUrl}/restaurants/me`);
    expect(res.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logged.filter((line) => line.startsWith('[webhook]'))).toEqual([]);
  });

  // specs/0245 AC-1 a AC-3 — erros de regra das ações (fora de /webhooks/).
  it('AC-1: erro de regra (400) gera [erro 400] com método, caminho e mensagem, sem a query', async () => {
    const res = await fetch(`${baseUrl}/restaurants/me/orders/o-1/cancel?x=SEGREDO-Q`, { method: 'PATCH' });
    expect(res.status).toBe(400);
    const lines = await waitForLog('[erro 400]');
    expect(lines).toContainEqual('[erro 400] PATCH /restaurants/me/orders/o-1/cancel — Pedido não pode mais ser cancelado');
    expect(lines.join('\n')).not.toContain('SEGREDO-Q');
  });

  it('AC-1: conflito (409) e permissão (403) também aparecem', async () => {
    await fetch(`${baseUrl}/restaurants/me/accounts-payable/ap-1`, { method: 'DELETE' });
    await fetch(`${baseUrl}/restaurants/me/slug`, { method: 'PUT' });
    const lines = await waitForLog('[erro 403]');
    expect(lines).toContainEqual('[erro 409] DELETE /restaurants/me/accounts-payable/ap-1 — Só é possível excluir conta em aberto');
    expect(lines).toContainEqual('[erro 403] PUT /restaurants/me/slug — Papel do operador não tem acesso a este módulo');
  });

  it('AC-2: 401 e 404 fora de webhook não geram linha; AC-3: webhook não ganha linha [erro 4xx] duplicada', async () => {
    await fetch(`${baseUrl}/restaurants/me/private`);
    await fetch(`${baseUrl}/rota/que/nao/existe`);
    await fetch(`${baseUrl}/webhooks/uber-direct/r9`, { method: 'POST' });
    await waitForLog('/webhooks/uber-direct/r9');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(logged.filter((line) => line.startsWith('[erro 4'))).toEqual([]);
  });
});

describe('request-log — erros das ações (specs/0245, funções puras)', () => {
  it('só 400/403/409/422 fora de /webhooks/', () => {
    expect(shouldLogActionError('/restaurants/me', 409)).toBe(true);
    expect(shouldLogActionError('/restaurants/me', 401)).toBe(false);
    expect(shouldLogActionError('/restaurants/me', 404)).toBe(false);
    expect(shouldLogActionError('/restaurants/me', 429)).toBe(false);
    expect(shouldLogActionError('/webhooks/mercadopago', 400)).toBe(false);
  });

  it('formata numa linha só, curta', () => {
    expect(formatActionErrorLogLine({ method: 'PUT', path: '/x?token=t', statusCode: 422, errorMessage: 'a\n  b' })).toBe('[erro 422] PUT /x — a b');
  });
});

// specs/0249 S09 — uma linha por pedido criado e por pagamento aprovado; as demais requisições com sucesso seguem sem log.
describe('request-log — pedido criado e pagamento aprovado (specs/0249 S09)', () => {
  // Pedido com dados pessoais de propósito: nada disso pode aparecer na linha.
  const order = {
    id: 'o-46', restaurantId: 'r-1', orderNumber: 46, paymentMethod: 'pix',
    customerName: 'Maria Silva', customerPhone: '11999998888', customerEmail: 'maria@exemplo.com', customerCpf: '12345678900',
    deliveryAddress: { street: 'Rua das Flores', number: '100' }, trackingToken: 'TOKEN-RASTREIO', cardToken: 'CARD-TOKEN',
  };
  const PERSONAL = /Maria|11999998888|maria@exemplo|12345678900|Rua das Flores|TOKEN-RASTREIO|CARD-TOKEN/;

  it('formata com evento, método, caminho sem query, status, tempo, restaurante, pedido e forma', () => {
    const req = {};
    markSuccessLog(req, 'pagamento aprovado', order);
    const line = formatSuccessLogLine({ method: 'POST', path: '/webhooks/mercadopago?x=1', statusCode: 200, durationMs: 12.6, mark: getSuccessLogMark(req)! });
    expect(line).toBe('[sucesso] pagamento aprovado POST /webhooks/mercadopago → 200 (13ms) restaurante=r-1 pedido=o-46 #46 forma=pix');
    expect(line).not.toMatch(PERSONAL);
  });

  let server: Server;
  let baseUrl: string;
  let logged: string[];
  const spies: jest.SpyInstance[] = [];

  beforeAll(async () => {
    server = restify.createServer();
    server.on('restifyError', handleError);
    registerSuccessLog(server);
    server.post('/orders', async (req, res) => {
      markSuccessLog(req, 'pedido criado', order);
      res.send(201, order);
    });
    server.get('/restaurants/me/orders', async (_req, res) => {
      res.send(200, []);
    });
    server.post('/marcado-e-falhou', async (req) => {
      markSuccessLog(req, 'pedido criado', order);
      throw new ConflictError('falhou depois de marcar');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    logged = [];
    const capture = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
    spies.push(jest.spyOn(console, 'log').mockImplementation(capture));
    spies.push(jest.spyOn(console, 'warn').mockImplementation(capture));
    spies.push(jest.spyOn(console, 'error').mockImplementation(capture));
  });

  afterEach(() => { spies.splice(0).forEach((spy) => spy.mockRestore()); });

  it('pedido criado: 1 linha [sucesso] com rota, status, tempo e ids — sem dados pessoais', async () => {
    const res = await fetch(`${baseUrl}/orders?token=SEGREDO`, { method: 'POST' });
    expect(res.status).toBe(201);
    for (let i = 0; i < 50 && !logged.some((line) => line.startsWith('[sucesso]')); i++) await new Promise((r) => setTimeout(r, 10));
    const lines = logged.filter((line) => line.startsWith('[sucesso]'));
    expect(lines).toEqual([expect.stringMatching(/^\[sucesso\] pedido criado POST \/orders → 201 \(\d+ms\) restaurante=r-1 pedido=o-46 #46 forma=pix$/)]);
    expect(lines.join('\n')).not.toMatch(PERSONAL);
    expect(lines.join('\n')).not.toContain('SEGREDO');
  });

  it('requisição com sucesso não marcada (ex. listar pedidos) e erro depois de marcar não geram linha', async () => {
    await fetch(`${baseUrl}/restaurants/me/orders`);
    const failed = await fetch(`${baseUrl}/marcado-e-falhou`, { method: 'POST' });
    expect(failed.status).toBe(409);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(logged.filter((line) => line.startsWith('[sucesso]'))).toEqual([]);
  });
});
