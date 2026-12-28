import type { Server } from 'restify';

import { CreateAccessController } from './create-access.controller';
import type { IFirebaseAccountService } from '../../../shared/auth/firebase-account.service';

type Handler = (req: unknown, res: { json: jest.Mock }) => Promise<void>;

// specs/0378 REQ-10 — "Criar seu acesso": a conta só é criada para e-mail já convidado (operador ativo ou revendedor).
describe('CreateAccessController (specs/0378)', () => {
  function setup(opts: { operator?: boolean; reseller?: { isActive: boolean } } = {}) {
    const routes: Record<string, Handler[]> = {};
    const reg = (m: string) => (path: string, ...h: Handler[]) => { routes[`${m} ${path}`] = h; };
    const application = { get: reg('GET'), put: reg('PUT'), patch: reg('PATCH'), post: reg('POST'), del: reg('DEL') } as unknown as Server;
    const accounts: jest.Mocked<IFirebaseAccountService> = {
      emailHasAccount: jest.fn().mockResolvedValue(false),
      createAccount: jest.fn().mockResolvedValue('uid-novo'),
      deleteAccount: jest.fn(),
    };
    new CreateAccessController(
      { findActiveOperatorByEmail: jest.fn().mockResolvedValue(opts.operator ? { id: 'op-1' } : null) } as never,
      { findByEmail: jest.fn().mockResolvedValue(opts.reseller ?? null) } as never,
      accounts,
    ).initializeRoutes(application);
    const handlers = routes['POST /auth/create-access'];
    const json = jest.fn();
    const call = (body: Record<string, unknown>) => handlers[handlers.length - 1]({ body }, { json });
    return { call, json, accounts };
  }
  const body = { email: 'Garcom@Exemplo.com', password: 'segredo1' };

  it('operador convidado: cria a conta com o e-mail em minúsculas', async () => {
    const { call, json, accounts } = setup({ operator: true });
    await call(body);
    expect(accounts.createAccount).toHaveBeenCalledWith('garcom@exemplo.com', 'segredo1');
    expect(json).toHaveBeenCalledWith(201, { created: true });
  });

  it('revendedor ativo também cria', async () => {
    const { call, accounts } = setup({ reseller: { isActive: true } });
    await call(body);
    expect(accounts.createAccount).toHaveBeenCalled();
  });

  it('AC-3: e-mail não convidado (ou revendedor inativo) é recusado sem criar conta', async () => {
    for (const opts of [{}, { reseller: { isActive: false } }]) {
      const { call, accounts } = setup(opts);
      await expect(call(body)).rejects.toBeDefined();
      expect(accounts.createAccount).not.toHaveBeenCalled();
    }
  });

  it('AC-5: e-mail que já tem conta → EMAIL_HAS_ACCOUNT', async () => {
    const { call, accounts } = setup({ operator: true });
    accounts.emailHasAccount.mockResolvedValue(true);
    await expect(call(body)).rejects.toMatchObject({ signupCode: 'EMAIL_HAS_ACCOUNT' });
  });
});
