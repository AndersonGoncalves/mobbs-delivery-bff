/**
 * specs/0244 REQ-15 / specs/0303 — lista única dos vídeos "como fazer" já aprovados e publicados no S3
 * (`mobbs-delivery-images/platform/help/videos/`, o mesmo bucket em hml e produção). Os seeds dos artigos citam o
 * vídeo pelo número; o título e o endereço ficam só aqui. Só entra vídeo aprovado no check da specs/0303.
 */
import type { HelpArticleVideo } from '../src/modules/help/domain/help-article';

const VIDEO_BASE = 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/platform/help/videos';

export const HELP_VIDEOS: Record<number, HelpArticleVideo> = {
  1: { number: 1, title: 'Como criar minha conta grátis?', url: `${VIDEO_BASE}/01-como-criar-minha-conta-gratis.mp4` },
  2: { number: 2, title: 'Como abrir minha loja pela primeira vez?', url: `${VIDEO_BASE}/02-como-abrir-minha-loja-pela-primeira-vez.mp4` },
  3: {
    number: 3,
    title: 'Como alterar o perfil, o endereço e o horário da loja?',
    url: `${VIDEO_BASE}/03-como-alterar-o-perfil-o-endereco-e-o-horario-da-loja.mp4`,
  },
  4: {
    number: 4,
    title: 'Como cadastrar meus funcionários (gerente, caixa, garçom, motoboy)?',
    url: `${VIDEO_BASE}/04-como-cadastrar-meus-funcionarios.mp4`,
  },
  5: {
    number: 5,
    title: 'Onde ficam as configurações gerais (pedido mínimo, cancelamento, mesas)?',
    url: `${VIDEO_BASE}/05-onde-ficam-as-configuracoes-gerais.mp4`,
  },
};

/** Vídeos de um artigo, na ordem dada; número sem vídeo publicado é erro (o seed não roda pela metade). */
export function helpVideos(...numbers: number[]): HelpArticleVideo[] {
  return numbers.map((number) => {
    const video = HELP_VIDEOS[number];
    if (!video) throw new Error(`Vídeo ${number} ainda não está publicado em HELP_VIDEOS (specs/0303).`);
    return video;
  });
}
