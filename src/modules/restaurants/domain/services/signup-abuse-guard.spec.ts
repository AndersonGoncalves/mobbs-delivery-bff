import { SignupAbuseGuard } from './signup-abuse-guard';

const NOW = new Date('2026-12-22T15:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function build(options: { ipCount?: number; samePhone?: unknown[]; whatsApp?: 'sim' | 'nao' | 'indisponivel' } = {}) {
  const repository = {
    countSignupsByIpSince: jest.fn().mockResolvedValue(options.ipCount ?? 0),
    findByPhones: jest.fn().mockResolvedValue(options.samePhone ?? []),
  };
  const whatsApp = { checkNumberOnWhatsApp: jest.fn().mockResolvedValue(options.whatsApp ?? 'sim') };
  return { guard: new SignupAbuseGuard(repository, whatsApp, () => NOW), repository, whatsApp };
}

const INPUT = { ip: '200.1.2.3', phone: '5511999999999', viaApprovedReseller: false };

describe('SignupAbuseGuard (specs/0361 REQ-6/REQ-7)', () => {
  beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('AC-6: conta as lojas do IP nas últimas 24 h; 2 → segue, 3 → 429', async () => {
    const ok = build({ ipCount: 2 });
    await expect(ok.guard.assertCanSignup(INPUT)).resolves.toBeUndefined();
    expect(ok.repository.countSignupsByIpSince).toHaveBeenCalledWith('200.1.2.3', new Date(NOW.getTime() - DAY));

    await expect(build({ ipCount: 3 }).guard.assertCanSignup(INPUT)).rejects.toMatchObject({ statusCode: 429, signupCode: 'SIGNUP_IP_LIMIT' });
  });

  it('AC-6: link de revendedor aprovado não é barrado nem consulta o limite', async () => {
    const { guard, repository } = build({ ipCount: 10 });
    await expect(guard.assertCanSignup({ ...INPUT, viaApprovedReseller: true })).resolves.toBeUndefined();
    expect(repository.countSignupsByIpSince).not.toHaveBeenCalled();
  });

  it('IP desconhecido não entra no limite (barraria todos juntos)', async () => {
    const { guard, repository } = build({ ipCount: 10 });
    await expect(guard.assertCanSignup({ ...INPUT, ip: 'desconhecido' })).resolves.toBeUndefined();
    expect(repository.countSignupsByIpSince).not.toHaveBeenCalled();
  });

  it('AC-6: mesmo WhatsApp de loja ativa, fechada ou bloqueada há 90 dias ou menos → 409', async () => {
    for (const manualBlock of [undefined, null, { blockedAt: new Date(NOW.getTime() - 90 * DAY), blockedBy: 'a' }]) {
      const { guard } = build({ samePhone: [{ id: 'r-1', isActive: false, manualBlock }] });
      await expect(guard.assertCanSignup(INPUT)).rejects.toMatchObject({ statusCode: 409, signupCode: 'WHATSAPP_IN_USE' });
    }
  });

  it('AC-6: todas as lojas com o número bloqueadas pela plataforma há mais de 90 dias → segue', async () => {
    const old = { blockedAt: new Date(NOW.getTime() - 91 * DAY), blockedBy: 'a' };
    await expect(build({ samePhone: [{ id: 'r-1', manualBlock: old }] }).guard.assertCanSignup(INPUT)).resolves.toBeUndefined();
    // Uma antiga liberada e outra ainda em uso → 409.
    await expect(build({ samePhone: [{ id: 'r-1', manualBlock: old }, { id: 'r-2' }] }).guard.assertCanSignup(INPUT)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('AC-5: número sem WhatsApp → 400; indisponível → segue', async () => {
    await expect(build({ whatsApp: 'nao' }).guard.assertCanSignup(INPUT)).rejects.toMatchObject({
      statusCode: 400, message: 'Este número não tem WhatsApp. Confira o número.', signupCode: 'WHATSAPP_NOT_FOUND',
    });
    await expect(build({ whatsApp: 'indisponivel' }).guard.assertCanSignup(INPUT)).resolves.toBeUndefined();
  });

  it('AC-5: consulta que lança (fora do contrato) também deixa seguir', async () => {
    const repository = { countSignupsByIpSince: jest.fn().mockResolvedValue(0), findByPhones: jest.fn().mockResolvedValue([]) };
    const guard = new SignupAbuseGuard(repository, { checkNumberOnWhatsApp: jest.fn().mockRejectedValue(new Error('x')) }, () => NOW);
    await expect(guard.assertCanSignup(INPUT)).resolves.toBeUndefined();
  });

  it('consulta ao WhatsApp só depois das travas locais (não gasta consulta com cadastro já barrado)', async () => {
    const { guard, whatsApp } = build({ ipCount: 3 });
    await expect(guard.assertCanSignup(INPUT)).rejects.toMatchObject({ statusCode: 429 });
    expect(whatsApp.checkNumberOnWhatsApp).not.toHaveBeenCalled();
  });
});
