import { timingSafeEqual } from 'crypto';

import { signLalamoveRequest } from '../infra/lalamove-signer';

/**
 * specs/0307 REQ-13 / Q-2 — validação do aviso do webhook da Lalamove. O tutorial oficial
 * (v3_Webhook_v1.5.pdf, "Validating the webhooks") manda conferir o `apiKey` do aviso e recalcular
 * a assinatura com o API secret e o CAMINHO da nossa URL (sem domínio), sobre o `data` do aviso.
 * Suposição registrada no plano: a fórmula é a mesma das chamadas à API
 * (`timestamp\r\nPOST\r\npath\r\n\r\nbody`). Para não depender de como o `data` foi serializado,
 * aceita o trecho `data` exatamente como veio no corpo bruto e também o `JSON.stringify` dele.
 * Confirmar no sandbox antes de ligar em produção (tasks T019).
 */
export interface LalamoveWebhookEnvelope {
  apiKey?: string;
  timestamp?: number | string;
  signature?: string;
  eventId?: string;
  eventType?: string;
  eventVersion?: string;
  data?: unknown;
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Trecho bruto do valor de `"data"` no corpo (sem reserializar), ou `null` se não achar. */
export function extractRawDataSegment(rawBody: string): string | null {
  const keyIndex = rawBody.search(/"data"\s*:/);
  if (keyIndex < 0) return null;
  let index = rawBody.indexOf(':', keyIndex) + 1;
  while (index < rawBody.length && /\s/.test(rawBody[index])) index += 1;
  const opener = rawBody[index];
  if (opener !== '{' && opener !== '[') return null;
  const closer = opener === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let cursor = index; cursor < rawBody.length; cursor += 1) {
    const char = rawBody[cursor];
    if (inString) {
      if (char === '\\') cursor += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === opener) depth += 1;
    else if (char === closer) {
      depth -= 1;
      if (depth === 0) return rawBody.slice(index, cursor + 1);
    }
  }
  return null;
}

export function verifyLalamoveWebhookSignature(params: {
  envelope: LalamoveWebhookEnvelope;
  rawBody: string;
  secret: string;
  path: string;
}): boolean {
  const { envelope, rawBody, secret, path } = params;
  if (!envelope.signature || envelope.timestamp === undefined) return false;
  const timestamp = String(envelope.timestamp);
  const candidates = new Set<string>();
  const rawData = extractRawDataSegment(rawBody);
  if (rawData) candidates.add(rawData);
  if (envelope.data !== undefined) candidates.add(JSON.stringify(envelope.data));
  const received = envelope.signature.toLowerCase();
  for (const body of candidates) {
    if (safeEqualHex(signLalamoveRequest({ secret, timestamp, method: 'POST', path, body }), received)) return true;
  }
  return false;
}
