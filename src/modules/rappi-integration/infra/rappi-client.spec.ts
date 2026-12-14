import { RappiApiError, RappiAuthError, RappiClient, RappiInvalidTransitionError } from './rappi-client';

function response(status: number, body: unknown = '') {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: jest.fn().mockResolvedValue(text) } as unknown as Response;
}

describe('RappiClient (specs/0308-integracao-rappi)', () => {
  const LEGACY = 'https://legacy.test';
  const API = 'https://api.test';

  it('login usa o endpoint de integrações (com a barra final) e devolve token e validade', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, { access_token: 'tok', token_type: 'Bearer', expires_in: 86400 }));
    const client = new RappiClient(LEGACY, API, fetchImpl);

    await expect(client.login('id', 'secret')).resolves.toEqual({ accessToken: 'tok', expiresIn: 86400 });
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/restaurants/auth/v1/token/login/integrations/', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ client_id: 'id', client_secret: 'secret' }),
    }));
  });

  it('chamadas levam x-authorization (não Authorization) e os caminhos da família antiga', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, ''));
    const client = new RappiClient(LEGACY, API, fetchImpl);

    await client.takeOrder('tok', '123');
    await client.rejectOrder('tok', '123', 'ITEM_OUT_OF_STOCK', 'Acabou');
    await client.readyForPickup('tok', '123');

    expect(fetchImpl).toHaveBeenNthCalledWith(1, 'https://legacy.test/api/v2/restaurants-integrations-public-api/orders/123/take', expect.objectContaining({ method: 'PUT', headers: { 'x-authorization': 'Bearer tok' } }));
    expect(fetchImpl).toHaveBeenNthCalledWith(2, 'https://legacy.test/api/v2/restaurants-integrations-public-api/orders/123/reject', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ reason: 'Acabou', cancel_type: 'ITEM_OUT_OF_STOCK' }),
    }));
    expect(fetchImpl).toHaveBeenNthCalledWith(3, 'https://legacy.test/api/v2/restaurants-integrations-public-api/orders/123/ready-for-pickup', expect.objectContaining({ method: 'POST' }));
  });

  it('lista de lojas e de pedidos vira array (resposta inesperada vira lista vazia)', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response(200, [{ integrationId: 11, rappiId: 900, name: 'Loja' }]))
      .mockResolvedValueOnce(response(200, { not: 'a list' }));
    const client = new RappiClient(LEGACY, API, fetchImpl);

    await expect(client.listStores('tok')).resolves.toEqual([{ integrationId: '11', rappiId: '900', name: 'Loja' }]);
    await expect(client.getNewOrders('tok')).resolves.toEqual([]);
  });

  it('erros viram exceções tipadas: 401 auth, 400 transição inválida, outros genéricos', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response(401, 'unauthorized'))
      .mockResolvedValueOnce(response(400, 'invalid transition'))
      .mockResolvedValueOnce(response(500, 'boom'));
    const client = new RappiClient(LEGACY, API, fetchImpl);

    await expect(client.takeOrder('tok', '1')).rejects.toBeInstanceOf(RappiAuthError);
    await expect(client.takeOrder('tok', '1')).rejects.toBeInstanceOf(RappiInvalidTransitionError);
    await expect(client.takeOrder('tok', '1')).rejects.toBeInstanceOf(RappiApiError);
  });

  it('cadastro de webhook devolve o secret', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(200, { event: 'NEW_ORDER', secret: 's-1' }));
    const client = new RappiClient(LEGACY, API, fetchImpl);
    await expect(client.createWebhook('tok', 'NEW_ORDER', 'https://bff/webhooks/rappi?event=NEW_ORDER', ['9'])).resolves.toEqual({ secret: 's-1' });
  });
});
