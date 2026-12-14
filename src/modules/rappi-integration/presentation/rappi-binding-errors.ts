import { BadRequestError, ConflictError, ServiceUnavailableError } from 'restify-errors';

import { RappiBindingError } from '../domain/rappi-store-binding.service';

/** specs/0308 REQ-3 — erro de vínculo → resposta HTTP com a mensagem em português. */
export function toRappiBindingHttpError(error: unknown): unknown {
  if (!(error instanceof RappiBindingError)) return error;
  if (error.kind === 'store-taken') return new ConflictError(error.message);
  if (error.kind === 'rappi-unavailable') return new ServiceUnavailableError(error.message);
  return new BadRequestError(error.message);
}
