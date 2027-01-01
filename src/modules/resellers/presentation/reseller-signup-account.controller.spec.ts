import type { Request, Response, Server } from 'restify';

import { ResellerController } from './reseller.controller';
import type { IFirebaseAccountService } from '../../../shared/auth/firebase-account.service';

type Handler = (req: Partial<Request> & Record<string, unknown>, res: Pick<Response, 'json'>) => Promise<void>;

// specs/0378 — POST /reseller/signup/account: sem login; travas antes; conta no Firebase só com o cadastro aprovado.
describe('ResellerController — cadastro com criação de conta (specs/0378)', () => {
  function setup(opts: { exists?: boolean; createFails?: boolean } = {}) {
    const routes: Record<string, Handler[]> = {};
    const reg = (m: string) => (path: string, ...h: Handler[]) => { routes[`${m} ${path}`] = h; };
    const application = { get: reg('GET'), put: reg('PUT'), patch: reg('PATCH'), post: reg('POST'), del: reg('DEL') } as unknown as Server;
    const resellerRepository = {
      findByEmail: jest.fn().mockResolvedValue(opts.exists ? { id: 'rs-x' } : null),
      findByCode: jest.fn().mockResolvedValue(null),
      create: opts.createFails ? jest.fn().mockRejectedValue(new Error('falha ao gravar')) : jest.fn().mockImplementation(async (input) => ({ id: 'rs-1', ...input })),
    };
    const accounts: jest.Mocked<IFirebaseAccountService> = {
      emailHasAccount: jest.fn().mockResolvedValue(false),
      createAccount: jest.fn().mockResolvedValue('uid-novo'),
      deleteAccount: jest.fn().mockResolvedValue(undefined),
    };
    const noop = jest.fn();
    new ResellerController(resellerRepository as never, {} as never, {} as never, {} as never, {} as never, noop as never, {} as never, {} as never, accounts)
      .initializeRoutes(application);
    const handlers = routes['POST /reseller/signup/account'];
    const json = jest.fn();
    const call = (body: Record<string, unknown>) => handlers[handlers.length - 1]({ body } as never, { json });
    return { call, json, accounts, resellerRepository };
  }
  const body = (email = 'ana@exemplo.com') => ({ name: 'Ana', phone: '11988887777', contractAccepted: true, email, password: 'segredo1' });

  it('AC-2: cadastro aprovado cria a conta e o revendedor pendente com signupUid da conta nova', async () => {
    const { call, json, accounts, resellerRepository } = setup();
    await call(body());
    expect(accounts.createAccount).toHaveBeenCalledWith('ana@exemplo.com', 'segredo1');
    expect(resellerRepository.create).toHaveBeenCalledWith(expect.objectContaining({ email: 'ana@exemplo.com', signupUid: 'uid-novo', approvalStatus: 'pendente' }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'rs-1' }));
  });

  it('AC-3: e-mail descartável ou já revendedor é recusado sem criar conta', async () => {
    const descartavel = setup();
    await expect(descartavel.call(body('x@sharklasers.com'))).rejects.toMatchObject({ signupCode: 'DISPOSABLE_EMAIL' });
    expect(descartavel.accounts.createAccount).not.toHaveBeenCalled();
    const jaExiste = setup({ exists: true });
    await expect(jaExiste.call(body())).rejects.toBeDefined();
    expect(jaExiste.accounts.createAccount).not.toHaveBeenCalled();
  });

  it('AC-4: falha ao gravar o revendedor apaga a conta criada', async () => {
    const { call, accounts } = setup({ createFails: true });
    await expect(call(body())).rejects.toThrow('falha ao gravar');
    expect(accounts.deleteAccount).toHaveBeenCalledWith('uid-novo');
  });
});
