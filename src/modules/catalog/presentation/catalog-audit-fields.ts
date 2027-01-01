import { AuditFieldSpec } from '../../audit-log/domain/audit-recorder';

/** specs/0241 — rótulos do registro de atividades para produto e categoria. Preço/custo em reais. */
export const PRODUCT_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  menuCategoryId: 'Categoria',
  name: 'Nome',
  description: 'Descrição',
  imageUrl: 'Imagem',
  price: { label: 'Preço', format: 'money' },
  cost: { label: 'Custo', format: 'money' },
  isAvailable: 'Disponível',
  isFeatured: 'Aparecer em Destaques',
  isBestSeller: 'Aparecer em mais pedidos',
  isSuggestedInCart: 'Aparecer em peça também',
  availableAsAdditional: 'Disponível como adicional',
  tracksStock: 'Controlar estoque',
  stockQuantity: 'Estoque',
  minimumStockAlert: 'Estoque mínimo',
  posId: 'Código PDV',
  ncmCode: 'NCM',
  cestCode: 'CEST',
  gtin: 'GTIN',
  unit: 'Unidade',
  soldByWeight: 'Vendido por peso (kg)',
  minimumChargeKg: 'Cobrança mínima (kg)',
  activeDays: 'Dias ativos',
  isAlcoholic: 'Bebida alcoólica',
  showInTableMenu: 'Cardápio do salão',
  showInDeliveryMenu: 'Cardápio de delivery',
  scheduleStartTime: 'Horário inicial',
  scheduleEndTime: 'Horário final',
  kitchenStation: 'Praça de preparo',
};

export const MENU_CATEGORY_AUDIT_FIELDS: Record<string, AuditFieldSpec> = {
  name: 'Nome',
  imageUrl: 'Imagem',
  activeDays: 'Dias ativos',
};

/** Compara grupos de adicionais sem os ids gerados (mesmo conteúdo, ids novos não é alteração). */
export function stripIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripIds);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== 'id' && key !== 'productId' && key !== 'groupId')
        .map(([key, inner]) => [key, stripIds(inner)]),
    );
  }
  return value;
}
