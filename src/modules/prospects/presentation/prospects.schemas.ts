import { z } from 'zod';
import { PROSPECT_CATEGORY_VALUES } from '../domain/prospect-categories';

/** REQ-5 — raio máximo aceito pela Google Places API (New) `searchNearby`. */
const MAX_RADIUS_METERS = 50000;

export const searchProspectsQuerySchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusMeters: z.coerce.number().positive().max(MAX_RADIUS_METERS),
  category: z.enum(PROSPECT_CATEGORY_VALUES as [string, ...string[]]),
  // specs/0395 REQ-1/REQ-2 — vêm na query string ("true"/"false"); `z.coerce.boolean` trataria "false" como true.
  refresh: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
  expand: z.enum(['true', 'false']).optional().transform((value) => value === 'true'),
});

const saveProspectItemSchema = z.object({
  placeId: z.string().min(1),
  establishmentName: z.string().min(1),
  category: z.enum(PROSPECT_CATEGORY_VALUES as [string, ...string[]]),
  phone: z.string().optional(),
  address: z.string().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5).optional(),
});

/** REQ-6 — salva um ou mais resultados selecionados de uma vez. */
export const saveProspectsSchema = z.object({
  items: z.array(saveProspectItemSchema).min(1, 'Selecione ao menos um estabelecimento'),
});

export const listProspectsQuerySchema = z.object({
  category: z.enum(PROSPECT_CATEGORY_VALUES as [string, ...string[]]).optional(),
});

/** specs/0247 REQ-5 — teto de contatos por lote. */
const MAX_BATCH_SIZE = 30;

// specs/0124-campanha-whatsapp-prospects REQ-6.
export const contactProspectsSchema = z.object({
  prospectIds: z.array(z.string().min(1)).min(1, 'Selecione ao menos um prospect').max(MAX_BATCH_SIZE, `Envie no máximo ${MAX_BATCH_SIZE} contatos por vez`),
  message: z.string().trim().min(1).max(4096),
  imageUrl: z.string().url().optional(),
});

// specs/0124-campanha-whatsapp-prospects REQ-11 — número avulso, sem exigir prospect salvo.
export const contactAdHocSchema = z.object({
  phone: z.string().trim().min(8, 'Telefone inválido'),
  message: z.string().trim().min(1).max(4096),
  imageUrl: z.string().url().optional(),
});

// specs/0124-campanha-whatsapp-prospects REQ-3 — imagem opcional da mensagem de abordagem.
export const presignPlatformUploadSchema = z.object({
  filename: z.string().min(1),
});
