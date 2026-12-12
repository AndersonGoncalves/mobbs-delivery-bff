/**
 * specs/0244 — formato v2 dos artigos da retaguarda (REQ-2): "Para que serve", "Quem pode usar", passo a passo com a
 * captura real de hml (REQ-4), "Dicas", "Avisos e erros comuns" e "Outras telas". Viram passos do `HelpArticle` (sem
 * mudar o modelo); as imagens ficam em `platform/help/retaguarda/v2/<grupo>/` (REQ-8), sem sobrescrever as antigas.
 */
import type { HelpArticleStep, HelpArticleVideo, NewHelpArticle } from '../src/modules/help/domain/help-article';

const IMAGE_BASE_V2 = 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/platform/help/retaguarda/v2';

export interface HelpArticleV2Input {
  /** `_id` determinístico do artigo (o mesmo da versão antiga, para o seed substituir em vez de duplicar). */
  id: string;
  moduleKey: string;
  moduleLabel: string;
  moduleOrder: number;
  itemOrder: number;
  itemLabel: string;
  linkTo: string;
  title: string;
  /** REQ-11 — endereço curto do artigo público (`/ajuda/<slug>`). */
  slug: string;
  videos?: HelpArticleVideo[];
  para: string;
  quem: string[];
  /** Passo a passo; `img` = nome do arquivo (sem .png) em `v2/<moduleKey>/`. */
  passos: { t: string; img?: string }[];
  dicas?: string[];
  avisos?: string[];
  relacao?: string[];
}

const list = (title: string, items: string[]) => `${title}\n${items.map((item) => `• ${item}`).join('\n')}`;

export function articleV2(input: HelpArticleV2Input): NewHelpArticle & { _id: string } {
  const imageBase = `${IMAGE_BASE_V2}/${input.moduleKey}`;
  const steps: HelpArticleStep[] = [
    { text: `Para que serve\n${input.para}` },
    { text: list('Quem pode usar', input.quem) },
    ...input.passos.map(({ t, img }) => (img ? { text: t, imageUrl: `${imageBase}/${img}.png` } : { text: t })),
  ];
  if (input.dicas?.length) steps.push({ text: list('Dicas', input.dicas) });
  if (input.avisos?.length) steps.push({ text: list('Avisos e erros comuns', input.avisos) });
  if (input.relacao?.length) steps.push({ text: list('Outras telas', input.relacao) });
  return {
    _id: input.id,
    audience: 'retaguarda',
    moduleKey: input.moduleKey,
    moduleLabel: input.moduleLabel,
    moduleOrder: input.moduleOrder,
    itemLabel: input.itemLabel,
    itemOrder: input.itemOrder,
    linkTo: input.linkTo,
    title: input.title,
    slug: input.slug,
    videos: input.videos ?? [],
    steps,
  };
}

/**
 * specs/0244 (pedido do usuário, 12/12/2026) — o menu "Central de Ajuda" abre a Central pública, então todo artigo
 * precisa de endereço curto, mesmo os que ainda não foram refeitos na v2: `<grupo>-<item>` (ex.
 * `cardapio-produtos`), único porque o item é único dentro do grupo. Ao refazer o artigo na v2 ele ganha um slug
 * próprio, mais curto.
 */
export function legacySlug(moduleKey: string, itemLabel: string): string {
  const item = itemLabel
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${moduleKey}-${item}`;
}
