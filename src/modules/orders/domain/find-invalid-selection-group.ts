import { IProductAdditionalGroup } from '../../catalog/domain/entities/product.entity';
import { IOrderItemSelection } from './entities/order.entity';

/**
 * specs/0174 T035 — primeiro grupo de adicionais (em qualquer nível escolhido) cuja quantidade de
 * opções fica fora de `minSelections`..`maxSelections`; `null` = tudo ok. Só `minSelections` decide
 * se o grupo é obrigatório (`required` é decorativo, ver `catalog.schemas.ts`). Opção inexistente
 * não é tratada aqui: `findOrderItemPriceMismatches` já a rejeita.
 */
export function findInvalidSelectionGroup(
  groups: IProductAdditionalGroup[],
  selections: IOrderItemSelection[],
): IProductAdditionalGroup | null {
  for (const group of groups) {
    const selected = selections.filter((selection) => selection.groupName === group.name);
    const distinct = new Set(selected.map((selection) => selection.optionName));
    if (distinct.size !== selected.length || selected.length < group.minSelections || selected.length > group.maxSelections) return group;
    for (const selection of selected) {
      const option = group.options.find((candidate) => candidate.name === selection.optionName);
      const invalid = findInvalidSelectionGroup(option?.nestedAdditionalGroups ?? [], selection.nestedSelections ?? []);
      if (invalid) return invalid;
    }
  }
  return null;
}

/** Ex.: `Escolha 1 opção em "Tamanho"`. */
export function selectionRuleMessage(group: IProductAdditionalGroup): string {
  if (group.minSelections === group.maxSelections) {
    return `Escolha ${group.minSelections} ${group.minSelections === 1 ? 'opção' : 'opções'} em "${group.name}"`;
  }
  return `Escolha de ${group.minSelections} a ${group.maxSelections} opções em "${group.name}"`;
}
