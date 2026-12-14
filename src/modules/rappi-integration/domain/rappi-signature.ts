import { createHmac, timingSafeEqual } from 'crypto';

/**
 * specs/0308-integracao-rappi REQ-4 — header `Rappi-Signature: t=<timestamp>,sign=<hex>`, com
 * `sign = HMAC-SHA256(secret, "<t>.<corpo bruto>")` (https://dev-portal.rappi.com/pt/webhook-events/).
 * Precisa do corpo BRUTO (`req.rawBody`): o JSON re-serializado pode mudar espaços/ordem e não bate.
 * A doc não fala de tolerância do timestamp (Q-10), então ele só entra no cálculo.
 */
export function parseRappiSignatureHeader(header: string | undefined): { timestamp: string; sign: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(
    header.split(',').map((part) => {
      const index = part.indexOf('=');
      return index < 0 ? [part.trim(), ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
    }),
  );
  if (!parts.t || !parts.sign) return null;
  return { timestamp: parts.t, sign: parts.sign };
}

export function computeRappiSignature(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyRappiSignature(header: string | undefined, rawBody: string, secret: string): boolean {
  if (!secret) return false;
  const parsed = parseRappiSignatureHeader(header);
  if (!parsed) return false;
  const expected = Buffer.from(computeRappiSignature(secret, parsed.timestamp, rawBody), 'utf8');
  const received = Buffer.from(parsed.sign.toLowerCase(), 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
