import { RappiAuthService } from './rappi-auth.service';
import { RappiAuthError, RappiClient } from './rappi-client';

function buildClient(login = jest.fn().mockResolvedValue({ accessToken: 'tok-1', expiresIn: 1000 })) {
  return { login } as unknown as RappiClient & { login: jest.Mock };
}

describe('RappiAuthService (specs/0308-integracao-rappi REQ-1)', () => {
  it('AC-1: reaproveita o token até perto de vencer e renova depois', async () => {
    let now = 0;
    const client = buildClient(jest.fn().mockResolvedValueOnce({ accessToken: 'tok-1', expiresIn: 1000 }).mockResolvedValueOnce({ accessToken: 'tok-2', expiresIn: 1000 }));
    const auth = new RappiAuthService(client, 'id', 'secret', () => now);

    expect(await auth.getAccessToken()).toBe('tok-1');
    now = 800_000;
    expect(await auth.getAccessToken()).toBe('tok-1');
    now = 901_000; // passou de 90% da validade
    expect(await auth.getAccessToken()).toBe('tok-2');
    expect(client.login).toHaveBeenCalledTimes(2);
    expect(client.login).toHaveBeenCalledWith('id', 'secret');
  });

  it('chamadas concorrentes fazem um login só', async () => {
    const client = buildClient();
    const auth = new RappiAuthService(client, 'id', 'secret');
    const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()]);
    expect(tokens).toEqual(['tok-1', 'tok-1', 'tok-1']);
    expect(client.login).toHaveBeenCalledTimes(1);
  });

  it('401 renova o token e tenta mais uma vez', async () => {
    const client = buildClient(jest.fn().mockResolvedValueOnce({ accessToken: 'velho', expiresIn: 1000 }).mockResolvedValueOnce({ accessToken: 'novo', expiresIn: 1000 }));
    const auth = new RappiAuthService(client, 'id', 'secret');
    const call = jest.fn().mockRejectedValueOnce(new RappiAuthError(401, 'expirado')).mockResolvedValueOnce('ok');

    await expect(auth.withToken(call)).resolves.toBe('ok');
    expect(call).toHaveBeenNthCalledWith(1, 'velho');
    expect(call).toHaveBeenNthCalledWith(2, 'novo');
  });

  it('REQ-3: sem credencial não está configurado e não tenta login', async () => {
    const client = buildClient();
    const auth = new RappiAuthService(client, undefined, 'secret');
    expect(auth.isConfigured()).toBe(false);
    await expect(auth.getAccessToken()).rejects.toThrow('RAPPI_CLIENT_ID');
    expect(client.login).not.toHaveBeenCalled();
  });
});
