import type { Request, Response, Server } from 'restify';

/**
 * specs/0215-ambiente-homologacao T019 — o QA acompanha os logs da API (SSH só-leitura) pra saber
 * se os webhooks dos parceiros (Asaas, Mercado Pago, Uber, 99Food, Keeta, Rappi, Lalamove, FocusNFe...) chegaram e
 * qual erro aconteceu. Antes, Mercado Pago/Uber não logavam nada, webhook recusado (4xx) não
 * ficava registrado em lugar nenhum e erro 500 ia só pro Sentry.
 *
 * O que NUNCA vai pro log: corpo, cabeçalhos e query string da requisição. A query sai de
 * propósito — o webhook da Uber leva o token de autenticação em `?token=`.
 */

const WEBHOOK_PREFIX = '/webhooks/';
const MAX_MESSAGE_LENGTH = 200;

/** Caminho sem query string (defensivo: o `getPath()` do Restify já vem sem, mas o token da Uber
 * não pode vazar nem se isso mudar numa versão futura). */
export function pathWithoutQuery(rawPath: string): string {
  const index = rawPath.indexOf('?');
  return index === -1 ? rawPath : rawPath.slice(0, index);
}

export function isWebhookPath(path: string): boolean {
  return pathWithoutQuery(path).startsWith(WEBHOOK_PREFIX);
}

/** Mensagem de erro numa linha só e curta — evita quebrar o log e despejar texto enorme. */
export function sanitizeLogMessage(message: string): string {
  const singleLine = message.replace(/\s+/g, ' ').trim();
  return singleLine.length > MAX_MESSAGE_LENGTH ? `${singleLine.slice(0, MAX_MESSAGE_LENGTH)}…` : singleLine;
}

export function formatWebhookLogLine(input: {
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
  errorMessage?: string;
}): string {
  const base = `[webhook] ${input.method} ${pathWithoutQuery(input.path)} → ${input.statusCode} (${Math.max(0, Math.round(input.durationMs))}ms)`;
  return input.errorMessage ? `${base} ${sanitizeLogMessage(input.errorMessage)}` : base;
}

export function formatServerErrorLogLine(input: { method: string; path: string; errorName: string; errorMessage: string }): string {
  return `[erro 500] ${input.method} ${pathWithoutQuery(input.path)} — ${input.errorName}: ${sanitizeLogMessage(input.errorMessage)}`;
}

/** Uma linha por chamada a `/webhooks/*`, no fim do ciclo da requisição (inclui 4xx/5xx e
 * rejeições de middleware, como rate limit e token inválido). */
export function registerWebhookRequestLog(application: Server): void {
  application.on('after', (req: Request, res: Response, _route: unknown, err?: Error) => {
    const path = req.getPath();
    if (!isWebhookPath(path)) return;
    const line = formatWebhookLogLine({
      method: req.method ?? 'POST',
      path,
      statusCode: res.statusCode,
      durationMs: Date.now() - req.time(),
      errorMessage: err?.message,
    });
    if (res.statusCode >= 400) {
      // eslint-disable-next-line no-console
      console.warn(line);
    } else {
      // eslint-disable-next-line no-console
      console.log(line);
    }
  });
}

/**
 * specs/0245 REQ-1/REQ-2 — erros de regra das ações (fora de `/webhooks/`, que já têm a linha própria acima):
 * 400 (validação/regra), 403 (permissão), 409 (conflito de estado) e 422. 401/404/429 ficam de fora (sessão expirada,
 * rota inexistente e robôs são ruído). Mesmas regras de privacidade: sem query string, corpo nem cabeçalhos.
 */
const LOGGED_ACTION_ERROR_STATUSES: ReadonlySet<number> = new Set([400, 403, 409, 422]);

export function shouldLogActionError(path: string, statusCode: number): boolean {
  return !isWebhookPath(path) && LOGGED_ACTION_ERROR_STATUSES.has(statusCode);
}

export function formatActionErrorLogLine(input: { method: string; path: string; statusCode: number; errorMessage?: string }): string {
  const base = `[erro ${input.statusCode}] ${input.method} ${pathWithoutQuery(input.path)}`;
  return input.errorMessage ? `${base} — ${sanitizeLogMessage(input.errorMessage)}` : base;
}

export function registerActionErrorLog(application: Server): void {
  application.on('after', (req: Request, res: Response, _route: unknown, err?: Error) => {
    const path = req.getPath();
    if (!shouldLogActionError(path, res.statusCode)) return;
    // eslint-disable-next-line no-console
    console.warn(formatActionErrorLogLine({ method: req.method ?? 'GET', path, statusCode: res.statusCode, errorMessage: err?.message }));
  });
}

/**
 * specs/0249 S09 — uma linha por CRIAÇÃO DE PEDIDO e por PAGAMENTO APROVADO (as demais requisições com sucesso seguem
 * sem log). A rota marca a requisição com `markSuccessLog` depois de concluir a ação; o `after` grava a linha só se a
 * resposta saiu com 2xx. Só entram ids, número e forma de pagamento — nunca nome, telefone, e-mail, endereço, CPF,
 * token ou cartão (a marca copia só os campos abaixo, mesmo que a rota passe o pedido inteiro).
 */
export type SuccessLogEvent = 'pedido criado' | 'pagamento aprovado';

export interface SuccessLogMark {
  event: SuccessLogEvent;
  restaurantId: string;
  orderId: string;
  orderNumber?: number;
  paymentMethod?: string;
}

const successLogMarks = new WeakMap<object, SuccessLogMark>();

export function markSuccessLog(
  req: object,
  event: SuccessLogEvent,
  order: { id: string; restaurantId: string; orderNumber?: number; paymentMethod?: string },
): void {
  // O log nunca pode derrubar a resposta de uma venda já feita.
  if (!order?.id) return;
  successLogMarks.set(req, {
    event,
    restaurantId: order.restaurantId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
  });
}

export function getSuccessLogMark(req: object): SuccessLogMark | undefined {
  return successLogMarks.get(req);
}

export function formatSuccessLogLine(input: { method: string; path: string; statusCode: number; durationMs: number; mark: SuccessLogMark }): string {
  const { mark } = input;
  const number = mark.orderNumber !== undefined ? ` #${mark.orderNumber}` : '';
  const method = mark.paymentMethod ? ` forma=${mark.paymentMethod}` : '';
  return `[sucesso] ${mark.event} ${input.method} ${pathWithoutQuery(input.path)} → ${input.statusCode} (${Math.max(0, Math.round(input.durationMs))}ms)`
    + ` restaurante=${mark.restaurantId} pedido=${mark.orderId}${number}${method}`;
}

export function registerSuccessLog(application: Server): void {
  application.on('after', (req: Request, res: Response) => {
    const mark = getSuccessLogMark(req);
    if (!mark || res.statusCode < 200 || res.statusCode >= 300) return;
    // eslint-disable-next-line no-console
    console.log(formatSuccessLogLine({ method: req.method ?? 'POST', path: req.getPath(), statusCode: res.statusCode, durationMs: Date.now() - req.time(), mark }));
  });
}
