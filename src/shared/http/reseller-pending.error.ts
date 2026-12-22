import { ForbiddenError } from 'restify-errors';

/** specs/0361 REQ-19 — autocadastro de revendedor aguardando a aprovação do admin. O handler devolve
 * `code: 'reseller_pending'`; o painel da revenda mostra "Cadastro em análise". */
export class ResellerPendingError extends ForbiddenError {
  constructor() {
    super('Seu cadastro de revendedor está em análise pela BsDelivery');
    this.name = 'ResellerPendingError';
  }
}

/** specs/0361 REQ-19 — autocadastro recusado pelo admin (`code: 'reseller_rejected'`). */
export class ResellerRejectedError extends ForbiddenError {
  constructor() {
    super('Seu cadastro de revendedor não foi aprovado');
    this.name = 'ResellerRejectedError';
  }
}
