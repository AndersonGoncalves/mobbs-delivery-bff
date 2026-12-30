import { ConflictError } from 'restify-errors';

import type { CashRegisterCloseBlockers } from '../../modules/financeiro/domain/cash-register-close-blockers';
import { describeCloseBlockers } from '../../modules/financeiro/domain/cash-register-close-blockers';

/**
 * specs/0380 REQ-4 — fechar o caixa com a trava ligada e mesa, balcão ou comanda aberta. O handler devolve 409 com
 * `code: 'CASH_REGISTER_HAS_OPEN_TABLES'` e a lista por grupo (`blockers`), para a web mostrar dentro do diálogo.
 */
export class CashRegisterHasOpenTablesError extends ConflictError {
  readonly blockers: CashRegisterCloseBlockers;

  constructor(blockers: CashRegisterCloseBlockers) {
    super(`Não dá para fechar o caixa: ${describeCloseBlockers(blockers)}`);
    this.name = 'CashRegisterHasOpenTablesError';
    this.blockers = blockers;
  }
}
