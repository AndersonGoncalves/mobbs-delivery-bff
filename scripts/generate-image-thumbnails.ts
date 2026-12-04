/**
 * specs/0249 S04 (REQ-4) — gera a miniatura (`thumbs/<mesmo nome>`, até 200 px) das fotos JÁ SALVAS no bucket:
 * imagens gerais do app (`app-imagens/`) e fotos de produto dos restaurantes (`restaurants/<id>/products/`).
 * Fotos de clientes finais e outros prefixos ficam de fora (`planThumbnails`).
 *
 * Segurança:
 * - padrão é SIMULAÇÃO: só lista o que seria criado; grava apenas com `--apply`;
 * - só CRIA arquivos novos em `thumbs/` — nunca altera nem apaga a foto original; o PUT usa `If-None-Match: *`,
 *   então uma miniatura que já existir nunca é sobrescrita;
 * - lê do arquivo de env só `S3_BUCKET_NAME` e `AWS_REGION` (nenhum segredo é impresso); credenciais vêm da cadeia
 *   padrão da AWS (`~/.aws/credentials`/variáveis de ambiente).
 *
 * Uso:
 *   npx ts-node --transpile-only scripts/generate-image-thumbnails.ts --env .envs/.env.hml           # simulação
 *   npx ts-node --transpile-only scripts/generate-image-thumbnails.ts --env .envs/.env.hml --apply   # grava
 */
import { readFileSync } from 'fs';
import { parse } from 'dotenv';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';

import { planThumbnails } from '../src/modules/uploads/domain/thumbnail-candidates';

const THUMBNAIL_MAX_DIMENSION = 200;
const PREFIXES = ['app-imagens/', 'restaurants/'];

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function listKeys(client: S3Client, bucket: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: continuationToken }));
    for (const object of page.Contents ?? []) if (object.Key) keys.push(object.Key);
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);
  return keys;
}

async function createThumbnail(client: S3Client, bucket: string, key: string, thumbnailKey: string): Promise<number> {
  const original = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const bytes = Buffer.from(await original.Body!.transformToByteArray());
  const image = sharp(bytes).rotate().resize({ width: THUMBNAIL_MAX_DIMENSION, height: THUMBNAIL_MAX_DIMENSION, fit: 'inside', withoutEnlargement: true });
  const extension = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
  const output =
    extension === 'png' ? await image.png().toBuffer() : extension === 'webp' ? await image.webp({ quality: 80 }).toBuffer() : await image.jpeg({ quality: 80 }).toBuffer();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: thumbnailKey,
      Body: output,
      ContentType: original.ContentType,
      CacheControl: original.CacheControl,
      IfNoneMatch: '*',
    }),
  );
  return output.length;
}

async function main(): Promise<void> {
  const envFile = argValue('--env');
  if (!envFile) throw new Error('Informe o arquivo de env: --env .envs/.env.hml');
  const apply = process.argv.includes('--apply');
  const env = parse(readFileSync(envFile));
  const bucket = env.S3_BUCKET_NAME;
  const region = env.AWS_REGION || 'us-east-1';
  if (!bucket) throw new Error(`S3_BUCKET_NAME ausente em ${envFile}`);

  const client = new S3Client({ region });
  const keys = (await Promise.all(PREFIXES.map((prefix) => listKeys(client, bucket, prefix)))).flat();
  const { toCreate, alreadyHaveThumbnail } = planThumbnails(keys);
  const general = toCreate.filter((candidate) => candidate.key.startsWith('app-imagens/')).length;

  console.log(`Bucket ${bucket} (${region}) — ${apply ? 'GRAVANDO' : 'SIMULAÇÃO (nada é gravado; use --apply)'}`);
  console.log(`Objetos listados: ${keys.length}. Já têm miniatura: ${alreadyHaveThumbnail}.`);
  console.log(`Miniaturas a criar: ${toCreate.length} (imagens gerais: ${general}; fotos de produto dos restaurantes: ${toCreate.length - general}).`);

  if (!apply) {
    for (const candidate of toCreate) console.log(`  ${candidate.key} -> ${candidate.thumbnailKey}`);
    return;
  }

  let created = 0;
  let failed = 0;
  for (const candidate of toCreate) {
    try {
      const size = await createThumbnail(client, bucket, candidate.key, candidate.thumbnailKey);
      created++;
      console.log(`  ok ${candidate.thumbnailKey} (${Math.round(size / 1024)} KB)`);
    } catch (error) {
      failed++;
      console.warn(`  falhou ${candidate.key}: ${(error as Error).name} ${(error as Error).message}`);
    }
  }
  console.log(`Criadas: ${created}. Falhas: ${failed}.`);
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
