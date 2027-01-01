import { type IFirebaseAccountService, withNewFirebaseAccount } from './firebase-account.service';

function buildAccounts(overrides: Partial<IFirebaseAccountService> = {}): jest.Mocked<IFirebaseAccountService> {
  return {
    emailHasAccount: jest.fn().mockResolvedValue(false),
    createAccount: jest.fn().mockResolvedValue('uid-novo'),
    deleteAccount: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as jest.Mocked<IFirebaseAccountService>;
}

describe('withNewFirebaseAccount (specs/0378)', () => {
  it('AC-1: cria a conta e cadastra com o uid novo', async () => {
    const accounts = buildAccounts();
    const register = jest.fn().mockResolvedValue('ok');
    await expect(withNewFirebaseAccount(accounts, 'joao@exemplo.com', 'segredo1', register)).resolves.toBe('ok');
    expect(accounts.createAccount).toHaveBeenCalledWith('joao@exemplo.com', 'segredo1');
    expect(register).toHaveBeenCalledWith('uid-novo');
    expect(accounts.deleteAccount).not.toHaveBeenCalled();
  });

  it('AC-5: e-mail que já tem conta → EMAIL_HAS_ACCOUNT, sem criar nem cadastrar', async () => {
    const accounts = buildAccounts({ emailHasAccount: jest.fn().mockResolvedValue(true) });
    const register = jest.fn();
    await expect(withNewFirebaseAccount(accounts, 'joao@exemplo.com', 'segredo1', register)).rejects.toMatchObject({ signupCode: 'EMAIL_HAS_ACCOUNT' });
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it('AC-4: o cadastro falhou depois de criar a conta → a conta é apagada e o erro original sobe', async () => {
    const accounts = buildAccounts();
    const falha = new Error('banco fora do ar');
    await expect(withNewFirebaseAccount(accounts, 'joao@exemplo.com', 'segredo1', jest.fn().mockRejectedValue(falha))).rejects.toBe(falha);
    expect(accounts.deleteAccount).toHaveBeenCalledWith('uid-novo');
  });
});
