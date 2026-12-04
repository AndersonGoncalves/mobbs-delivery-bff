import { randomUUID } from 'crypto';

export type UploadKind = 'logo' | 'defaultProductImage' | 'product' | 'banner' | 'additionalGroupOption' | 'campaign' | 'menuCategory' | 'rawMaterial' | 'operatorPhoto' | 'instagramPost';

/** specs/0036-migracao-imagens-s3 ADR-0036-03 — mesma estrutura de pastas que o Firebase Storage
 * já usava (`mobbs-delivery-web/src/shared/storage.ts`), pra a migração ficar invisível pro
 * resto do sistema (DTOs/telas não mudam). */
export function buildUploadKey(kind: UploadKind, restaurantId: string, filename: string): string {
  const extension = filename.includes('.') ? filename.slice(filename.lastIndexOf('.') + 1) : 'jpg';
  const base = `restaurants/${restaurantId}`;

  switch (kind) {
    case 'logo':
      return `${base}/logo.${extension}`;
    case 'defaultProductImage':
      return `${base}/default-product-image.${extension}`;
    case 'product':
      return `${base}/products/${randomUUID()}.${extension}`;
    case 'banner':
      return `${base}/banners/${randomUUID()}.${extension}`;
    case 'additionalGroupOption':
      return `${base}/additional-group-options/${randomUUID()}.${extension}`;
    // specs/0092-campanha-whatsapp-clientes — imagem opcional da campanha.
    case 'campaign':
      return `${base}/campaigns/${randomUUID()}.${extension}`;
    // specs/0115-categoria-foto-dias-ativos — imagem pequena da categoria (ícone da aba no app).
    case 'menuCategory':
      return `${base}/menu-categories/${randomUUID()}.${extension}`;
    // specs/0133-foto-materia-prima — 1 foto opcional por matéria-prima.
    case 'rawMaterial':
      return `${base}/raw-materials/${randomUUID()}.${extension}`;
    case 'operatorPhoto':
      return `${base}/operators/${randomUUID()}.${extension}`;
    // Pedido explícito do usuário (follow-up) — imagem de uma postagem agendada do Instagram; a
    // API do Instagram busca essa URL pra criar o container de mídia, precisa ser pública (S3).
    case 'instagramPost':
      return `${base}/instagram-posts/${randomUUID()}.${extension}`;
  }
}

/** specs/0249 S04 (REQ-4) — tipos de imagem que ganham miniatura (`thumbs/` ao lado da original): só foto de produto. */
export const THUMBNAIL_KINDS: ReadonlySet<UploadKind> = new Set<UploadKind>(['product']);

/** specs/0249 S04 (REQ-4) — miniatura mora ao lado da original, em `thumbs/` com o mesmo nome
 * (`restaurants/r-1/products/abc.jpg` → `restaurants/r-1/products/thumbs/abc.jpg`). Mesma regra do web
 * (`thumbnailUrl`) e do script de miniaturas das fotos já salvas. */
export function thumbnailKeyFor(key: string): string {
  const slash = key.lastIndexOf('/');
  return `${key.slice(0, slash + 1)}thumbs/${key.slice(slash + 1)}`;
}
