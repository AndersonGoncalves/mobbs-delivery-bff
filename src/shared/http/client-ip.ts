import type { Request } from 'restify';

/**
 * specs/0361 REQ-10 — IP de quem chama, para rate limit e registros. Ordem:
 * 1. `CF-Connecting-IP` — posto pela Cloudflare; o nginx de produção o sobrescreve com o IP real
 *    (`real_ip_header CF-Connecting-IP` + `set_real_ip_from` só com as faixas da Cloudflare);
 * 2. `X-Real-IP` — posto pelo nginx (`proxy_set_header X-Real-IP $remote_addr`);
 * 3. IP do socket (sem proxy na frente, ex. desenvolvimento local).
 *
 * Nunca o 1º item do `X-Forwarded-For`: quem chama escreve o que quiser ali (o nginx só acrescenta
 * no fim), e um valor diferente a cada requisição zerava o contador do rate limit.
 */
export function getClientIp(req: Request): string {
  return (
    firstHeaderValue(req, 'cf-connecting-ip')
    || firstHeaderValue(req, 'x-real-ip')
    || req.socket?.remoteAddress
    || 'desconhecido'
  );
}

function firstHeaderValue(req: Request, name: string): string | undefined {
  const raw = req.headers?.[name];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value || undefined;
}
