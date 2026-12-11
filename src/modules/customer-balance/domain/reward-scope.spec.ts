import {
  computeRewardBase,
  netOfOrderDiscounts,
  participatingItemsValue,
} from "./reward-scope";

const categories = new Map([
  ["bolo-cenoura", "cat-bolos"],
  ["bolo-choc", "cat-bolos"],
  ["pudim", "cat-sobremesas"],
  ["refri", "cat-bebidas"],
]);

function order(
  overrides: Partial<{
    discount: number;
    cashbackUsed: number;
    deliveryFee: number;
  }> = {},
) {
  const items = [
    {
      id: "i1",
      productId: "bolo-cenoura",
      productName: "Bolo de cenoura",
      quantity: 2,
      unitPrice: 20,
    },
    {
      id: "i2",
      productId: "pudim",
      productName: "Pudim",
      quantity: 1,
      unitPrice: 10,
    },
    {
      id: "i3",
      productId: "refri",
      productName: "Refrigerante",
      quantity: 1,
      unitPrice: 10,
    },
  ];
  const subtotal = 60;
  const deliveryFee = overrides.deliveryFee ?? 5;
  const discount = overrides.discount ?? 0;
  const cashbackUsed = overrides.cashbackUsed ?? 0;
  return {
    items,
    subtotal,
    discount,
    cashbackUsed,
    total: subtotal + deliveryFee - discount - cashbackUsed,
  };
}

describe("reward-scope (specs/0290)", () => {
  it("AC-1: sem nenhuma escolha, cashback e fidelidade usam o total do pedido (como antes)", () => {
    expect(
      computeRewardBase(
        order(),
        {},
        { productIds: [], categoryIds: [] },
        categories,
      ),
    ).toEqual({
      cashbackBase: 65,
      loyaltyBase: 65,
      loyaltyHasParticipatingItem: true,
    });
  });

  it("AC-2: categoria escolhida — só os itens dela contam, sem a taxa de entrega", () => {
    expect(
      participatingItemsValue(
        order(),
        { categoryIds: ["cat-bolos"] },
        categories,
      ),
    ).toBe(40);
    expect(
      computeRewardBase(order(), { categoryIds: ["cat-bolos"] }, {}, categories)
        .cashbackBase,
    ).toBe(40);
  });

  it("AC-3: categoria + produto avulso somam (OU)", () => {
    expect(
      participatingItemsValue(
        order(),
        { categoryIds: ["cat-bolos"], productIds: ["pudim"] },
        categories,
      ),
    ).toBe(50);
  });

  it("AC-4: desconto e cashback usado são abatidos proporcionalmente", () => {
    // subtotal 60, desconto 6 + cashback usado 6 → fator 0,8; bolos 40 → 32.
    expect(
      computeRewardBase(
        order({ discount: 6, cashbackUsed: 6 }),
        { categoryIds: ["cat-bolos"] },
        {},
        categories,
      ).cashbackBase,
    ).toBe(32);
    expect(
      netOfOrderDiscounts({ subtotal: 10, discount: 50, cashbackUsed: 0 }, 10),
    ).toBe(0);
  });

  it("AC-5: fidelidade restrita — pedido sem item participante não ganha carimbo", () => {
    const base = computeRewardBase(
      order(),
      {},
      { productIds: ["bolo-choc"] },
      categories,
    );
    expect(base.loyaltyHasParticipatingItem).toBe(false);
    expect(base.loyaltyBase).toBe(0);
  });

  it("AC-6: fidelidade restrita — o mínimo é medido sobre os itens participantes", () => {
    const base = computeRewardBase(
      order(),
      {},
      { categoryIds: ["cat-sobremesas"] },
      categories,
    );
    expect(base).toEqual({
      cashbackBase: 65,
      loyaltyBase: 10,
      loyaltyHasParticipatingItem: true,
    });
  });

  it("produto que saiu da categoria escolhida deixa de participar", () => {
    const moved = new Map(categories).set("bolo-cenoura", "cat-outros");
    expect(
      participatingItemsValue(order(), { categoryIds: ["cat-bolos"] }, moved),
    ).toBe(0);
  });
});
