import { createHmac, randomUUID } from 'crypto';

/**
 * specs/0307-integracao-lalamove — assinatura de cada chamada à API v3 da Lalamove
 * (https://developers.lalamove.com/#authentication):
 * `SIGNATURE = HmacSHA256ToHex("<TIMESTAMP>\r\n<METODO>\r\n<PATH>\r\n\r\n<BODY>", <SECRET>)`,
 * timestamp em milissegundos, `PATH` com a versão (`/v3/quotations`), corpo vazio no GET.
 * Função pura (o relógio e o Request-ID entram por parâmetro) para o teste fixar os valores.
 */
export function signLalamoveRequest(params: { secret: string; timestamp: string; method: string; path: string; body: string }): string {
  const raw = `${params.timestamp}\r\n${params.method.toUpperCase()}\r\n${params.path}\r\n\r\n${params.body}`;
  return createHmac('sha256', params.secret).update(raw).digest('hex');
}

export interface LalamoveHeadersInput {
  key: string;
  secret: string;
  method: string;
  path: string;
  /** Exatamente a string enviada no corpo (vazia no GET/DELETE). */
  body: string;
  now?: () => number;
  requestId?: () => string;
}

export function buildLalamoveHeaders(input: LalamoveHeadersInput): Record<string, string> {
  const timestamp = String((input.now ?? Date.now)());
  const signature = signLalamoveRequest({ secret: input.secret, timestamp, method: input.method, path: input.path, body: input.body });
  return {
    Authorization: `hmac ${input.key}:${timestamp}:${signature}`,
    Market: 'BR',
    'Request-ID': (input.requestId ?? randomUUID)(),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}
