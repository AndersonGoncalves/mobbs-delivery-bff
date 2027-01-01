import restify, { type Next, type Request, type RequestHandler, type Response } from 'restify';

/** Prefixo das rotas chamadas por empresas parceiras (Lalamove, Uber, Asaas, Mercado Pago, iFood...). */
export const WEBHOOK_PATH_PREFIX = '/webhooks/';

/**
 * specs/0307 T022 (30/12/2026) — `acceptParser` do restify em todas as rotas, menos nos webhooks: quem chama o
 * webhook é a empresa parceira, que pode mandar um `Accept` que o servidor não conhece (a Lalamove manda), e
 * recusar com 406 faz o aviso se perder. A resposta do webhook sai sempre em JSON.
 */
export function acceptParserExceptWebhooks(acceptable: string[]): RequestHandler {
  const parseAccept = restify.plugins.acceptParser(acceptable) as RequestHandler;
  return (req: Request, res: Response, next: Next) => {
    if ((req.getPath?.() ?? req.url ?? '').startsWith(WEBHOOK_PATH_PREFIX)) return next();
    return parseAccept(req, res, next);
  };
}
