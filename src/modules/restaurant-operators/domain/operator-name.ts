import { IRestaurantOperator } from './entities/restaurant-operator.entity';

/** specs/0389 REQ-6 — rótulos do caixa para lançamentos sem pessoa (0387); nunca viram nome de operador. */
export const RESERVED_OPERATOR_NAMES = ['Automático', 'Não registrado'];

/** specs/0389 REQ-2 — "Ana", "ana", " Ána " e "ANA" viram a mesma chave (sem acento, minúsculas, espaços colapsados). */
export function normalizeOperatorName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export type OperatorNameConflict =
  | { kind: 'reserved'; message: string }
  | { kind: 'taken'; message: string; existing: Pick<IRestaurantOperator, 'id' | 'name' | 'role'> };

const ROLE_LABELS: Record<string, string> = {
  dono: 'Dono', gerente: 'Gerente', financeiro: 'Caixa', garcom: 'Garçom', motoboy: 'Motoboy', cozinha: 'Cozinha',
};

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name.trim();
}

/**
 * specs/0389 REQ-1/REQ-4/REQ-6/REQ-7/REQ-8 — o nome conflita com um reservado ou com outro operador ATIVO da mesma loja
 * (`operators` já é a lista da loja; `exceptId` = o próprio operador na edição). Nome vazio nunca conflita.
 */
export function findOperatorNameConflict(
  operators: IRestaurantOperator[],
  name: string,
  exceptId?: string,
): OperatorNameConflict | null {
  const key = normalizeOperatorName(name);
  if (!key) return null;
  if (RESERVED_OPERATOR_NAMES.some((reserved) => normalizeOperatorName(reserved) === key)) {
    return {
      kind: 'reserved',
      message: `"${name.trim()}" é usado pelo sistema nos lançamentos que ele faz sozinho. Escolha outro nome.`,
    };
  }
  const existing = operators.find(
    (operator) => operator.isActive && operator.id !== exceptId && normalizeOperatorName(operator.name ?? '') === key,
  );
  if (!existing) return null;
  const label = existing.name!.trim();
  const roleLabel = ROLE_LABELS[existing.role] ?? existing.role;
  const isSingleWord = !label.includes(' ');
  return {
    kind: 'taken',
    message: isSingleWord
      ? `Já existe um operador com o nome "${label}" (${roleLabel}). Use nome e sobrenome, por exemplo: ${firstName(label)} Souza.`
      : `Já existe um operador com o nome "${label}" (${roleLabel}). Use outro nome e sobrenome.`,
    existing: { id: existing.id, name: existing.name, role: existing.role },
  };
}

/** specs/0389 REQ-5 — ids dos operadores ativos cujo nome se repete na loja (cadastrados antes da regra). */
export function duplicateOperatorNameIds(operators: IRestaurantOperator[]): Set<string> {
  const byKey = new Map<string, string[]>();
  for (const operator of operators) {
    if (!operator.isActive) continue;
    const key = normalizeOperatorName(operator.name ?? '');
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), operator.id]);
  }
  return new Set([...byKey.values()].filter((ids) => ids.length > 1).flat());
}
