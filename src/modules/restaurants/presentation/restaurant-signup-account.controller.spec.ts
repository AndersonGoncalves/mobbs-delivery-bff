import type { Request, Response, Server } from 'restify';

import { RestaurantSignupController } from './restaurant-signup.controller';
import type { IFirebaseAccountService } from '../../../shared/auth/firebase-account.service';
import type { SignupAbuseGuard } from '../domain/services/signup-abuse-guard';

type Handler = (req: Partial<Request> & Record<string, unknown>, res: Pick<Response, 'json'>) => Promise<void>;

// specs/0378 — POST /restaurants/signup/account: sem login; travas antes; conta no Firebase só com o cadastro aprovado.
describe('RestaurantSignupController — cadastro com criação de conta (specs/0378)', () => {
  function setup(opts: { operatorExists?: boolean; guardError?: Error; createFails?: boolean } = {}) {
    const routes: Record<string, Handler[]> = {};
    const reg = (m: string) => (path: string, ...h: Handler[]) => { routes[`${m} ${path}`] = h; };
    const application = { get: reg('GET'), put: reg('PUT'), patch: reg('PATCH'), post: reg('POST'), del: reg('DEL') } as unknown as Server;
    const restaurantRepository = {
      findBySlug: jest.fn().mockResolvedValue(null),
      create: opts.createFails ? jest.fn().mockRejectedValue(new Error('falha ao gravar')) : jest.fn().mockResolvedValue({ id: 'r-1', name: 'Pizzaria', slug: 'pizzaria' }),
    };
    const operatorRepository = {
      findByEmail: jest.fn().mockResolvedValue(opts.operatorExists ? { id: 'op-x' } : null),
      create: jest.fn().mockResolvedValue({ id: 'op-1' }),
    };
    const accounts: jest.Mocked<IFirebaseAccountService> = {
      emailHasAccount: jest.fn().mockResolvedValue(false),
      createAccount: jest.fn().mockResolvedValue('uid-novo'),
      deleteAccount: jest.fn().mockResolvedValue(undefined),
    };
    const guard = { assertCanSignup: opts.guardError ? jest.fn().mockRejectedValue(opts.guardError) : jest.fn().mockResolvedValue(undefined) } as unknown as SignupAbuseGuard;
    const any = { create: jest.fn().mockResolvedValue({ id: 'x' }), update: jest.fn().mockResolvedValue({ id: 'x' }) };
    new RestaurantSignupController(
      restaurantRepository as never, operatorRepository as never, any as never, any as never, any as never,
      { create: jest.fn() } as never, { findCustomerIdByCode: jest.fn().mockResolvedValue(null) } as never, any as never,
      { findByCode: jest.fn().mockResolvedValue(null) } as never, { create: jest.fn() } as never,
      undefined, guard, accounts,
    ).initializeRoutes(application);
    const handlers = routes['POST /restaurants/signup/account'];
    const json = jest.fn();
    const call = (body: Record<string, unknown>) => handlers[handlers.length - 1]({ body, query: {}, headers: {}, connection: { remoteAddress: '1.2.3.4' } } as never, { json });
    return { call, json, accounts, restaurantRepository, operatorRepository, handlers };
  }
  const body = (email = 'Joao@Exemplo.com') => ({ name: 'Pizzaria', whatsapp: '11999999999', businessType: 'pizzaria', email, password: 'segredo1' });

  it('AC-1: cadastro aprovado cria a conta, a loja e o dono com createdByUid da conta nova', async () => {
    const { call, json, accounts, operatorRepository } = setup();
    await call(body());
    expect(accounts.createAccount).toHaveBeenCalledWith('joao@exemplo.com', 'segredo1');
    expect(operatorRepository.create).toHaveBeenCalledWith('r-1', 'joao@exemplo.com', 'dono', '', undefined, undefined, 'uid-novo');
    expect(json).toHaveBeenCalledWith(201, { restaurantId: 'r-1', slug: 'pizzaria' });
  });

  it('AC-3: e-mail descartável é recusado sem criar conta no Firebase', async () => {
    const { call, accounts } = setup();
    await expect(call(body('alguem@guerrillamail.com'))).rejects.toMatchObject({ signupCode: 'DISPOSABLE_EMAIL' });
    expect(accounts.createAccount).not.toHaveBeenCalled();
  });

  it('AC-3/AC-8: trava do 0361 (limite por IP, WhatsApp) recusa antes de criar a conta', async () => {
    const erro = Object.assign(new Error('Muitos cadastros'), { signupCode: 'SIGNUP_IP_LIMIT' });
    const { call, accounts } = setup({ guardError: erro });
    await expect(call(body())).rejects.toBe(erro);
    expect(accounts.createAccount).not.toHaveBeenCalled();
  });

  it('AC-3: e-mail já usado em loja é recusado sem criar conta', async () => {
    const { call, accounts } = setup({ operatorExists: true });
    await expect(call(body())).rejects.toBeDefined();
    expect(accounts.createAccount).not.toHaveBeenCalled();
  });

  it('AC-4: falha ao gravar a loja apaga a conta criada', async () => {
    const { call, accounts } = setup({ createFails: true });
    await expect(call(body())).rejects.toThrow('falha ao gravar');
    expect(accounts.deleteAccount).toHaveBeenCalledWith('uid-novo');
  });

  it('senha curta é recusada pela validação, sem criar conta', async () => {
    const { call, accounts } = setup();
    await expect(call({ ...body(), password: '123' })).rejects.toBeDefined();
    expect(accounts.createAccount).not.toHaveBeenCalled();
  });

  it('REQ-9: a rota é pública (sem login) e passa pelo limite por minuto antes do handler', () => {
    const { handlers } = setup();
    expect(handlers).toHaveLength(2);
  });
});
