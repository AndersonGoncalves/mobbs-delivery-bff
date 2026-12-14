import { LalamoveApiError, LalamoveClient, lalamoveEnvironmentFromKey } from './lalamove-client';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as unknown as Response;
}

describe('LalamoveClient (specs/0307 REQ-14)', () => {
  it('AC-13: ambiente pelo prefixo da chave', () => {
    expect(lalamoveEnvironmentFromKey('pk_test_abc')).toBe('sandbox');
    expect(lalamoveEnvironmentFromKey('pk_prod_abc')).toBe('production');
    expect(lalamoveEnvironmentFromKey('outra')).toBeNull();
  });

  it('AC-13: chave pk_test chama o sandbox e pk_prod chama produção', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { data: [] }));
    const client = new LalamoveClient(fetchImpl);
    await client.getCities({ apiKey: 'pk_test_1', apiSecret: 's' });
    await client.getCities({ apiKey: 'pk_prod_1', apiSecret: 's' });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://rest.sandbox.lalamove.com/v3/cities');
    expect(fetchImpl.mock.calls[1][0]).toBe('https://rest.lalamove.com/v3/cities');
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toMatch(/^hmac pk_test_1:\d+:[0-9a-f]{64}$/);
  });

  it('cotação manda serviceType, pt_BR e as paradas, e devolve o `data`', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(201, { data: { quotationId: 'q-1' } }));
    const result = await new LalamoveClient(fetchImpl).createQuotation({ apiKey: 'pk_test_1', apiSecret: 's' }, {
      serviceType: 'LALAGO',
      stops: [{ coordinates: { lat: '1', lng: '2' }, address: 'A' }, { coordinates: { lat: '3', lng: '4' }, address: 'B' }],
    });
    expect(result).toEqual({ quotationId: 'q-1' });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
      data: { serviceType: 'LALAGO', language: 'pt_BR', stops: [{ coordinates: { lat: '1', lng: '2' }, address: 'A' }, { coordinates: { lat: '3', lng: '4' }, address: 'B' }] },
    });
  });

  it('erro da Lalamove vira LalamoveApiError com status e id', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(402, { errors: [{ id: 'ERR_INSUFFICIENT_CREDIT', message: 'no credit' }] }));
    const error = await new LalamoveClient(fetchImpl).placeOrder({ apiKey: 'pk_test_1', apiSecret: 's' }, {
      quotationId: 'q', sender: { stopId: '1', name: 'R', phone: '+5511' }, recipient: { stopId: '2', name: 'C', phone: '+5511' },
    }).catch((e) => e);
    expect(error).toBeInstanceOf(LalamoveApiError);
    expect(error).toMatchObject({ status: 402, errorId: 'ERR_INSUFFICIENT_CREDIT' });
  });

  it('cancelamento (204) e webhook (PATCH) não quebram sem corpo', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(204, undefined));
    const client = new LalamoveClient(fetchImpl);
    await expect(client.cancelOrder({ apiKey: 'pk_test_1', apiSecret: 's' }, 'ord-1')).resolves.toBeUndefined();
    await client.setWebhook({ apiKey: 'pk_test_1', apiSecret: 's' }, 'https://api/webhooks/lalamove');
    expect(fetchImpl.mock.calls[0][1].method).toBe('DELETE');
    expect(fetchImpl.mock.calls[1][1].method).toBe('PATCH');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ data: { url: 'https://api/webhooks/lalamove' } });
  });
});
