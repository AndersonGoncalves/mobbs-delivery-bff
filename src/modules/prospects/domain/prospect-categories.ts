/**
 * specs/0123-prospeccao-restaurantes-google-maps REQ-4 — lista curada de ramos de atividade,
 * mapeada pros `includedTypes` que a Google Places API (New) realmente aceita (ela tem um
 * vocabulário fixo de tipos). Sem tipo próprio na API (ex. "pastelaria"), a busca é só pelo nome
 * do ramo (specs/0247 REQ-10). Espelhado no lado web
 * (`shared/prospectCategories.ts`), mesmo padrão de `message-placeholders.ts`/`whatsappTemplates.ts`.
 */
export interface ProspectCategory {
  value: string;
  label: string;
  /** Tipo aceito por `includedType` no `places:searchText` da Google Places API (New); ausente = só pelo nome. */
  placesType?: string;
}

export const PROSPECT_CATEGORIES: readonly ProspectCategory[] = [
  { value: 'pizzaria', label: 'Pizzaria', placesType: 'pizza_restaurant' },
  { value: 'hamburgueria', label: 'Hamburgueria', placesType: 'hamburger_restaurant' },
  { value: 'restaurante', label: 'Restaurante', placesType: 'restaurant' },
  { value: 'lanchonete', label: 'Lanchonete', placesType: 'fast_food_restaurant' },
  { value: 'padaria', label: 'Padaria', placesType: 'bakery' },
  { value: 'bar', label: 'Bar', placesType: 'bar' },
  { value: 'cafeteria', label: 'Cafeteria', placesType: 'cafe' },
  { value: 'sorveteria', label: 'Sorveteria', placesType: 'ice_cream_shop' },
  { value: 'sanduicheria', label: 'Sanduicheria', placesType: 'sandwich_shop' },
  { value: 'pastelaria', label: 'Pastelaria' },
];

export const PROSPECT_CATEGORY_VALUES = PROSPECT_CATEGORIES.map((category) => category.value) as [string, ...string[]];

export function findProspectCategory(value: string): ProspectCategory | undefined {
  return PROSPECT_CATEGORIES.find((category) => category.value === value);
}
