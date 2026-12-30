import type { Request, Response } from 'restify';
import * as Sentry from '@sentry/node';
import { formatServerErrorLogLine } from './request-log';

interface RestifyHandledError extends Error {
  name: string;
  code?: number;
  statusCode?: number;
  errors?: Record<string, { message: string }>;
  toJSON?: () => Record<string, unknown>;
}

/**
 * `configurable`/`writable` (specs/0307 T022, 30/12/2026): o restify reaproveita o MESMO objeto de erro entre
 * requisições (o `acceptParser` cria um `NotAcceptableError` só, na inicialização). Sem isso, o 2º erro igual
 * lançava "Cannot redefine property: toJSON" aqui dentro — exceção não tratada, a API caía e reiniciava.
 */
function defineToJSON(err: RestifyHandledError, body: Record<string, unknown>): void {
  Object.defineProperty(err, 'toJSON', {
    value: () => ({ message: err.message, ...body }),
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

export const handleError = (
  req: Request,
  _res: Response,
  err: RestifyHandledError,
  done: () => void,
) => {
  switch (err.name) {
    case 'MongoError':
    case 'MongoServerError':
      if (err.code === 11000) {
        err.statusCode = 409;
        defineToJSON(err, { message: 'Registro duplicado' });
      }
      break;
    case 'ValidationError':
      err.statusCode = 400;
      defineToJSON(err, {
        errors: Object.values(err.errors ?? {}).map((e) => e.message),
      });
      break;
    case 'CastError':
      err.statusCode = 400;
      defineToJSON(err, { message: 'ID inválido' });
      break;
    case 'BillingBlockedError':
      defineToJSON(err, { message: err.message, code: 'billing_blocked' });
      break;
    // specs/0362 REQ-6 — bloqueio manual da plataforma: a retaguarda mostra "Acesso suspenso pela plataforma".
    case 'ManualBlockedError':
      defineToJSON(err, { message: err.message, code: 'manual_blocked' });
      break;
    // specs/0249 S52 — operador removido/desativado: só acrescenta o `code` (mesmo 403 e `message`).
    case 'OperatorRemovedError':
      defineToJSON(err, { message: err.message, code: 'operator_removed' });
      break;
    // specs/0361 REQ-1 — senha com e-mail não confirmado num acesso que a conta não criou: tela "Confirme seu e-mail".
    case 'EmailNotVerifiedError':
      defineToJSON(err, { message: err.message, code: 'EMAIL_NOT_VERIFIED' });
      break;
    // specs/0361 REQ-2 — admin e suporte só com login Google.
    case 'GoogleLoginRequiredError':
      defineToJSON(err, { message: err.message, code: 'GOOGLE_LOGIN_REQUIRED' });
      break;
    // specs/0361 REQ-19 — revendedor ainda não aprovado (ou recusado) pelo admin.
    case 'ResellerPendingError':
      defineToJSON(err, { message: err.message, code: 'reseller_pending' });
      break;
    case 'ResellerRejectedError':
      defineToJSON(err, { message: err.message, code: 'reseller_rejected' });
      break;
    // specs/0361 REQ-6/REQ-7/REQ-8 — recusa do cadastro: o `code` diz à web em que campo mostrar a mensagem.
    case 'SignupRejectedError':
      defineToJSON(err, { message: err.message, code: (err as RestifyHandledError & { signupCode?: string }).signupCode });
      break;
    // specs/0380 REQ-4 — caixa com mesa, balcão ou comanda aberta: a web mostra a lista dentro do diálogo.
    case 'CashRegisterHasOpenTablesError':
      defineToJSON(err, {
        message: err.message,
        code: 'CASH_REGISTER_HAS_OPEN_TABLES',
        blockers: (err as RestifyHandledError & { blockers?: unknown }).blockers,
      });
      break;
    // specs/0254 REQ-7 — suporte sem restaurante escolhido: a retaguarda abre a escolha.
    case 'SupportRestaurantRequiredError':
      defineToJSON(err, { message: err.message, code: 'support_restaurant_required' });
      break;
    default:
      defineToJSON(err, { message: err.message });
  }
  // Só reporta erro inesperado (500 ou sem status definido) — erro de negócio/validação (4xx,
  // já tratado acima ou vindo pronto do restify-errors) é esperado, não é bug, viraria ruído.
  if (!err.statusCode || err.statusCode >= 500) {
    Sentry.captureException(err);
    // specs/0215 T019 — também no console (antes ia só pro Sentry): é o que o QA (e você, via
    // `docker compose logs`) vê ao investigar uma falha. Caminho sem query string; stack só do
    // servidor, nunca dados da requisição.
    // eslint-disable-next-line no-console
    console.error(
      formatServerErrorLogLine({ method: req.method ?? '?', path: req.getPath?.() ?? req.url ?? '?', errorName: err.name, errorMessage: err.message }),
      // Só as linhas de localização da pilha (a 1ª repete a mensagem inteira, sem o corte de tamanho).
      err.stack ? `\n${err.stack.split('\n').slice(1).join('\n')}` : '',
    );
  }
  return done();
};
