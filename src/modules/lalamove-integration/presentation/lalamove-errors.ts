import { UnprocessableEntityError } from 'restify-errors';

import { LalamoveAddressNotFoundError } from '../domain/services/lalamove-dispatch.service';
import { LalamoveApiError } from '../infra/lalamove-client';

/** specs/0307 REQ-11 — mensagens em português por erro da Lalamove (seção "Errors" da doc). */
const MESSAGES_BY_ERROR_ID: Record<string, string> = {
  ERR_OUT_OF_SERVICE_AREA: 'Endereço fora da área atendida pela Lalamove.',
  ERR_REVERSE_GEOCODE_FAILURE: 'A Lalamove não conseguiu localizar o endereço.',
  ERR_INVALID_PHONE_NUMBER: 'Telefone do cliente ou do restaurante inválido para a Lalamove.',
  ERR_INSUFFICIENT_CREDIT: 'Saldo insuficiente na carteira Lalamove. Recarregue no app ou no portal da Lalamove.',
  ERR_INVALID_SERVICE_TYPE: 'O veículo escolhido não está disponível nessa cidade. Troque o veículo em Integrações > Lalamove.',
  ERR_RATE_LIMIT_EXCEEDED: 'Muitas chamadas à Lalamove. Tente de novo em instantes.',
  ERR_CANCELLATION_FORBIDDEN: 'A Lalamove não permite cancelar: o motorista aceitou há mais de 5 minutos.',
};

/**
 * Recusa da Lalamove vira 422 com mensagem pronta (nunca 500); 5xx continua erro. O pedido continua
 * intacto (nada foi gravado antes do erro), disponível para motoboy próprio ou Uber.
 */
export function toLalamoveOperatorError(error: unknown, action = 'despachar'): unknown {
  if (error instanceof LalamoveAddressNotFoundError) {
    return new UnprocessableEntityError(`${error.message}. Confira o endereço ou use um motoboy próprio.`);
  }
  if (!(error instanceof LalamoveApiError)) return error;
  const known = error.errorId ? MESSAGES_BY_ERROR_ID[error.errorId] : undefined;
  if (known) return new UnprocessableEntityError(known);
  if (error.status === 401 || error.status === 403) return new UnprocessableEntityError('Credenciais da Lalamove recusadas. Confira a API key e o secret em Integrações > Lalamove.');
  if (error.status === 402) return new UnprocessableEntityError(MESSAGES_BY_ERROR_ID.ERR_INSUFFICIENT_CREDIT);
  if (error.status === 429) return new UnprocessableEntityError(MESSAGES_BY_ERROR_ID.ERR_RATE_LIMIT_EXCEEDED);
  if (error.status >= 400 && error.status < 500) {
    return new UnprocessableEntityError(`Não foi possível ${action} pela Lalamove: ${error.detail ?? error.errorId ?? `código ${error.status}`}`);
  }
  return error;
}
