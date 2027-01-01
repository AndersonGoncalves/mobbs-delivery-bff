/** specs/0123-prospeccao-restaurantes-google-maps REQ-5. */
export interface PlacesSearchInput {
  latitude: number;
  longitude: number;
  /** Até 50000. */
  radiusMeters: number;
  /** `ProspectCategory.label` — texto procurado. */
  query: string;
  /** `ProspectCategory.placesType` (`domain/prospect-categories.ts`). */
  placesType?: string;
}

export interface PlacesSearchResultItem {
  placeId: string;
  name: string;
  address?: string;
  /** specs/0395 REQ-6 — o dado mais importante da Prospecção; continua vindo em toda busca. */
  phone?: string;
  /** Só nos resultados antigos — a busca não pede mais a nota (specs/0395 REQ-6/D4). */
  rating?: number;
  latitude: number;
  longitude: number;
}

/** Chamado a cada chamada feita à Google (specs/0395 REQ-3 — o contador soma as chamadas reais). */
export type OnGoogleCall = () => Promise<void>;

export interface IPlacesSearchService {
  /**
   * REQ-5 / specs/0395 REQ-2 — busca na área inteira do raio (até 3 chamadas). `isFull`: a Google devolveu
   * as 3 páginas cheias — pode haver mais estabelecimentos (a tela oferece "buscar mais"). REQ-8: sem chave
   * ou com falha da API, lança erro; `PlacesGoogleQuotaError` quando a Google responde 429.
   */
  searchArea(input: PlacesSearchInput, onGoogleCall: OnGoogleCall): Promise<{ items: PlacesSearchResultItem[]; isFull: boolean }>;
  /** specs/0247 / specs/0395 REQ-2 — os 4 quadrantes da área (até 12 chamadas), só quando o usuário pede. */
  searchQuadrants(input: PlacesSearchInput, onGoogleCall: OnGoogleCall): Promise<PlacesSearchResultItem[]>;
}
