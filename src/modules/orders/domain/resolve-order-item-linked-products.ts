import { IProduct, IProductAdditionalGroup } from '../../catalog/domain/entities/product.entity';
import { IOrderItem, IOrderItemSelection } from './entities/order.entity';
import { applyOrderItemWeight } from './order-item-quantity';

/**
 * specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — resolve `linkedProductId`
 * (`specs/0041`) de cada seleção casando `groupName`/`optionName` contra a árvore atual de
 * `additionalGroups` do produto (única correlação possível — `IOrderItemSelection` nunca guarda
 * ids de grupo/opção, ver comentário na entity). Pura (sem I/O) — testável sem mocar Mongo,
 * mesma convenção de `resolveGroup`/`resolveOptionLinkedProduct`
 * (`catalog/infra/repositories/product.mongoose.repository.ts`). Recursiva em
 * `nestedSelections`/`nestedAdditionalGroups` pra cobrir produto composto.
 *
 * specs/0354 REQ-2 — `priceDelta` também vem do catálogo: o enviado pelo client é ignorado.
 */
export function resolveOrderItemLinkedProducts(
  selections: IOrderItemSelection[],
  groups: IProductAdditionalGroup[],
): IOrderItemSelection[] {
  return selections.map((selection) => {
    const group = groups.find((candidate) => candidate.name === selection.groupName);
    const option = group?.options.find((candidate) => candidate.name === selection.optionName);
    // Opção de remoção ("Sem X") não consome estoque, então não carrega vínculo de produto/matéria-prima.
    const consumesStock = group?.type !== 'remover';
    const nestedSelections =
      selection.nestedSelections && option?.nestedAdditionalGroups
        ? resolveOrderItemLinkedProducts(selection.nestedSelections, option.nestedAdditionalGroups)
        : selection.nestedSelections;
    return {
      ...selection,
      ...(option ? { priceDelta: option.priceDelta ?? 0 } : {}),
      linkedProductId: consumesStock ? option?.linkedProductId : undefined,
      rawMaterialId: consumesStock ? option?.rawMaterialId : undefined,
      ...(nestedSelections ? { nestedSelections } : {}),
    };
  });
}

/**
 * specs/0354 REQ-1/REQ-2 — item como será gravado: nome do produto e dados dos adicionais saem do catálogo,
 * nunca do client (dava para pedir uma água e gravar "Pizza Calabresa" no pedido, na comanda e na nota).
 */
export function resolveOrderItemFromCatalog(item: IOrderItem, product: IProduct): IOrderItem {
  // specs/0379 REQ-12/D8 — peso cobrado, cópia de `soldByWeight`/`unit` e origem do peso.
  const resolved = { ...applyOrderItemWeight(item, product), productName: product.name };
  if (!item.selections || item.selections.length === 0) return resolved;
  return { ...resolved, selections: resolveOrderItemLinkedProducts(item.selections, product.additionalGroups ?? []) };
}
