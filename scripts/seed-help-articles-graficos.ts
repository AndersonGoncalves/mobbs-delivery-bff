/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 8 (grupo "Gráficos", 2 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-graficos
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'graficos';
const MODULE_LABEL = 'Gráficos';
const MODULE_ORDER = 8;

const ARTICLES = [
  // specs/0244 (bloco M, 12/12/2026) — versão 2 (capturas em v2/graficos, slug público e vídeo 53 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-grafico-pedidos`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Pedidos', linkTo: '/charts/orders', title: 'Gráfico de pedidos',
    slug: 'grafico-de-pedidos', videos: helpVideos(53),
    para: 'Mostra os produtos mais vendidos, a participação de cada categoria e de cada canal no faturamento, e os pedidos por dia da semana.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Gráficos > Pedidos.', img: 'grafico-pedidos' },
      { t: 'Clique em "Filtros". Use os atalhos "Hoje", "Última semana" e "Último mês", ou as datas "De" e "Até", marque os status e clique em "Pesquisar".' },
      { t: 'Em "Produtos mais vendidos", alterne entre "Quantidade" e "Faturamento", e entre "Top 10" e "Top 20".' },
      { t: 'Mais abaixo: "Participação por categoria (faturamento)", "Participação por canal (faturamento)" e "Pedidos e clientes por dia da semana".' },
    ],
    dicas: ['Os dias mais fortes ajudam a planejar as compras e a escala da equipe.'],
    avisos: ['Por padrão, entram só os pedidos que passaram pela cozinha (Em preparo, Saiu para entrega e Entregue).'],
    relacao: ['Gráficos > Faturamento: o faturamento e o lucro estimado.', 'Relatórios > Pedidos: a lista em PDF.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-grafico-faturamento`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Faturamento', linkTo: '/charts/revenue', title: 'Gráfico de faturamento',
    slug: 'grafico-de-faturamento', videos: helpVideos(53),
    para: 'Mostra o faturamento e o lucro estimado ao longo do tempo, por meio de pagamento, por canal e por tipo de pedido, e os dias e horários de pico.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Gráficos > Faturamento.', img: 'grafico-faturamento' },
      { t: 'Clique em "Filtros". Escolha o período, agrupe por "Dia", "Semana" ou "Mês" e ligue "Comparar com o período anterior" para ver se a loja cresceu. Clique em "Pesquisar".' },
      { t: 'O gráfico principal mostra o faturamento e o "Lucro estimado". Abaixo, "Evolução por meio de pagamento", "Formas de pagamento", "Distribuição por canal" e "Distribuição por tipo de pedido".' },
      { t: 'No fim, "Dias e horários de pico" mostra quando a loja mais vende.' },
    ],
    dicas: ['Use os dias e horários de pico para montar a escala da cozinha, dos garçons e dos motoboys.'],
    avisos: ['O lucro estimado usa o "Custo do item" cadastrado em cada produto. Produto sem custo conta como custo zero.'],
    relacao: ['Cardápio > Produtos: onde fica o custo do item.', 'Gráficos > Pedidos: os produtos mais vendidos.'],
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
