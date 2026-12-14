/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 7 (grupo "Relatórios", 4 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-relatorios
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'relatorios';
const MODULE_LABEL = 'Relatórios';
const MODULE_ORDER = 7;

const ARTICLES = [
  // specs/0244 (bloco M, 12/12/2026) — versão 2 (capturas em v2/relatorios, slug público e vídeos 52/43 da specs/0303),
  // mais os dois relatórios que não tinham artigo (Notas Fiscais e Auditoria).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-relatorio-pedidos`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Pedidos', linkTo: '/reports/orders', title: 'Relatório de pedidos',
    slug: 'relatorio-de-pedidos', videos: helpVideos(52),
    para: 'Lista os pedidos do período, com o total separado por forma de pagamento.',
    quem: ['Dono, gerente e caixa.'],
    passos: [
      { t: 'No menu, abra Relatórios > Pedidos.', img: 'relatorio-pedidos' },
      { t: 'Clique em "Filtros". Escolha o período pelos atalhos "Hoje", "Ontem", "7 dias" e "Mês", ou pelas datas "De" e "Até". Dá para filtrar por "Status", "Tipo" e "Pedido ou cliente". Clique em "Pesquisar".' },
      { t: 'O relatório sai em PDF, na própria tela, para abrir, baixar e imprimir.' },
    ],
    avisos: ['Pedidos cancelados aparecem na lista, mas ficam fora do total.'],
    relacao: ['Gráficos > Pedidos: os produtos mais vendidos.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-relatorio-movimento-caixa`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Movimento de Caixa', linkTo: '/reports/cash-movements', title: 'Relatório de movimento de caixa',
    slug: 'relatorio-de-movimento-de-caixa', videos: helpVideos(52),
    para: 'Mostra as entradas e saídas de caixa de vários dias, com o saldo do período.',
    quem: ['Dono, gerente e caixa.'],
    passos: [
      { t: 'No menu, abra Relatórios > Movimento de Caixa.', img: 'relatorio-movimento-caixa' },
      { t: 'Clique em "Filtros". Marque "Entrada" e/ou "Saída", escolha o período e, se quiser, uma palavra da "Descrição". Ligue "Mostrar os movimentos de cada caixa" para ver cada lançamento. Clique em "Pesquisar".' },
      { t: 'O relatório sai em PDF, na própria tela, para abrir, baixar e imprimir.' },
    ],
    relacao: ['Caixa > Movimento de caixa: o caixa do dia.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-relatorio-contas-pagar`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Contas a Pagar', linkTo: '/reports/accounts-payable', title: 'Relatório de contas a pagar',
    slug: 'relatorio-de-contas-a-pagar', videos: helpVideos(52),
    para: 'Lista as contas a pagar de um período, com o total por situação e o valor efetivamente pago.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Relatórios > Contas a Pagar.', img: 'relatorio-contas-pagar' },
      { t: 'Clique em "Filtros". Marque o "Status" ("Em aberto", "Pago", "Cancelado"), escolha o vencimento ("Vencimento de" e "Vencimento até") e, se quiser, a "Descrição ou fornecedor". Clique em "Pesquisar".' },
      { t: 'O relatório sai em PDF, na própria tela, para abrir, baixar e imprimir.' },
    ],
    relacao: ['Financeiro > Contas a pagar: onde as contas são lançadas.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-relatorio-contas-receber`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: 'Contas a Receber', linkTo: '/reports/accounts-receivable', title: 'Relatório de contas a receber',
    slug: 'relatorio-de-contas-a-receber', videos: helpVideos(52),
    para: 'Lista as contas a receber de um período, com o total por situação e o valor efetivamente recebido.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Relatórios > Contas a Receber.' },
      { t: 'Clique em "Filtros". Marque o "Status", escolha o vencimento ("Vencimento de" e "Vencimento até") e, se quiser, a "Descrição ou cliente". Clique em "Pesquisar".' },
      { t: 'O relatório sai em PDF, na própria tela, para abrir, baixar e imprimir.' },
    ],
    relacao: ['Financeiro > Contas a receber: onde as contas são lançadas.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-relatorio-notas-fiscais`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 5, itemLabel: 'Notas Fiscais', linkTo: '/reports/fiscal', title: 'Relatório de notas fiscais',
    slug: 'relatorio-de-notas-fiscais', videos: helpVideos(43),
    para: 'Lista as notas fiscais (NFC-e) do período, com a situação de cada uma e o total emitido.',
    quem: ['Dono e gerente. O item só aparece no menu com a integração fiscal conectada.'],
    passos: [
      { t: 'No menu, abra Relatórios > Notas Fiscais. O relatório abre com o mês atual.' },
      { t: 'Clique em "Filtros", escolha as datas "De" e "Até" e clique em "Pesquisar". Ligue "Mostrar itens dos pedidos" para ver os itens de cada nota.' },
      { t: 'Cada nota mostra a situação (emitida, emitindo, rejeitada ou cancelada), a data, o número e a série, o canal, o pagamento e a chave de acesso. Nota rejeitada mostra o motivo.' },
      { t: 'O relatório sai em PDF, na própria tela, para abrir, baixar e imprimir.' },
    ],
    avisos: ['O total do relatório soma só as notas emitidas.'],
    relacao: ['Integrações > Fiscal: a configuração da emissão.', 'Pedido > Atendimento de mesas (aba "Fechados") e Pedidos do app (aba "Entregues"): emitir, reimprimir e cancelar a nota.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-auditoria`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 6, itemLabel: 'Auditoria', linkTo: '/reports/activity', title: 'Auditoria',
    slug: 'auditoria', videos: helpVideos(52),
    para: 'Mostra quem fez o quê na retaguarda: configurações, operadores, pedidos, caixa, cardápio, marketing e financeiro.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Relatórios > Auditoria.', img: 'auditoria' },
      { t: 'Em "Filtros", escolha as datas "De" e "Até", o "Operador" e a "Área" e clique em "Pesquisar".' },
      { t: 'Cada registro mostra o que foi feito, quando e por quem. Nas alterações, aparece o valor de antes e o de depois.' },
    ],
    avisos: ['Os registros não podem ser alterados nem apagados e ficam guardados por 2 meses.'],
    relacao: ['Restaurante > Operadores: quem tem acesso à retaguarda.'],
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
