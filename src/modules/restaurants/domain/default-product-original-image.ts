import { BUSINESS_TYPES, BusinessType, LEGACY_BUSINESS_TYPES } from './business-type';
import { DEFAULT_CATALOGS_BY_BUSINESS_TYPE, sharedDefaultCatalogProducts } from './default-catalogs-by-business-type';

/** specs/0249 S40 — nome comparável: sem acento, sem diferença de caixa e com espaços extras removidos. */
export function normalizeProductName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isBusinessType(value: string | undefined): value is BusinessType {
  return value !== undefined && (BUSINESS_TYPES as readonly string[]).includes(value);
}

/**
 * specs/0249 S40 — foto original de um produto de loja antiga (sem `defaultImageUrl` gravado): procura no
 * cardápio padrão do ramo da loja (`Restaurant.category`) um produto de mesmo nome normalizado que tenha foto.
 * Sem ramo conhecido ou sem produto correspondente, não há original (`undefined`).
 */
export function findDefaultCatalogImageUrl(businessType: string | undefined, productName: string): string | undefined {
  // specs/0332 — ramo antigo (ex.: `acai_sorveteria`) procura nos cardápios dos ramos que o substituíram.
  const types: readonly BusinessType[] = isBusinessType(businessType)
    ? [businessType]
    : (businessType !== undefined ? LEGACY_BUSINESS_TYPES[businessType] ?? [] : []);
  if (types.length === 0) return undefined;
  const target = normalizeProductName(productName);
  const candidates = [
    ...types.flatMap((type) => DEFAULT_CATALOGS_BY_BUSINESS_TYPE[type].categories.flatMap((category) => category.products)),
    ...sharedDefaultCatalogProducts(),
  ];
  return candidates.find((product) => product.imageUrl && normalizeProductName(product.name) === target)?.imageUrl;
}

/** specs/0249 S40 — original gravada no cadastro (lojas novas) ou, sem ela, deduzida pelo nome (lojas antigas). */
export function resolveOriginalImageUrl(product: { name: string; defaultImageUrl?: string }, businessType: string | undefined): string | undefined {
  return product.defaultImageUrl ?? findDefaultCatalogImageUrl(businessType, product.name);
}
