import { emailDomain } from '../../../shared/utils/disposable-email';
import { canonicalSignupPhone } from './signup-phone';

/** specs/0361 REQ-9 — janela do aviso "Cadastros parecidos". */
export const SIMILAR_SIGNUPS_WINDOW_MS = 24 * 60 * 60 * 1000;

/** specs/0361 REQ-9 — provedores comuns: muita gente diferente usa, então domínio igual não indica nada. */
export const COMMON_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.br', 'outlook.com', 'outlook.com.br', 'live.com',
  'msn.com', 'yahoo.com', 'yahoo.com.br', 'icloud.com', 'me.com', 'bol.com.br', 'uol.com.br', 'terra.com.br',
];

export type SimilarSignupReason = 'ip' | 'whatsapp' | 'emailDomain' | 'userAgent';

export interface SimilarSignupEntry {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  phone?: string;
  signupIp?: string;
  signupUserAgent?: string;
  ownerEmail?: string;
}

export interface SimilarSignupGroup {
  reason: SimilarSignupReason;
  /** O que as lojas têm em comum (o IP, o WhatsApp, o domínio ou o navegador). */
  value: string;
  restaurants: Array<{ id: string; name: string; slug: string; createdAt: string }>;
}

const REASONS: Array<{ reason: SimilarSignupReason; keyOf: (entry: SimilarSignupEntry) => string }> = [
  { reason: 'ip', keyOf: (entry) => (entry.signupIp && entry.signupIp !== 'desconhecido' ? entry.signupIp : '') },
  { reason: 'whatsapp', keyOf: (entry) => canonicalSignupPhone(entry.phone) },
  {
    reason: 'emailDomain',
    keyOf: (entry) => {
      const domain = entry.ownerEmail ? emailDomain(entry.ownerEmail) : '';
      return domain && !COMMON_EMAIL_DOMAINS.includes(domain) ? domain : '';
    },
  },
  { reason: 'userAgent', keyOf: (entry) => entry.signupUserAgent?.trim() ?? '' },
];

/**
 * specs/0361 REQ-9 — grupos de 2+ lojas (criadas na janela) com o mesmo IP, WhatsApp, domínio de e-mail do dono (fora
 * os provedores comuns) ou navegador idêntico. Uma loja pode aparecer em mais de um grupo. Domain puro (sem I/O).
 */
export function findSimilarSignups(entries: SimilarSignupEntry[]): SimilarSignupGroup[] {
  const groups: SimilarSignupGroup[] = [];
  for (const { reason, keyOf } of REASONS) {
    const byKey = new Map<string, SimilarSignupEntry[]>();
    for (const entry of entries) {
      const key = keyOf(entry);
      if (!key) continue;
      byKey.set(key, [...(byKey.get(key) ?? []), entry]);
    }
    for (const [value, members] of byKey) {
      if (members.length < 2) continue;
      groups.push({
        reason,
        value,
        restaurants: [...members]
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((member) => ({ id: member.id, name: member.name, slug: member.slug, createdAt: member.createdAt.toISOString() })),
      });
    }
  }
  return groups;
}
