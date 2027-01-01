import {
  CachedProspectSearch,
  IProspectSearchCacheRepository,
} from '../../domain/repositories/prospect-search-cache.repository.interface';
import { PlacesSearchResultItem } from '../../domain/services/i-places-search.service';
import { PROSPECT_SEARCH_CACHE_TTL_SECONDS, ProspectSearchCacheModel } from '../models/prospect-search-cache.mongoose.model';

interface CacheLeanDocument {
  items: PlacesSearchResultItem[];
  isFull: boolean;
  createdAt: Date;
}

/** specs/0395-prospeccao-sem-custo-google REQ-1/D1. */
export class ProspectSearchCacheMongooseRepository implements IProspectSearchCacheRepository {
  async find(key: string): Promise<CachedProspectSearch | null> {
    const doc = await ProspectSearchCacheModel.findById(key).lean<CacheLeanDocument>().exec();
    // O índice TTL do Mongo roda a cada ~60 s: confere o prazo aqui também.
    if (!doc || Date.now() - doc.createdAt.getTime() > PROSPECT_SEARCH_CACHE_TTL_SECONDS * 1000) return null;
    return { items: doc.items, isFull: doc.isFull, createdAt: doc.createdAt.toISOString() };
  }

  async save(key: string, entry: { items: PlacesSearchResultItem[]; isFull: boolean }): Promise<CachedProspectSearch> {
    const createdAt = new Date();
    await ProspectSearchCacheModel.replaceOne({ _id: key }, { _id: key, ...entry, createdAt }, { upsert: true }).exec();
    return { ...entry, createdAt: createdAt.toISOString() };
  }
}
