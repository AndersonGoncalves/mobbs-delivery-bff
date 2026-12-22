import type { Request } from 'restify';
import { ForbiddenError } from 'restify-errors';

import { ResellerPendingError, ResellerRejectedError } from '../../../shared/http/reseller-pending.error';
import { resellerApprovalStatus } from '../domain/entities/reseller.entity';
import { IResellerRepository } from '../domain/repositories/reseller.repository.interface';

/**
 * specs/0361 REQ-19 — encadeado depois de `firebaseAuthMiddleware` + `resellerMiddleware` em toda rota
 * `/reseller/me/*`, exceto `GET /reseller/me` (que o painel usa para mostrar "Cadastro em análise"). Revendedor
 * pendente → 403 `reseller_pending`; recusado → 403 `reseller_rejected`.
 */
export function buildResellerApprovalGuard(repository: Pick<IResellerRepository, 'findById'>) {
  return async function resellerApprovalGuard(req: Request): Promise<void> {
    const reseller = req.resellerId ? await repository.findById(req.resellerId) : null;
    if (!reseller) throw new ForbiddenError('Acesso restrito a revendedores ativos');
    const status = resellerApprovalStatus(reseller);
    if (status === 'pendente') throw new ResellerPendingError();
    if (status === 'recusado') throw new ResellerRejectedError();
  };
}
