import type { Request } from 'restify';
import { buildRateLimitMiddleware } from './rate-limit.middleware';

function buildReq(ip: string): Request {
  return { headers: {}, socket: { remoteAddress: ip } } as unknown as Request;
}

describe('rateLimitMiddleware', () => {
  afterEach(() => jest.useRealTimers());

  it('permite até `max` requisições dentro da janela e rejeita a seguinte com 429', async () => {
    const middleware = buildRateLimitMiddleware({ windowMs: 10_000, max: 3 });
    const req = buildReq('1.2.3.4');

    await middleware(req);
    await middleware(req);
    await middleware(req);
    await expect(middleware(req)).rejects.toMatchObject({ statusCode: 429 });
  });

  it('cada IP tem sua própria contagem, independente', async () => {
    const middleware = buildRateLimitMiddleware({ windowMs: 10_000, max: 1 });

    await middleware(buildReq('1.1.1.1'));
    await expect(middleware(buildReq('1.1.1.1'))).rejects.toMatchObject({ statusCode: 429 });
    await expect(middleware(buildReq('2.2.2.2'))).resolves.toBeUndefined();
  });

  it('libera de novo depois que a janela expira', async () => {
    jest.useFakeTimers();
    const middleware = buildRateLimitMiddleware({ windowMs: 10_000, max: 1 });
    const req = buildReq('3.3.3.3');

    await middleware(req);
    await expect(middleware(req)).rejects.toMatchObject({ statusCode: 429 });

    jest.advanceTimersByTime(10_001);

    await expect(middleware(req)).resolves.toBeUndefined();
  });

  // specs/0361 AC-8 — o IP vem do CF-Connecting-IP (Cloudflare, sobrescrito pelo nginx); um
  // X-Forwarded-For forjado não muda o contador.
  it('AC-8: usa CF-Connecting-IP e ignora um X-Forwarded-For forjado', async () => {
    const middleware = buildRateLimitMiddleware({ windowMs: 10_000, max: 1 });
    const withForged = (forged: string) =>
      ({ headers: { 'cf-connecting-ip': '9.9.9.9', 'x-real-ip': '172.68.0.1', 'x-forwarded-for': `${forged}, 9.9.9.9` }, socket: { remoteAddress: '127.0.0.1' } }) as unknown as Request;

    await middleware(withForged('1.1.1.1'));
    // Mesmo IP real com outro X-Forwarded-For inventado -> mesmo contador -> 429.
    await expect(middleware(withForged('2.2.2.2'))).rejects.toMatchObject({ statusCode: 429 });
    // Outro IP real -> outro contador.
    const other = { headers: { 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '1.1.1.1' }, socket: { remoteAddress: '127.0.0.1' } } as unknown as Request;
    await expect(middleware(other)).resolves.toBeUndefined();
  });

  it('sem CF-Connecting-IP usa o X-Real-IP do nginx; sem nenhum dos dois, o IP do socket (nunca o X-Forwarded-For)', async () => {
    const middleware = buildRateLimitMiddleware({ windowMs: 10_000, max: 1 });
    const viaNginx = (forged: string) =>
      ({ headers: { 'x-real-ip': '7.7.7.7', 'x-forwarded-for': forged }, socket: { remoteAddress: '127.0.0.1' } }) as unknown as Request;

    await middleware(viaNginx('1.1.1.1'));
    await expect(middleware(viaNginx('2.2.2.2'))).rejects.toMatchObject({ statusCode: 429 });

    const direct = (forged: string) => ({ headers: { 'x-forwarded-for': forged }, socket: { remoteAddress: '6.6.6.6' } }) as unknown as Request;
    await middleware(direct('3.3.3.3'));
    await expect(middleware(direct('4.4.4.4'))).rejects.toMatchObject({ statusCode: 429 });
  });
});
