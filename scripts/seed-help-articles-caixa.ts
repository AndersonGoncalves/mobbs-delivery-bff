/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 4 (grupo "Caixa", 4 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Revisão (follow-up, pedido explícito do usuário) — "Movimento de caixa" ganhou screenshot real
 * mostrando o dia com movimento (antes mostrava o aviso de "caixa de data anterior aberto", nada
 * representativo) e menciona a abertura automática e o tratamento de venda lançada depois do
 * fechamento (achados reais 06/11/2026, `cash-register.service.ts`). "Repasses Asaas" saiu do menu
 * (specs/0244 T015, REQ-9): o seed apaga o artigo dele do banco (`RETIRED_ARTICLE_IDS`).
 *
 * Uso: npm run seed:help-articles-caixa
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'caixa';
const MODULE_LABEL = 'Caixa';
const MODULE_ORDER = 4;

/** specs/0244 T015 (REQ-9) — artigos de telas que saíram do menu; o seed apaga do banco. */
const RETIRED_ARTICLE_IDS = [`help-retaguarda-${MODULE_KEY}-repasses-asaas`];

const ARTICLES = [
  // specs/0244 (bloco H, 12/12/2026) — versão 2 (capturas em v2/caixa, slug público e vídeos 35, 36, 37 e 38 da specs/0303; 37 em 13/12/2026).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-movimento-caixa`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Movimento de caixa', linkTo: '/cash-register', title: 'Movimento de caixa',
    slug: 'movimento-de-caixa', videos: helpVideos(35, 36, 37),
    para: 'O caixa controla o dinheiro da gaveta durante o turno. As vendas entram sozinhas; você só abre o caixa, lança a sangria e o suprimento e, no fim, fecha conferindo o dinheiro.',
    quem: ['Dono, gerente e financeiro.', 'Só o dono pode reabrir um caixa fechado.'],
    passos: [
      { t: 'No menu, abra Caixa > Movimento de caixa. Sem caixa aberto, clique em "Abrir caixa", digite em "Valor inicial (R$)" o troco que está na gaveta e clique em "Abrir".' },
      { t: '"Resumo Geral de Caixa" mostra o "Saldo atual", as "Entradas (+)" e as "Saídas (-)", a "Abertura", os "Lançamentos manuais", as "Vendas de mesa e balcão", as "Vendas de delivery/retirada" e o total "Por forma de pagamento". "Movimentos do Dia" lista cada lançamento, com data e hora.', img: 'movimento-caixa' },
      { t: '"Suprimento" é colocar dinheiro na gaveta (por exemplo, reforço de troco). "Sangria" é tirar dinheiro da gaveta (por exemplo, para depositar no banco). Clique no botão, digite o "Valor (R$)", a "Observação (opcional)" e clique em "Lançar".', img: 'caixa-sangria' },
      { t: 'As vendas entram sozinhas: o Pix quando o pedido é confirmado, e as outras formas quando o pedido é entregue ou a mesa é fechada. Contas pagas ou recebidas em Financeiro também entram, se "Movimentar o caixa" estiver ligado.' },
      { t: 'No fim do turno, clique em "Fechar caixa". O sistema mostra o "Dinheiro esperado na gaveta": abertura + vendas em dinheiro + suprimentos − sangrias. Pix e cartões não entram na contagem.', img: 'caixa-fechar' },
      { t: 'Conte o dinheiro e digite em "Dinheiro contado na gaveta (R$)". Se bater, "Usar valor esperado" preenche para você. Clique em "Fechar caixa". A "Conferência de fechamento" mostra a diferença; "Imprimir relatório" imprime o papel.' },
      { t: 'Depois de fechar, dá para abrir outro caixa no mesmo dia (outro turno). Os caixas já fechados ficam em "Caixa para conferência", como "Fechado hoje às…".' },
    ],
    dicas: [
      'Os atalhos no alto levam ao PDV, a Pedidos do app e ao Atendimento de mesas.',
      'O caixa pode abrir sozinho no horário de funcionamento e fechar sozinho num horário escolhido: Configurações > Geral, seção "Caixa". O fechamento automático não tem contagem do dinheiro.',
      'Para ver vários dias de caixa, use Relatórios > Movimento de Caixa.',
    ],
    avisos: [
      'Caixa fechado não aceita mais sangria nem suprimento. Só o dono pode usar "Reabrir caixa".',
      'Venda que chega depois do fechamento aparece em "Lançamentos tardios (fora da conferência)", sem mudar a diferença já conferida.',
      'Caixa de um dia anterior ainda aberto: a Home avisa ("Caixa de dd/mm ainda aberto"), as vendas de hoje entram nele e não dá para abrir o de hoje. Clique no aviso (ou escolha o caixa "Pendente de fechamento" em "Caixa para conferência") e feche.',
      'O caixa não tem lançamento de despesa. Despesas vão em Financeiro > Contas a pagar.',
    ],
    relacao: [
      'Configurações > Geral: abertura e fechamento automáticos do caixa.',
      'Financeiro > Contas a pagar e Contas a receber: pagamentos que movimentam o caixa.',
      'Relatórios > Movimento de Caixa: o histórico dos caixas.',
    ],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-repasses-motoboys`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Repasses de Motoboys', linkTo: '/motoboy-payouts', title: 'Repasses de Motoboys',
    slug: 'repasses-de-motoboys', videos: helpVideos(38),
    para: 'Calcula quanto pagar a cada motoboy no período: a soma da taxa de entrega dos pedidos que ele entregou. É só o cálculo; o pagamento você faz por fora.',
    quem: ['Dono, gerente e financeiro.'],
    passos: [
      { t: 'No menu, abra Caixa > Repasses de Motoboys. Em "De" e "Até", escolha o período (começa no mês atual) e clique em "Pesquisar". Em "Motoboy", escolha um ou deixe "Todos".', img: 'repasses-motoboys' },
      { t: '"Total a repassar" é o total do período, e "Totais por motoboy" mostra quanto vai para cada um.' },
      { t: '"Pedidos incluídos" lista cada entrega, com o pedido, a data e o "Repasse" (a taxa de entrega).' },
    ],
    dicas: ['O motoboy é o escolhido no campo "Motoboy" do pedido, em Pedidos do app.'],
    avisos: ['Entrega concluída sem motoboy fica fora da conta e aparece num aviso no alto, com a lista dos pedidos ("Mostrar pedidos").'],
    relacao: ['Pedido > Pedidos do app: onde se escolhe o motoboy.', 'Restaurante > Operadores: cadastro do motoboy (papel "Motoboy").'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-repasses-garcons`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Repasses de Garçons', linkTo: '/waiter-payouts', title: 'Repasses de Garçons',
    slug: 'repasses-de-garcons', videos: helpVideos(38),
    para: 'Calcula quanto pagar a cada garçom no período: a soma da taxa de serviço das mesas que ele atendeu. É só o cálculo; o pagamento você faz por fora.',
    quem: ['Dono, gerente e financeiro.', 'Só o dono e o gerente podem usar "Corrigir".'],
    passos: [
      { t: 'No menu, abra Caixa > Repasses de Garçons. O filtro é igual ao dos motoboys: "De", "Até", "Pesquisar" e "Garçom".', img: 'repasses-garcons' },
      { t: '"Total a repassar" e "Totais por garçom" mostram quanto vai para cada um. "Pedidos incluídos" lista cada mesa fechada, com o "Repasse" (a taxa de serviço).' },
      { t: 'Atendimento fechado sem garçom fica fora da conta e aparece no aviso do alto. Clique em "Corrigir" no pedido, escolha o "Garçom" e clique em "Salvar".' },
    ],
    dicas: ['Mesa fechada sem "Taxa de serviço" entra com repasse de R$ 0,00.'],
    avisos: ['O repasse é só a taxa de serviço, nunca o total consumido na mesa.'],
    relacao: ['Pedido > Atendimento de mesas: onde se escolhe o garçom e a taxa de serviço.', 'Restaurante > Garçons: a lista de garçons.'],
  }),
];

async function main(): Promise<void> {
  const dbUrl = process.env.DB_URL ?? 'mongodb://localhost:27017/mobbs-delivery';
  await mongoose.connect(dbUrl);
  console.log(`Conectado a ${dbUrl.replace(/:\/\/.*@/, '://***:***@')}`);

  // specs/0244 T015 (REQ-9) — "Repasses Asaas" saiu do menu (RETIRED_PATHS em nav-items.tsx): apaga o artigo do banco.
  const removed = await HelpArticleModel.deleteMany({ _id: { $in: RETIRED_ARTICLE_IDS } });
  console.log(`  removidos: ${removed.deletedCount} artigo(s) aposentado(s) (${RETIRED_ARTICLE_IDS.join(', ')})`);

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
