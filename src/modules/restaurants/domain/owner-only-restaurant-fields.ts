import { IRestaurant } from './entities/restaurant.entity';

/**
 * specs/0131 REQ-9 + specs/0240 REQ-1 a REQ-4 — campos do restaurante que só o dono (ou o gerente com "Acesso
 * total") pode ALTERAR: política comercial (cashback/fidelidade), destino do dinheiro (chave Pix), controle de
 * estoque nas vendas e dados de contato/cobrança com a plataforma (CNPJ, telefone).
 *
 * A trava vale para mudança de valor, não para presença no corpo: a tela de Perfil sempre envia CNPJ e telefone
 * junto com o resto, e o gerente precisa conseguir salvar o endereço sem mexer neles.
 */
export const OWNER_ONLY_RESTAURANT_FIELDS = [
  'cashbackPercent',
  'loyaltyGoalOrders',
  'loyaltyRewardValue',
  'loyaltyMinOrderValue',
  'cashbackProductIds',
  'cashbackCategoryIds',
  'loyaltyProductIds',
  'loyaltyCategoryIds',
  'pixKey',
  'pixKeyType',
  'pixBeneficiaryName',
  'stockControlEnabled',
  // specs/0380 REQ-2 — trava do fechamento do caixa: só o dono muda.
  'cashRegisterBlockOpenTables',
  'document',
  'phone',
] as const;

const DIGITS_ONLY_FIELDS: ReadonlySet<string> = new Set(['document', 'phone']);

function normalize(field: string, value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (DIGITS_ONLY_FIELDS.has(field)) return String(value).replace(/\D/g, '');
  // specs/0290 — listas de produtos/categorias comparadas pelo conteúdo (sem ordem); vazia = ausente.
  if (Array.isArray(value)) return value.length === 0 ? null : [...value].map(String).sort().join('|');
  return value;
}

/** Campos só do dono cujo valor no `patch` difere do salvo (CNPJ/telefone comparados só pelos dígitos). */
export function changedOwnerOnlyFields(patch: Record<string, unknown>, current: Partial<IRestaurant> | null): string[] {
  return OWNER_ONLY_RESTAURANT_FIELDS.filter((field) => {
    if (!(field in patch)) return false;
    const before = normalize(field, (current as Record<string, unknown> | null)?.[field]);
    const after = normalize(field, patch[field]);
    if (field === 'stockControlEnabled') return Boolean(before) !== Boolean(after);
    // specs/0380 — ausente vale ligado (padrão).
    if (field === 'cashRegisterBlockOpenTables') return (before ?? true) !== (after ?? true);
    return before !== after;
  });
}
