import { normalizeSoldByWeightProduct } from './sold-by-weight-product';

describe('specs/0379 REQ-1/D7 — normalizeSoldByWeightProduct', () => {
  it('AC-1: vendido por peso força KG, sem estoque e fora dos cardápios do app e do salão', () => {
    const result = normalizeSoldByWeightProduct({
      soldByWeight: true, unit: 'UN' as const, tracksStock: true, stockQuantity: 10, minimumStockAlert: 2,
      showInDeliveryMenu: true, showInTableMenu: true, minimumChargeKg: 0.3,
      isFeatured: true, isBestSeller: true, isSuggestedInCart: true, availableAsAdditional: true,
    });
    expect(result).toEqual({
      soldByWeight: true, unit: 'KG', tracksStock: false, showInDeliveryMenu: false, showInTableMenu: false, minimumChargeKg: 0.3,
      // T057 — fora da vitrine do app e nunca adicional de outro produto.
      isFeatured: false, isBestSeller: false, isSuggestedInCart: false, availableAsAdditional: false,
    });
  });

  it('desligar a venda por peso limpa a cobrança mínima; sem o campo nada muda', () => {
    expect(normalizeSoldByWeightProduct({ soldByWeight: false, minimumChargeKg: 0.3 })).toEqual({ soldByWeight: false, minimumChargeKg: null });
    expect(normalizeSoldByWeightProduct({ unit: 'UN' as const })).toEqual({ unit: 'UN' });
  });
});
