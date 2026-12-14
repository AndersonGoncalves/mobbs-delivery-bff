/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 6 (grupo "Estoque", 3 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Revisão (follow-up, pedido explícito do usuário) — conteúdo mais detalhado, com screenshot
 * extra do formulário de Fornecedor e de "Novo pedido de compra" preenchido, além da aba
 * "Matérias-primas" de Posição de estoque (a listagem original só cobria "Produtos").
 *
 * Uso: npm run seed:help-articles-estoque
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'estoque';
const MODULE_LABEL = 'Estoque';
const MODULE_ORDER = 6;

const ARTICLES = [
  // specs/0244 (bloco I, 12/12/2026) — versão 2 (capturas em v2/estoque, slug público e vídeos 40/41 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-fornecedores`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Fornecedores', linkTo: '/suppliers', title: 'Fornecedores',
    slug: 'fornecedores', videos: helpVideos(41),
    para: 'É o cadastro de quem vende mercadoria e matéria-prima para a loja. O fornecedor é usado no pedido de compra e nas contas a pagar.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Estoque > Fornecedores.', img: 'fornecedores' },
      { t: 'Clique no botão de mais (+). Só o "Nome" é obrigatório. "CNPJ/CPF", "Telefone", "E-mail" e o endereço são opcionais. No endereço, comece pelo "CEP": a rua, o bairro e a cidade vêm sozinhos. Clique em "Salvar".', img: 'fornecedor-novo' },
      { t: 'Para mudar ou apagar, abra o menu de três pontinhos do fornecedor e clique em "Alterar" ou "Excluir".' },
      { t: 'Use a chave da coluna "Ativo" para desativar um fornecedor sem apagar o cadastro.' },
    ],
    avisos: ['Fornecedor com pedido de compra ou conta a pagar não pode ser excluído. Nesse caso, desative.'],
    relacao: ['Estoque > Pedido de compra: as compras do fornecedor.', 'Financeiro > Contas a pagar: as contas do fornecedor.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-pedido-compra`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Pedido de compra', linkTo: '/purchase-orders', title: 'Pedido de compra',
    slug: 'pedido-de-compra', videos: helpVideos(41),
    para: 'Registra o que a loja comprou de um fornecedor. Quando a mercadoria chega, você marca como recebido e a quantidade entra no estoque sozinha.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Estoque > Pedido de compra. Use os filtros de data e de situação ("Abertos", "Recebidos", "Cancelados") e clique em "Pesquisar".', img: 'pedido-compra' },
      { t: 'Clique no botão de mais (+) e escolha o "Fornecedor".' },
      { t: 'Em "Itens", escolha "Matéria-prima" ou "Produto", o item, a "Quantidade" e o "Custo unitário (R$)". Para mais itens, clique em "Adicionar item". Confira o total e clique em "Salvar". O pedido fica "Aberto".', img: 'pedido-compra-novo' },
      { t: 'Quando a mercadoria chegar, abra o menu de três pontinhos do pedido e clique em "Marcar como recebido". A quantidade de cada item soma no estoque.' },
      { t: 'Para conferir, abra Estoque > Posição de estoque: o saldo aumentou, e o "Histórico de movimentações" mostra a entrada do pedido de compra.' },
    ],
    dicas: ['Em "Abrir pedido", dá para ver e corrigir um pedido ainda aberto, por exemplo se o fornecedor mandou menos do que o combinado.'],
    avisos: [
      'Só aparecem os itens com o controle de estoque ligado no cadastro (Cardápio > Produtos ou Matéria-prima).',
      'Pedido recebido não pode mais ser alterado. Para corrigir uma quantidade, use "Ajustar estoque" em Posição de estoque.',
    ],
    relacao: ['Estoque > Fornecedores: o cadastro do fornecedor.', 'Estoque > Posição de estoque: o saldo depois do recebimento.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-posicao-estoque`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Posição de estoque', linkTo: '/stock', title: 'Posição de estoque',
    slug: 'posicao-de-estoque', videos: helpVideos(40),
    para: 'Mostra quanto tem de cada produto e matéria-prima com controle de estoque. Com o controle ligado, cada venda baixa o estoque na hora e o cancelamento devolve.',
    quem: ['Dono e gerente. Só o dono liga ou desliga o controle de estoque nas vendas.'],
    passos: [
      { t: 'Primeiro, ligue o controle: no menu, abra Configurações > Geral e, na seção "Estoque", ligue "Controle de estoque nas vendas".' },
      { t: 'Depois, escolha os produtos que vão ter estoque: em Cardápio > Produtos, abra o menu de três pontinhos do produto e clique em "Alterar". Na aba "Básico", ligue "Controlar estoque deste produto" e preencha o "Estoque atual" e o "Estoque mínimo (alerta)". Clique em "Salvar".' },
      { t: 'No menu, abra Estoque > Posição de estoque. As abas "Produtos" e "Matérias-primas" mostram a "Quantidade" e o "Estoque mínimo" de cada item. Abaixo do mínimo, a linha fica em vermelho.', img: 'posicao-estoque' },
      { t: 'Perdeu, estragou ou chegou mercadoria fora do pedido de compra? Abra o menu de três pontinhos do item e clique em "Ajustar estoque". Escolha o "Tipo" ("Entrada" ou "Saída"), a "Quantidade" e o "Motivo" e clique em "Salvar ajuste".', img: 'estoque-ajuste' },
      { t: 'Em "Histórico de movimentações", aparece cada venda, ajuste e recebimento de compra, com a data e o motivo.', img: 'estoque-historico' },
    ],
    dicas: ['A Home também avisa os itens abaixo do mínimo em "Estoque crítico".', 'Dois cliques na linha também abrem "Ajustar estoque".'],
    avisos: [
      'Sem saldo, a venda é recusada com a mensagem "Estoque insuficiente para concluir a venda", e o item some do app do cliente.',
      'Produto sem "Controlar estoque deste produto" ligado não aparece nesta tela.',
    ],
    relacao: ['Estoque > Pedido de compra: entrada das compras.', 'Configurações > Geral: o controle de estoque nas vendas.'],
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
