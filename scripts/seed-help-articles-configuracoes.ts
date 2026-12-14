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
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'configuracoes';
const MODULE_LABEL = 'Configurações';
const MODULE_ORDER = 12;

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
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-alarme-pedidos`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Alarme de pedidos', linkTo: '/settings/order-alarm', title: 'Alarme de pedido novo',
    slug: 'alarme-de-pedidos', videos: helpVideos(22),
    para: 'Toca um som quando chega um pedido novo do app (delivery ou retirada) esperando confirmação, em qualquer página da retaguarda. Assim ninguém deixa um pedido parado.',
    quem: ['Dono, gerente e financeiro.'],
    passos: [
      { t: 'No menu, abra Configurações > Alarme de pedidos. Não existe botão "Salvar": cada ajuste vale na hora.', img: 'alarme-pedidos' },
      { t: 'Ligue "Tocar alarme quando chegar pedido".' },
      { t: 'Em "Som do alarme", escolha entre Sino, Campainha, Alerta rápido, Sirene e Acorde suave. Ajuste o "Volume" e toque em "Testar som" para ouvir.' },
      { t: 'Ligue "Repetir enquanto houver pedido aguardando confirmação" para o som continuar até alguém confirmar o pedido. Desligado, ele toca uma vez a cada pedido novo.' },
      { t: 'Quando chega um pedido, além do som aparece o aviso "Pedido novo #N" no alto da tela, à direita. O botão "Abrir" leva para Pedido > Pedidos do app. O aviso aparece mesmo com o som desligado e some sozinho depois de alguns segundos.' },
    ],
    dicas: [
      'Deixe a retaguarda aberta no computador do balcão, com o volume do computador ligado.',
      'O número em vermelho no menu "Pedido" mostra quantos pedidos estão esperando confirmação.',
    ],
    avisos: [
      'O ajuste vale só para este navegador e este computador. Em outro computador, ligue o alarme de novo.',
      'Não tocou: o navegador só libera o som depois de alguém clicar em qualquer lugar da página. Clique uma vez na tela ao abrir a retaguarda.',
      'Com a retaguarda fechada, não toca.',
    ],
    relacao: [
      'Pedido > Pedidos do app: onde o pedido novo é confirmado.',
      'Configurações > Geral: outros ajustes da loja.',
    ],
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
