/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 5 (grupo "Financeiro", 3 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Revisão (follow-up, pedido explícito do usuário) — "Contas a pagar"/"Contas a receber" ganham
 * screenshot do diálogo de liquidação ("Marcar como pago"/"Marcar como recebido"), não só da
 * listagem.
 *
 * Uso: npm run seed:help-articles-financeiro
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'financeiro';
const MODULE_LABEL = 'Financeiro';
const MODULE_ORDER = 5;

const ARTICLES = [
  // specs/0244 (bloco H, 12/12/2026) — versão 2 (capturas em v2/financeiro, slug público e vídeo 39 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-contas-pagar`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Contas a pagar', linkTo: '/accounts-payable', title: 'Contas a pagar',
    slug: 'contas-a-pagar', videos: helpVideos(39),
    para: 'É onde ficam as despesas da loja, como luz, aluguel e fornecedor, com o vencimento de cada uma e o que já foi pago.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Financeiro > Contas a pagar. A lista já abre com as contas que vencem neste mês. Use os filtros ("Este mês", "Mês passado", "Próximos 30 dias", as datas de vencimento e a "Situação") e clique em "Pesquisar".', img: 'contas-pagar' },
      { t: 'Clique no botão de mais (+). Preencha a "Descrição", o "Fornecedor (opcional)", a "Emissão", o "Vencimento" e o "Valor (R$)" e clique em "Salvar". A conta entra "Em aberto".', img: 'conta-pagar-nova' },
      { t: 'Quando pagar, abra o menu de três pontinhos da conta e clique em "Marcar como pago". Confira o "Valor pago (R$)" (dá para ajustar se pagou com desconto ou juros).' },
      { t: '"Movimentar o caixa" já vem ligado: a saída entra no caixa aberto. Escolha a "Forma de pagamento" e clique em "Marcar como pago". Desligue só se esse pagamento não saiu do caixa da loja.' },
    ],
    dicas: ['O fornecedor vem do cadastro em Estoque > Fornecedores.', 'O menu de três pontinhos também tem "Alterar" e "Excluir".'],
    avisos: [
      'Conta paga não pode ser alterada: o menu de três pontinhos só aparece nas contas em aberto.',
      'Não existe conta recorrente. Lance uma conta para cada mês.',
      '"Movimentar o caixa" só lança a saída se houver caixa aberto.',
    ],
    relacao: ['Caixa > Movimento de caixa: onde a saída aparece.', 'Relatórios > Contas a Pagar: o relatório das contas.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-contas-receber`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Contas a receber', linkTo: '/accounts-receivable', title: 'Contas a receber',
    slug: 'contas-a-receber', videos: helpVideos(39),
    para: 'É onde ficam os valores que a loja tem para receber, por exemplo uma venda fiado, com o vencimento de cada um.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Financeiro > Contas a receber. Os filtros são os mesmos de Contas a pagar.', img: 'contas-receber' },
      { t: 'Clique no botão de mais (+). Preencha a "Descrição", o "Cliente (opcional)", a "Emissão", o "Vencimento" e o "Valor (R$)" e clique em "Salvar".' },
      { t: 'Quando receber, abra o menu de três pontinhos e clique em "Marcar como recebido". Confira o "Valor recebido (R$)". Com "Movimentar o caixa" ligado, escolha a "Forma de pagamento": a entrada vai para o caixa aberto.' },
    ],
    dicas: ['Desligue "Movimentar o caixa" se o dinheiro não entrou no caixa da loja (por exemplo, caiu direto na conta do banco).'],
    avisos: ['Conta recebida não pode ser alterada.', 'Não existe conta recorrente. Lance uma conta para cada mês.'],
    relacao: ['Caixa > Movimento de caixa: onde a entrada aparece.', 'Pedido > Clientes: o cadastro dos clientes.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-planos-assinatura`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Planos e assinatura', linkTo: '/plans', title: 'Planos e assinatura',
    slug: 'planos-e-assinatura', videos: helpVideos(54),
    para: 'Mostra a faixa do plano da loja (Gratuito, Pro ou Premium), que muda sozinha conforme o faturamento do mês, e onde pagar a assinatura.',
    quem: ['Dono e gerente. Só o dono contrata o plano anual.'],
    passos: [
      { t: 'Na Home, o card "Faturamento do mês" mostra quanto a loja faturou no mês e quanto falta para o limite da faixa.', img: 'faturamento-do-mes' },
      { t: 'No menu, abra Financeiro > Planos e assinatura. Os cards mostram o Gratuito, o Pro, o Premium e o Anual. O selo "Plano atual" marca a faixa da loja.', img: 'planos-assinatura' },
      { t: 'Não há botão para escolher Pro ou Premium: a faixa é calculada pelo faturamento do mês.' },
      { t: 'Nos planos pagos, o card do plano atual tem o botão "Ver faturas da assinatura", com o Pix para pagar. No plano grátis, o botão é "Adquira um plano".' },
      { t: 'O plano anual sai mais barato, com preço fixo até o aniversário da adesão. Para contratar, clique em "Preencher dados do pagador" e depois em "Contratar anual".' },
    ],
    avisos: ['O Pix da fatura vence em 5 dias.'],
    relacao: ['Home: o card "Faturamento do mês".'],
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
