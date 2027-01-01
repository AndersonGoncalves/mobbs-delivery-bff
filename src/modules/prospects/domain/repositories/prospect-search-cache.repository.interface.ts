import { PlacesSearchResultItem } from '../services/i-places-search.service';

export interface CachedProspectSearch {
  items: PlacesSearchResultItem[];
  isFull: boolean;
  createdAt: string;
}

/** specs/0395-prospeccao-sem-custo-google REQ-1/D1 — resultado guardado por 30 dias (apagado sozinho). */
export interface IProspectSearchCacheRepository {
  find(key: string): Promise<CachedProspectSearch | null>;
  save(key: string, entry: { items: PlacesSearchResultItem[]; isFull: boolean }): Promise<CachedProspectSearch>;
}
