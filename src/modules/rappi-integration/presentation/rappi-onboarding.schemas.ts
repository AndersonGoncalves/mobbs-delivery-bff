import { z } from 'zod';

/** specs/0308-integracao-rappi REQ-2 — Store ID da Rappi (numérico na doc, mas guardado como texto). */
export const saveRappiStoreSchema = z.object({
  storeId: z.string().trim().min(1, 'Informe o Store ID da Rappi.').max(64),
});
