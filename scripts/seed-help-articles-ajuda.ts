/**
 * specs/0244 (bloco M, 12/12/2026) — grupo "Ajuda" (Suporte, Treinamento, Sugestões), as três telas do menu que ainda
 * não tinham artigo (inventário do T001). Formato v2 (capturas em v2/ajuda, slug público) com o vídeo 55 da
 * specs/0303. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-ajuda
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'ajuda';
const MODULE_LABEL = 'Ajuda';
const MODULE_ORDER = 13;
const BASE = { moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER };

const ARTICLES = [
  articleV2({
    ...BASE,
    id: `help-retaguarda-${MODULE_KEY}-suporte`,
    itemOrder: 1, itemLabel: 'Suporte', linkTo: '/help/support', title: 'Suporte',
    slug: 'suporte', videos: helpVideos(55),
    para: 'Mostra os contatos da equipe BsDelivery, por assunto, com o horário de atendimento.',
    quem: ['Todos os operadores, menos o motoboy.'],
    passos: [
      { t: 'No menu, abra Ajuda > Suporte. Cada assunto (por exemplo, suporte técnico, comercial e financeiro) tem o telefone e o e-mail.', img: 'suporte' },
      { t: 'Clique em "Chamar no WhatsApp" para abrir a conversa com a equipe, ou em "Enviar e-mail".' },
      // specs/0309 REQ-18.
      { t: 'Se o seu suporte é feito pelo revendedor que vendeu o sistema, o primeiro cartão se chama "Seu suporte" e mostra o WhatsApp e o horário dele. Comercial e Financeiro continuam com a BsDelivery, e o link "Falar com a BsDelivery" abre a conversa direto com a plataforma.' },
    ],
    dicas: ['Antes de chamar, procure o assunto na Central de Ajuda (Ajuda > Central de Ajuda): ela tem um artigo para cada tela, muitos com vídeo.'],
    relacao: ['Ajuda > Treinamento: a montagem do cardápio pela nossa equipe.', 'Ajuda > Sugestões: ideias para melhorar o sistema.'],
  }),
  articleV2({
    ...BASE,
    id: `help-retaguarda-${MODULE_KEY}-treinamento`,
    itemOrder: 2, itemLabel: 'Treinamento', linkTo: '/help/training', title: 'Treinamento e montagem de cardápio',
    slug: 'treinamento', videos: helpVideos(55),
    para: 'Apresenta o serviço pago em que a nossa equipe monta o cardápio da loja e treina a equipe.',
    quem: ['Todos os operadores, menos o motoboy.'],
    passos: [
      { t: 'No menu, abra Ajuda > Treinamento. O card mostra o que está incluído e o valor.', img: 'treinamento' },
      { t: 'Para contratar, clique em "Chamar no WhatsApp para começar" e combine o atendimento com a nossa equipe.' },
    ],
    relacao: ['Ajuda > Suporte: os outros contatos.'],
  }),
  articleV2({
    ...BASE,
    id: `help-retaguarda-${MODULE_KEY}-sugestoes`,
    itemOrder: 3, itemLabel: 'Sugestões', linkTo: '/help/suggestions', title: 'Sugestões',
    slug: 'sugestoes', videos: helpVideos(55),
    para: 'Envia uma ideia para melhorar o sistema e acompanha a resposta da nossa equipe.',
    quem: ['Todos os operadores, menos o motoboy.'],
    passos: [
      { t: 'No menu, abra Ajuda > Sugestões. Em "Envie sua sugestão", preencha o "Título" e a "Descrição" e clique em "Enviar sugestão".', img: 'sugestoes' },
      { t: 'A sugestão aparece na lista com o status: "Recebida", "Em análise", "Em desenvolvimento", "Implementada" ou "Não será implementada". Use "Filtrar por status" para achar uma.' },
      { t: 'Em "Ver detalhes e respostas", acompanhe a resposta da nossa equipe.' },
    ],
    avisos: ['Só a sua loja e a equipe da plataforma veem as suas sugestões.'],
    relacao: ['Ajuda > Suporte: para um problema que precisa de ajuda agora.'],
  }),
];

async function main(): Promise<void> {
  const dbUrl = process.env.DB_URL ?? 'mongodb://localhost:27017/mobbs-delivery';
  await mongoose.connect(dbUrl);
  console.log(`Conectado a ${dbUrl.replace(/:\/\/.*@/, '://***:***@')}`);

  for (const { _id, ...input } of ARTICLES) {
    await HelpArticleModel.findByIdAndUpdate(_id, { $set: input }, { upsert: true, setDefaultsOnInsert: true });
    console.log(`  ok: ${input.itemLabel}`);
  }

  console.log(`\n${ARTICLES.length} artigos aplicados (audience=retaguarda, moduleKey=${MODULE_KEY}).`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Falha ao aplicar os artigos de ajuda:', error);
  process.exitCode = 1;
});
