import * as admin from 'firebase-admin';
import type { Request } from 'restify';

import { firebaseAuthMiddleware } from './firebase-auth.middleware';

jest.mock('firebase-admin', () => ({
  apps: [],
  initializeApp: jest.fn(),
  auth: jest.fn(),
}));

function buildRequest(authorization?: string): Request {
  return { headers: { authorization } } as unknown as Request;
}

describe('firebaseAuthMiddleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('AC-6: rejeita com 401 sem executar handler de negócio quando não há header Authorization', async () => {
    const req = buildRequest(undefined);

    await expect(firebaseAuthMiddleware(req)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('AC-6: rejeita com 401 quando o token é inválido', async () => {
    const verifyIdToken = jest.fn().mockRejectedValue(new Error('invalid'));
    (admin.auth as unknown as jest.Mock).mockReturnValue({ verifyIdToken });
    const req = buildRequest('Bearer token-invalido');

    await expect(firebaseAuthMiddleware(req)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('AC-7: disponibiliza req.user (uid/email) quando o token é válido', async () => {
    const verifyIdToken = jest.fn().mockResolvedValue({ uid: 'uid-123', email: 'ana@example.com' });
    (admin.auth as unknown as jest.Mock).mockReturnValue({ verifyIdToken });
    const req = buildRequest('Bearer token-valido');

    await firebaseAuthMiddleware(req);

    expect(req.user).toEqual({ uid: 'uid-123', email: 'ana@example.com', emailVerified: false });
  });

  it('specs/0361 AC-1: guarda email_verified e o provedor do login; senha sem e-mail confirmado continua autenticada', async () => {
    const verifyIdToken = jest.fn().mockResolvedValue({
      uid: 'uid-1', email: 'cliente@example.com', email_verified: false, firebase: { sign_in_provider: 'password' },
    });
    (admin.auth as unknown as jest.Mock).mockReturnValue({ verifyIdToken });
    const req = buildRequest('Bearer token-valido');

    // Rota do cliente do app (só este middleware) segue aceitando a conta: nada muda para o cliente.
    await expect(firebaseAuthMiddleware(req)).resolves.toBeUndefined();

    expect(req.user).toMatchObject({ uid: 'uid-1', emailVerified: false, signInProvider: 'password' });
  });

  it('specs/0361: login Google com e-mail confirmado', async () => {
    const verifyIdToken = jest.fn().mockResolvedValue({
      uid: 'uid-2', email: 'g@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' },
    });
    (admin.auth as unknown as jest.Mock).mockReturnValue({ verifyIdToken });
    const req = buildRequest('Bearer token-valido');

    await firebaseAuthMiddleware(req);

    expect(req.user).toMatchObject({ emailVerified: true, signInProvider: 'google.com' });
  });
});
