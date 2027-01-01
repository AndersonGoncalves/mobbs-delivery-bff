import { ProductCommercialUnit } from './entities/product.entity';

interface SoldByWeightFields {
  soldByWeight?: boolean;
  minimumChargeKg?: number | null;
  unit?: ProductCommercialUnit;
  tracksStock?: boolean;
  stockQuantity?: number;
  minimumStockAlert?: number;
  showInDeliveryMenu?: boolean;
  showInTableMenu?: boolean;
  isFeatured?: boolean;
  isBestSeller?: boolean;
  isSuggestedInCart?: boolean;
  availableAsAdditional?: boolean;
}

/**
 * specs/0379 REQ-1/D7/D8 — produto "Vendido por peso (kg)" tem regras fixas, aplicadas no BFF (nunca só no
 * formulário): unidade fiscal `KG`, sem controle de estoque (o prato de self-service não tem saldo) e fora dos
 * cardápios do app de delivery e do salão/totem (o cliente não tem como pesar em casa). Fora da venda por peso,
 * `minimumChargeKg` não tem sentido e é limpo. Também sai da vitrine do app (Destaques, Mais pedidos, Peça também) e não
 * pode ser adicional de outro produto (adicional não é pesado) — T057. `minimumChargeKg: null` = apagar a cobrança mínima.
 */
export function normalizeSoldByWeightProduct<T extends SoldByWeightFields>(input: T): T {
  if (input.soldByWeight === true) {
    const rest: SoldByWeightFields = { ...input };
    delete rest.stockQuantity;
    delete rest.minimumStockAlert;
    return {
      ...rest,
      unit: 'KG',
      tracksStock: false,
      showInDeliveryMenu: false,
      showInTableMenu: false,
      isFeatured: false,
      isBestSeller: false,
      isSuggestedInCart: false,
      availableAsAdditional: false,
    } as T;
  }
  if (input.soldByWeight === false) {
    return { ...input, minimumChargeKg: null };
  }
  return input;
}
