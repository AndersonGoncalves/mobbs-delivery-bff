import { emailDomain, isDisposableEmail } from './disposable-email';

describe('isDisposableEmail (specs/0361 REQ-8)', () => {
  const original = process.env.DISPOSABLE_EMAIL_DOMAINS_EXTRA;
  afterEach(() => {
    if (original === undefined) delete process.env.DISPOSABLE_EMAIL_DOMAINS_EXTRA;
    else process.env.DISPOSABLE_EMAIL_DOMAINS_EXTRA = original;
  });

  it.each(['a@guerrillamailblock.com', 'a@SharkLasers.com', 'a@grr.la', 'a@mailinator.com', 'a@yopmail.com', 'a@10minutemail.com', 'a@sub.mailinator.com'])(
    'AC-7: %s é descartável',
    (email) => expect(isDisposableEmail(email)).toBe(true),
  );

  it.each(['a@gmail.com', 'a@empresa.com.br', 'a@notmailinator.com.br', 'sem-arroba'])('%s não é descartável', (email) => {
    expect(isDisposableEmail(email)).toBe(false);
  });

  it('DISPOSABLE_EMAIL_DOMAINS_EXTRA soma domínios (vírgula, com ou sem @, maiúsculas)', () => {
    process.env.DISPOSABLE_EMAIL_DOMAINS_EXTRA = ' novo-lixo.com , @Outro.net ';
    expect(isDisposableEmail('x@novo-lixo.com')).toBe(true);
    expect(isDisposableEmail('x@outro.net')).toBe(true);
    expect(isDisposableEmail('x@gmail.com')).toBe(false);
  });

  it('emailDomain devolve o domínio minúsculo', () => {
    expect(emailDomain('Joao@Empresa.COM')).toBe('empresa.com');
    expect(emailDomain('sem-arroba')).toBe('');
  });
});

test('domínio do cadastro de teste de invasão de 27/12/2026 é recusado', () => {
  expect(isDisposableEmail('qualquer@bwmyga.com')).toBe(true);
});
