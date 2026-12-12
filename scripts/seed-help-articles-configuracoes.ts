/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 12 (grupo "Configurações", 2 itens, última fase
 * planejada — ver "Fases sugeridas" em spec.md). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-configuracoes
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import type { NewHelpArticle } from '../src/modules/help/domain/help-article';
import { articleV2, legacySlug } from './help-article-v2';
import { helpVideos } from './help-videos';

const IMAGE_BASE = 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/platform/help/retaguarda/configuracoes';

const MODULE_KEY = 'configuracoes';
const MODULE_LABEL = 'Configurações';
const MODULE_ORDER = 12;

function article(itemOrder: number, itemLabel: string, linkTo: string, imageKey: string, steps: string[]): NewHelpArticle & { _id: string } {
  return {
    _id: `help-retaguarda-${MODULE_KEY}-${imageKey}`,
    audience: 'retaguarda',
    moduleKey: MODULE_KEY,
    moduleLabel: MODULE_LABEL,
    moduleOrder: MODULE_ORDER,
    itemLabel,
    itemOrder,
    linkTo,
    title: itemLabel,
    slug: legacySlug(MODULE_KEY, itemLabel),
    steps: steps.map((text, index) => (index === 1 ? { text, imageUrl: `${IMAGE_BASE}/${imageKey}.png` } : { text })),
  };
}

const ARTICLES = [
  // specs/0244 — versão 2 (texto simples, capturas reais de hml em v2/configuracoes, slug público e vídeo da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-geral`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Geral', linkTo: '/settings/general', title: 'Configurações gerais',
    slug: 'configuracoes-gerais', videos: helpVideos(5),
    para: 'Reúne os ajustes do dia a dia da loja: controle de estoque, abertura e fechamento do caixa, pedido mínimo, cancelamento pelo cliente, bloqueio de clientes, limite de consumo por mesa e dias com música ao vivo.',
    quem: ['Dono e gerente.', 'Ligar ou desligar o controle de estoque: só o dono, ou o gerente com "Acesso total".'],
    passos: [
      { t: 'No menu, abra Configurações > Geral. Não existe botão "Salvar": cada campo salva sozinho e aparece o aviso verde "Salvo" no alto.', img: 'geral-topo' },
      { t: 'Em "Estoque", ligue "Controle de estoque nas vendas" para cada venda baixar o estoque dos itens marcados para movimentar estoque. Sem saldo, o pedido é recusado e o item some do app.', img: 'geral-estoque' },
      { t: 'Em "Caixa", escolha se o caixa abre sozinho ("Abrir automaticamente", segue o horário de funcionamento) ou manualmente. Faça o mesmo para o fechamento.', img: 'geral-caixa' },
      { t: 'Escolhendo "Fechar automaticamente", aparece o campo "Horário do fechamento automático". Preencha a hora em que o caixa do dia deve fechar.', img: 'geral-caixa-menu' },
      { t: 'Em "Pedido mínimo", digite o valor mínimo para o cliente fechar o pedido no app. Deixe 0 para não ter mínimo. O valor salva quando você sai do campo.', img: 'geral-pedido-minimo' },
      { t: 'Em "Cancelamento pelo cliente", ligue a chave para o cliente poder cancelar pelo app enquanto o pedido está "Aguardando confirmação".', img: 'geral-cancelamento' },
      { t: 'Em "Bloqueio de clientes", ligue a chave para poder bloquear clientes. Cliente bloqueado não consegue finalizar pedido.', img: 'geral-bloqueio' },
      { t: 'Em "Limite de consumo por mesa", digite o valor máximo em aberto por mesa. Ao chegar nele, a mesa fica destacada e não aceita novos itens até um pagamento parcial. "Remover limite" tira o limite.', img: 'geral-limite-mesa' },
      { t: 'Em "Dias com música ao vivo", marque os dias com música. Só nesses dias aparece a opção "Couvert" no atendimento de mesas.', img: 'geral-musica' },
    ],
    dicas: [
      'O limite de consumo vale para todas as mesas. Deixe vazio para não ter limite.',
      'Quem é bloqueado é escolhido em Pedido > Bloquear cliente. Aqui só se liga a função.',
      'O caixa automático abre no horário de funcionamento. Cada dia tem o seu caixa.',
    ],
    avisos: [
      '"Só o dono pode ligar ou desligar o controle de estoque.": peça ao dono ou ao gerente com "Acesso total".',
      '"Não foi possível carregar os dados do restaurante.": atualize a página.',
    ],
    relacao: [
      'Estoque > Posição de estoque: o saldo de cada item.',
      'Caixa > Movimento de caixa: abrir e fechar o caixa na mão.',
      'Pedido > Bloquear cliente: escolher quem fica bloqueado.',
      'Pedido > Atendimento de mesas: onde o limite e o couvert aparecem.',
    ],
  }),
  article(2, 'Alarme de pedidos', '/settings/order-alarm', 'alarme-pedidos', [
    'Abra Configurações > Alarme de pedidos.',
    'Ligue "Tocar alarme quando chegar pedido", escolha o som e ajuste o volume — um pedido novo do app (delivery/retirada) aguardando confirmação toca esse alarme em qualquer página da retaguarda, enquanto ela estiver aberta.',
    'Ligue "Repetir enquanto houver pedido aguardando confirmação" pra o alarme não parar sozinho até alguém confirmar o pedido — útil pra não deixar um pedido esquecido.',
    'Essa preferência vale só para este navegador/computador (não é salva no servidor) — em outro computador, configure de novo; e o navegador só libera o som depois de alguém tocar em qualquer lugar da página (proteção padrão contra autoplay).',
  ]),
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
