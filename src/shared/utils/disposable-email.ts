/**
 * specs/0361 REQ-8 — domínios de e-mail descartável (caixa temporária, criada em segundos e jogada fora). Recusados no
 * cadastro de loja e de revendedor. Subdomínios também contam (`x.mailinator.com`). Domínios a mais sem novo deploy de
 * código: `DISPOSABLE_EMAIL_DOMAINS_EXTRA` (separados por vírgula), lida a cada chamada.
 */
export const DISPOSABLE_EMAIL_DOMAINS: readonly string[] = [
  // Guerrilla Mail e espelhos (o caso de 21/12/2026 usou @guerrillamailblock.com).
  'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz', 'guerrillamail.de', 'guerrillamail.info',
  'guerrillamailblock.com', 'sharklasers.com', 'grr.la', 'pokemail.net', 'spam4.me',
  // Mailinator e espelhos.
  'mailinator.com', 'mailinator.net', 'mailinator2.com', 'notmailinator.com', 'reallymymail.com', 'sogetthis.com',
  'mailinater.com', 'suremail.info', 'spamherelots.com', 'thisisnotmyrealemail.com', 'veryrealemail.com',
  // 10 Minute Mail, Temp Mail e parecidos.
  '10minutemail.com', '10minutemail.net', '10minutemail.co.uk', '10minemail.com', '20minutemail.com', 'temp-mail.org',
  'temp-mail.io', 'tempmail.com', 'tempmail.net', 'tempmail.dev', 'tempmailo.com', 'tempmail.plus', 'tempr.email',
  'tempail.com', 'tempinbox.com', 'temporary-mail.net', 'temp-mail.ru', 'emailtemporario.com.br', 'tmail.ws', 'tmail.io',
  'tmails.net', 'tmpmail.org', 'tmpmail.net', 'minuteinbox.com',
  // YOPmail e espelhos.
  'yopmail.com', 'yopmail.net', 'yopmail.fr', 'cool.fr.nf', 'jetable.fr.nf', 'courriel.fr.nf', 'moncourrier.fr.nf',
  // Outros comuns.
  'trashmail.com', 'trashmail.net', 'trashmail.de', 'trashmail.me', 'trash-mail.com', 'getnada.com', 'nada.email',
  'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'throwawaymail.com', 'mohmal.com', 'emailondeck.com',
  'mintemail.com', 'spamgourmet.com', 'moakt.com', 'moakt.cc', 'mailnesia.com', 'mailcatch.com', 'mailpoof.com',
  'getairmail.com', 'airmail.cc', 'dropmail.me', 'emailfake.com', 'fakemail.net', 'fake-mail.net', 'burnermail.io',
  'mytemp.email', 'inboxkitten.com', 'mailsac.com', 'harakirimail.com', 'discard.email', 'discardmail.com',
  'spambox.us', 'spamdecoy.net', 'spamfree24.org', 'mt2015.com', 'mailtemp.net', 'emltmp.com', 'linshiyouxiang.net',
  'byom.de', 'mvrht.com', 'mailforspam.com', 'wegwerfmail.de', 'wegwerfmail.net', 'einrot.com', 'mail-temp.com',
  'crazymailing.com', 'mailmetrash.com', 'trbvm.com', 'incognitomail.org', 'anonbox.net', 'mail.tm',
  'luxusmail.org', 'smailpro.com', 'tempm.com', 'zetmail.com', 'vomoto.com', 'teleworm.us',
  'armyspy.com', 'cuvox.de', 'dayrep.com', 'einrot.de', 'fleckens.hu', 'gustr.com', 'jourrapide.com', 'rhyta.com',
  'superrito.com',
  // Cadastro de teste de invasão de 27/12/2026 (loja qa-redteam-pizzaria, e-mail aleatório de 12 caracteres).
  'bwmyga.com',
];

function extraDomains(): string[] {
  return (process.env.DISPOSABLE_EMAIL_DOMAINS_EXTRA ?? '')
    .split(',')
    .map((domain) => domain.trim().toLowerCase().replace(/^@/, ''))
    .filter((domain) => domain !== '');
}

/** Domínio do e-mail, minúsculo (`''` se não houver `@`). */
export function emailDomain(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? '' : email.slice(at + 1).trim().toLowerCase();
}

export function isDisposableEmail(email: string): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;
  const blocked = new Set([...DISPOSABLE_EMAIL_DOMAINS, ...extraDomains()]);
  // O próprio domínio ou qualquer domínio "pai" (`a.b.mailinator.com` → `b.mailinator.com` → `mailinator.com`).
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (blocked.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}
