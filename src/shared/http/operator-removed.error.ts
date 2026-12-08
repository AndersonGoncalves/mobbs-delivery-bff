import { ForbiddenError } from 'restify-errors';

/**
 * specs/0249 S52 — o e-mail já foi operador (existe vínculo, mas nenhum ativo): o acesso foi removido/
 * desativado. Continua 403 com `message` (retrocompatível com comanda, KDS e extensão do PDV, que só olham o
 * status); o handler de erro só acrescenta `code: 'operator_removed'`, para a retaguarda encerrar a sessão com
 * "Seu acesso foi removido" — diferente do 403 de papel sem permissão, que não encerra nada.
 */
export class OperatorRemovedError extends ForbiddenError {
  constructor() {
    super('Seu acesso a esta retaguarda foi removido');
    this.name = 'OperatorRemovedError';
  }
}
