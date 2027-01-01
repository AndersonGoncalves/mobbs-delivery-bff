import { Schema, model } from 'mongoose';

/** specs/0395-prospeccao-sem-custo-google D1 — o resultado guardado vale 30 dias. */
export const PROSPECT_SEARCH_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60;

const prospectSearchCacheSchema = new Schema(
  {
    /** `prospectSearchCacheKey()` — ramo|lat|lng|raio|área ou quadrantes. */
    _id: { type: String, required: true },
    items: { type: [Schema.Types.Mixed], default: [] },
    isFull: { type: Boolean, required: true },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

// Índice TTL: o Mongo apaga sozinho depois de 30 dias (REQ-1/D1).
prospectSearchCacheSchema.index({ createdAt: 1 }, { expireAfterSeconds: PROSPECT_SEARCH_CACHE_TTL_SECONDS });

export const ProspectSearchCacheModel = model('ProspectSearchCache', prospectSearchCacheSchema, 'prospect_search_cache');
