import { thumbnailKeyFor } from './build-upload-key';

/** specs/0249 S04 (REQ-4) — fotos já salvas que ganham miniatura: imagens gerais do app (`app-imagens/<arquivo>`) e
 * fotos de produto dos restaurantes (`restaurants/<id>/products/<arquivo>`). Fotos de clientes finais, logos, banners
 * e qualquer outro prefixo ficam de fora. */
const ELIGIBLE_KEY = /^(app-imagens|restaurants\/[^/]+\/products)\/[^/]+\.(jpe?g|png|webp)$/i;

export interface ThumbnailCandidate {
  key: string;
  thumbnailKey: string;
}

export interface ThumbnailPlan {
  /** Originais elegíveis ainda sem miniatura — os únicos que o script grava. */
  toCreate: ThumbnailCandidate[];
  /** Originais elegíveis que já têm miniatura (nada a fazer). */
  alreadyHaveThumbnail: number;
}

export function planThumbnails(keys: readonly string[]): ThumbnailPlan {
  const existing = new Set(keys);
  const toCreate: ThumbnailCandidate[] = [];
  let alreadyHaveThumbnail = 0;
  for (const key of keys) {
    if (!ELIGIBLE_KEY.test(key)) continue;
    const thumbnailKey = thumbnailKeyFor(key);
    if (existing.has(thumbnailKey)) alreadyHaveThumbnail++;
    else toCreate.push({ key, thumbnailKey });
  }
  return { toCreate, alreadyHaveThumbnail };
}
