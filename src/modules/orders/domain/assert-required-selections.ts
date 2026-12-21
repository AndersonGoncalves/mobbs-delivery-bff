import { BadRequestError } from 'restify-errors';

import { IProduct, IProductAdditionalGroup } from '../../catalog/domain/entities/product.entity';
import { IOrderItem, IOrderItemSelection } from './entities/order.entity';
import { selectionRuleMessage } from './find-invalid-selection-group';

export interface SelfServiceSelectionOptions {
  /** Com controle de estoque, o cardápio esconde opção sem saldo e reduz o mínimo do grupo (`filterStockGroups`). */
  stockControlEnabled: boolean;
  /** O totem não mostra grupos dentro de uma opção: lá só os grupos do produto são conferidos. */
  checkNested: boolean;
}

/** Mínimo que o cliente conseguia cumprir na tela: só grupo obrigatório, limitado às opções com saldo. */
function effectiveMin(group: IProductAdditionalGroup, stockControlEnabled: boolean): number {
  if (!group.required) return 0;
  if (!stockControlEnabled || group.type === 'remover') return group.minSelections;
  return Math.min(group.minSelections, group.options.filter((option) => option.stockAvailable !== false).length);
}

function findInvalidGroup(
  groups: IProductAdditionalGroup[],
  selections: IOrderItemSelection[],
  options: SelfServiceSelectionOptions,
): IProductAdditionalGroup | null {
  // A seleção só traz o nome do grupo: grupos de mesmo nome são conferidos juntos.
  for (const name of new Set(groups.map((group) => group.name))) {
    const sameName = groups.filter((group) => group.name === name);
    const selected = selections.filter((selection) => selection.groupName === name);
    const minSelections = sameName.reduce((sum, group) => sum + effectiveMin(group, options.stockControlEnabled), 0);
    const maxSelections = sameName.reduce((sum, group) => sum + group.maxSelections, 0);
    if (selected.length < minSelections || selected.length > maxSelections) return { ...sameName[0], minSelections, maxSelections };
    if (!options.checkNested) continue;
    for (const selection of selected) {
      const option = sameName.flatMap((group) => group.options).find((candidate) => candidate.name === selection.optionName);
      const invalid = findInvalidGroup(option?.nestedAdditionalGroups ?? [], selection.nestedSelections ?? [], options);
      if (invalid) return invalid;
    }
  }
  return null;
}

/**
 * specs/0354 REQ-3 — pedido feito pelo próprio cliente (app e totem): mínimo e máximo de cada grupo de adicionais.
 * Sem isso, dava para omitir "Tamanho: Grande (+R$ 20)" e pagar só o preço base. Diferente da regra do PDV
 * (`findInvalidSelectionGroup`), a mesma opção pode repetir: no app, "escolha 2 sabores" aceita 2x Calabresa.
 * `productsById` tem só produtos do restaurante; ausente do mapa é tratado pela conferência de preço.
 */
export function assertRequiredSelections(items: IOrderItem[], productsById: Map<string, IProduct>, options: SelfServiceSelectionOptions): void {
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) continue;
    const invalid = findInvalidGroup(product.additionalGroups ?? [], item.selections ?? [], options);
    if (invalid) throw new BadRequestError(`${product.name}: ${selectionRuleMessage(invalid)}`);
  }
}
