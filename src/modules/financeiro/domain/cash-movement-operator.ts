import { CashMovementOperator } from './repositories/cash-register.repository.interface';

/**
 * specs/0387 REQ-1 — usuário do movimento a partir do operador logado (`restaurant-operator.middleware`): id e nome
 * no momento; sem nome, o e-mail. Sem operador (rota sem login de operador) = `undefined` → "Automático".
 */
export function cashMovementOperatorFrom(actor: { operatorId?: string; operatorName?: string; operatorEmail?: string } | undefined): CashMovementOperator | undefined {
  if (!actor?.operatorId) return undefined;
  const name = actor.operatorName?.trim() || actor.operatorEmail?.trim();
  return name ? { id: actor.operatorId, name } : undefined;
}
