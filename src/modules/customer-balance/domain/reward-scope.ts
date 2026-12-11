import { IOrder } from "../../orders/domain/entities/order.entity";

/**
 * specs/0290-cashback-fidelidade-por-produto-categoria — quais itens participam do cashback ou da
 * fidelidade: o produto foi escolhido OU a categoria dele foi escolhida. As duas listas vazias (ou
 * ausentes) = todos os produtos, o comportamento de antes desta spec.
 */
export interface IRewardScope {
  productIds?: string[];
  categoryIds?: string[];
}

export function hasRewardScope(scope: IRewardScope): boolean {
  return (
    (scope.productIds?.length ?? 0) > 0 || (scope.categoryIds?.length ?? 0) > 0
  );
}

/** REQ-3 — soma (`unitPrice` já inclui adicionais × `quantity`) dos itens que participam. A categoria é
 * a do produto NA HORA do cálculo (`categoryByProductId`), então produto novo numa categoria escolhida
 * já participa, e produto movido para fora dela deixa de participar. */
export function participatingItemsValue(
  order: Pick<IOrder, "items">,
  scope: IRewardScope,
  categoryByProductId: ReadonlyMap<string, string>,
): number {
  const productIds = new Set(scope.productIds ?? []);
  const categoryIds = new Set(scope.categoryIds ?? []);
  return order.items.reduce((sum, item) => {
    const category = categoryByProductId.get(item.productId);
    const participates =
      productIds.has(item.productId) ||
      (category !== undefined && categoryIds.has(category));
    return participates ? sum + item.unitPrice * item.quantity : sum;
  }, 0);
}

/** REQ-4 — abate o desconto (cupom) e o cashback usado no pedido proporcionalmente: o cliente não
 * ganha cashback sobre valor que não pagou. Fator = (subtotal − desconto − cashback usado) / subtotal,
 * entre 0 e 1. */
export function netOfOrderDiscounts(
  order: Pick<IOrder, "subtotal" | "discount" | "cashbackUsed">,
  value: number,
): number {
  if (order.subtotal <= 0) return 0;
  const factor = Math.min(
    1,
    Math.max(
      0,
      (order.subtotal - order.discount - (order.cashbackUsed ?? 0)) /
        order.subtotal,
    ),
  );
  return Math.round(value * factor * 100) / 100;
}

export interface IRewardBase {
  /** Valor sobre o qual o percentual de cashback incide. */
  cashbackBase: number;
  /** Valor comparado com o "Valor mínimo do pedido" da fidelidade. */
  loyaltyBase: number;
  /** `false` = nenhum item do pedido participa da fidelidade, o pedido não ganha carimbo. */
  loyaltyHasParticipatingItem: boolean;
}

/** REQ-3/REQ-5/REQ-6 — sem escopo, a base é `order.total` (como antes: com taxa de entrega, líquido de
 * desconto e cashback usado) e todo pedido conta carimbo. Com escopo, a base é o valor líquido dos
 * itens que participam (sem taxa de entrega) e só conta carimbo quem tem ao menos um item participante. */
export function computeRewardBase(
  order: Pick<
    IOrder,
    "items" | "subtotal" | "discount" | "cashbackUsed" | "total"
  >,
  cashbackScope: IRewardScope,
  loyaltyScope: IRewardScope,
  categoryByProductId: ReadonlyMap<string, string>,
): IRewardBase {
  const cashbackBase = hasRewardScope(cashbackScope)
    ? netOfOrderDiscounts(
        order,
        participatingItemsValue(order, cashbackScope, categoryByProductId),
      )
    : order.total;
  if (!hasRewardScope(loyaltyScope)) {
    return {
      cashbackBase,
      loyaltyBase: order.total,
      loyaltyHasParticipatingItem: true,
    };
  }
  const loyaltyGross = participatingItemsValue(
    order,
    loyaltyScope,
    categoryByProductId,
  );
  return {
    cashbackBase,
    loyaltyBase: netOfOrderDiscounts(order, loyaltyGross),
    loyaltyHasParticipatingItem: loyaltyGross > 0,
  };
}
