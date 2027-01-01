import { Schema, model } from 'mongoose';

/** specs/0395-prospeccao-sem-custo-google REQ-3/D5 — um documento por dia (fuso de Brasília). */
const placesUsageSchema = new Schema(
  {
    /** `AAAA-MM-DD`. */
    _id: { type: String, required: true },
    /** `AAAA-MM` — soma do mês. */
    month: { type: String, required: true },
    calls: { type: Number, required: true, default: 0 },
  },
  { _id: false, timestamps: true },
);

placesUsageSchema.index({ month: 1 });

export const PlacesUsageModel = model('GooglePlacesUsage', placesUsageSchema, 'google_places_usage');
