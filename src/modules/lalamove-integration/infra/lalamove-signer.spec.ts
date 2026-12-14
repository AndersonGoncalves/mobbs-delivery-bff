import { createHmac } from 'crypto';

import { buildLalamoveHeaders, signLalamoveRequest } from './lalamove-signer';

describe('lalamove-signer (specs/0307 REQ-13/REQ-14)', () => {
  it('assina "<timestamp>\\r\\n<METODO>\\r\\n<path>\\r\\n\\r\\n<corpo>" com HMAC-SHA256 em hex minúsculo', () => {
    const expected = createHmac('sha256', 'sk_test_secret')
      .update('1700000000000\r\nPOST\r\n/v3/quotations\r\n\r\n{"data":{}}')
      .digest('hex');
    expect(signLalamoveRequest({ secret: 'sk_test_secret', timestamp: '1700000000000', method: 'post', path: '/v3/quotations', body: '{"data":{}}' })).toBe(expected);
  });

  it('monta Authorization "hmac key:timestamp:assinatura", Market BR e Request-ID', () => {
    const headers = buildLalamoveHeaders({
      key: 'pk_test_key', secret: 'sk_test_secret', method: 'GET', path: '/v3/cities', body: '',
      now: () => 1700000000000, requestId: () => 'req-1',
    });
    const signature = signLalamoveRequest({ secret: 'sk_test_secret', timestamp: '1700000000000', method: 'GET', path: '/v3/cities', body: '' });
    expect(headers.Authorization).toBe(`hmac pk_test_key:1700000000000:${signature}`);
    expect(headers.Market).toBe('BR');
    expect(headers['Request-ID']).toBe('req-1');
  });
});
