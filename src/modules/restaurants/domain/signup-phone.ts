import { toWhatsAppJidCandidates } from '../../whatsapp-connection/domain/whatsapp-jid';

/**
 * specs/0361 REQ-7 — as grafias com que o mesmo WhatsApp pode estar gravado em `Restaurant.phone`: com e sem o "55" e,
 * em celular, com e sem o nono dígito (mesma regra de `toWhatsAppJidCandidates`, specs/0068). O cadastro grava
 * normalizado (`normalizePhoneNumber`, "55" + DDD + número); as outras grafias cobrem lojas antigas.
 */
export function signupPhoneVariants(phone: string): string[] {
  const withCountry = toWhatsAppJidCandidates(phone).map((jid) => jid.replace('@s.whatsapp.net', ''));
  const variants = new Set<string>();
  for (const number of withCountry) {
    variants.add(number);
    variants.add(number.slice(2));
  }
  return [...variants];
}

/** specs/0361 REQ-9 — forma única de um WhatsApp para comparar cadastros: "55" + DDD + 8 últimos dígitos (ignora o
 * nono dígito, que nem toda loja grava). `''` quando não parece telefone. */
export function canonicalSignupPhone(phone: string | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return '';
  const local = digits.startsWith('55') && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
  return `55${local.slice(0, 2)}${local.slice(-8)}`;
}
