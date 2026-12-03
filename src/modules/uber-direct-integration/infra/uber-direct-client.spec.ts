import { UberDirectClient } from './uber-direct-client';

function mockFetchOnce(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
  }) as unknown as typeof fetch;
}

describe('UberDirectClient (specs/0121-integracao-uber-entregas)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('createQuote: POST /v1/customers/:customerId/delivery_quotes com endereços como string JSON', async () => {
    mockFetchOnce(200, { id: 'quote-1', kind: 'delivery_quote', fee: 1200, currency: 'BRL' });
    const client = new UberDirectClient();

    const quote = await client.createQuote(
      'token-1',
      'uber-customer-1',
      { streetAddress: 'Av. Central, 1', city: 'São Paulo', state: 'SP', zipCode: '01000000' },
      { streetAddress: 'Rua das Flores, 123', city: 'São Paulo', state: 'SP', zipCode: '' },
    );

    expect(quote.id).toBe('quote-1');
    const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.uber.com/v1/customers/uber-customer-1/delivery_quotes');
    expect(options.headers.Authorization).toBe('Bearer token-1');
    const body = JSON.parse(options.body);
    expect(JSON.parse(body.pickup_address)).toMatchObject({ city: 'São Paulo', zip_code: '01000000' });
  });

  it('createDelivery: POST /v1/customers/:customerId/deliveries com quote_id e manifest_items', async () => {
    mockFetchOnce(200, { id: 'del-1', status: 'pending', tracking_url: 'https://track.uber.com/del-1' });
    const client = new UberDirectClient();

    const delivery = await client.createDelivery('token-1', 'uber-customer-1', {
      quoteId: 'quote-1',
      pickup: { streetAddress: 'Av. Central, 1', city: 'São Paulo', state: 'SP', zipCode: '01000000' },
      pickupName: 'Prime Pizza',
      pickupPhoneNumber: '11999990000',
      dropoff: { streetAddress: 'Rua das Flores, 123', city: 'São Paulo', state: 'SP', zipCode: '' },
      dropoffName: 'João',
      dropoffPhoneNumber: '11988880000',
      manifestItems: [{ name: 'Pizza', quantity: 2 }],
    });

    expect(delivery.id).toBe('del-1');
    const [url, options] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://api.uber.com/v1/customers/uber-customer-1/deliveries');
    const body = JSON.parse(options.body);
    expect(body.quote_id).toBe('quote-1');
    expect(body.manifest_items).toEqual([{ name: 'Pizza', quantity: 2 }]);
  });

  it('testMode true: inclui test_specifications (Robo Courier, modo "auto") no POST /deliveries', async () => {
    mockFetchOnce(200, { id: 'del-1', status: 'pending' });
    const client = new UberDirectClient(true);

    await client.createDelivery('token-1', 'uber-customer-1', {
      quoteId: 'quote-1',
      pickup: { streetAddress: 'Av. Central, 1', city: 'São Paulo', state: 'SP', zipCode: '01000000' },
      pickupName: 'Prime Pizza',
      pickupPhoneNumber: '+5511999990000',
      dropoff: { streetAddress: 'Rua das Flores, 123', city: 'São Paulo', state: 'SP', zipCode: '' },
      dropoffName: 'João',
      dropoffPhoneNumber: '+5511988880000',
      manifestItems: [{ name: 'Pizza', quantity: 2 }],
    });

    const [, options] = (global.fetch as jest.Mock).mock.calls[0];
    const body = JSON.parse(options.body);
    expect(body.test_specifications).toEqual({ robo_courier_specification: { mode: 'auto' } });
  });

  it('testMode false (default): não inclui test_specifications no POST /deliveries', async () => {
    mockFetchOnce(200, { id: 'del-1', status: 'pending' });
    const client = new UberDirectClient();

    await client.createDelivery('token-1', 'uber-customer-1', {
      quoteId: 'quote-1',
      pickup: { streetAddress: 'Av. Central, 1', city: 'São Paulo', state: 'SP', zipCode: '01000000' },
      pickupName: 'Prime Pizza',
      pickupPhoneNumber: '+5511999990000',
      dropoff: { streetAddress: 'Rua das Flores, 123', city: 'São Paulo', state: 'SP', zipCode: '' },
      dropoffName: 'João',
      dropoffPhoneNumber: '+5511988880000',
      manifestItems: [{ name: 'Pizza', quantity: 2 }],
    });

    const [, options] = (global.fetch as jest.Mock).mock.calls[0];
    const body = JSON.parse(options.body);
    expect(body.test_specifications).toBeUndefined();
  });

  it('erro da API (cotação recusada) lança com o corpo da resposta', async () => {
    mockFetchOnce(422, { message: 'fora da área de cobertura' });
    const client = new UberDirectClient();

    await expect(
      client.createQuote(
        'token-1',
        'uber-customer-1',
        { streetAddress: 'Av. Central, 1', city: 'São Paulo', state: 'SP', zipCode: '01000000' },
        { streetAddress: 'Rua X', city: 'São Paulo', state: 'SP', zipCode: '' },
      ),
    ).rejects.toThrow('fora da área de cobertura');
  });
});

// specs/0121 T017 — o erro da Uber carrega o HTTP, o código e o detalhe, para quem chama distinguir recusa de falha.
describe('UberDirectApiError (specs/0121 T017)', () => {
  function mockError(status: number, text: string) {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status, text: () => Promise.resolve(text) }) as unknown as typeof fetch;
  }
  const address = { streetAddress: 'Rua A', city: 'Fortaleza', state: 'CE', zipCode: '60000000' };

  it('lê código e detalhe do corpo JSON', async () => {
    mockError(400, JSON.stringify({ code: 'address_undeliverable', message: 'm', metadata: { details: 'longe demais' } }));
    await expect(new UberDirectClient().createQuote('t', 'c', address, address)).rejects.toMatchObject({ name: 'UberDirectApiError', status: 400, code: 'address_undeliverable', detail: 'longe demais' });
  });

  it('corpo que não é JSON não quebra', async () => {
    mockError(502, '<html>bad gateway</html>');
    await expect(new UberDirectClient().createQuote('t', 'c', address, address)).rejects.toMatchObject({ status: 502, code: undefined, detail: undefined });
  });
});
