import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { environment } from '../../../shared/config/environment';
import { s3Client } from '../../../shared/storage/s3-client';
import { THUMBNAIL_KINDS, thumbnailKeyFor, type UploadKind } from '../domain/build-upload-key';

export interface PresignedUpload {
  uploadUrl: string;
  publicUrl: string;
  /** specs/0249 S04 — só para `product`: URL assinada da miniatura (`thumbs/<mesmo nome>`), derivada da chave
   * gerada aqui — o navegador nunca escolhe a chave, então não sai do prefixo do restaurante. */
  thumbnailUploadUrl?: string;
}

async function sign(key: string): Promise<string> {
  return getSignedUrl(s3Client, new PutObjectCommand({ Bucket: environment.s3.bucket, Key: key }), { expiresIn: 300 });
}

export async function presignUpload(kind: UploadKind, key: string): Promise<PresignedUpload> {
  const uploadUrl = await sign(key);
  const publicUrl = `https://${environment.s3.bucket}.s3.${environment.s3.region}.amazonaws.com/${key}`;
  if (!THUMBNAIL_KINDS.has(kind)) return { uploadUrl, publicUrl };
  return { uploadUrl, publicUrl, thumbnailUploadUrl: await sign(thumbnailKeyFor(key)) };
}
