import { IProductAdditionalGroup } from './entities/product.entity';

/**
 * specs/0253 REQ-1 — o produto "tem adicional pago" quando alguma opção de algum grupo (inclusive
 * grupos dentro de uma opção, produto composto) custa mais que zero. Recebe os grupos JÁ
 * resolvidos (modelo, produto vinculado e matéria-prima vinculada aplicados), senão o
 * `priceDelta` lido seria o snapshot gravado, não o preço real. Decide o "A partir de" do app.
 */
export function hasPricedAdditionals(groups: IProductAdditionalGroup[] | undefined): boolean {
  return (groups ?? []).some((group) =>
    (group.options ?? []).some((option) => (option.priceDelta ?? 0) > 0 || hasPricedAdditionals(option.nestedAdditionalGroups)),
  );
}
