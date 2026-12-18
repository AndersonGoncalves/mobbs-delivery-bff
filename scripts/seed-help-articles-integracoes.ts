/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 10 (grupo "Integrações", 6 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Todas as 6 telas foram capturadas no estado padrão "não conectado" — não há como vincular de
 * verdade nenhuma dessas integrações a partir do restaurante de teste local sem credenciais reais
 * (criaria vínculos de verdade com Asaas/Mercado Pago/iFood/99Food/FocusNFe/Uber, ou dispararia
 * chamadas reais a essas APIs externas com as credenciais de produção configuradas neste BFF — ver
 * plan.md, ADR-3). O passo a passo de cada artigo descreve o fluxo completo (inclusive o estado
 * conectado) lendo o código de cada página, não só o que a screenshot mostra.
 *
 * Uso: npm run seed:help-articles-integracoes
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'integracoes';
const MODULE_LABEL = 'Integrações';
const MODULE_ORDER = 10;

/** specs/0244 T015 (REQ-9) — artigos de telas que saíram do menu; o seed apaga do banco. */
const RETIRED_ARTICLE_IDS = [`help-retaguarda-${MODULE_KEY}-asaas`];

const ARTICLES = [
  // specs/0244 (13/12/2026) — versão 2 (captura em v2/integracoes, slug público e vídeos 7 e 28 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-mercado-pago`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Mercado Pago', linkTo: '/settings/mercadopago', title: 'Mercado Pago (Pix automático e cartão online)',
    slug: 'mercado-pago', videos: helpVideos(7, 28),
    para: 'Com a conta Mercado Pago da loja vinculada, o Pix do pedido se confirma sozinho quando o cliente paga e o cliente pode pagar com cartão de crédito online no app. O dinheiro cai na conta Mercado Pago da loja.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'Antes, no app do Mercado Pago da loja, confira se há uma chave Pix cadastrada (Pix > Minhas chaves). Se não houver, cadastre uma, que pode ser aleatória.' },
      { t: 'No menu, abra Integrações > Mercado Pago e clique em "Vincular com Mercado Pago". A autorização abre em outra aba: entre com a conta Mercado Pago da loja e autorize.', img: 'mercado-pago' },
      { t: 'Volte para a tela e clique em "Atualizar vínculo". Aparece "Mercado Pago já está vinculado a este restaurante."' },
      { t: 'Em Restaurante > Formas de Pagamento, marque "PIX" e "Cartão de Crédito Online" em "Aceita no app" e clique em "Salvar". Depois, o cliente precisa reabrir o app da loja.' },
      { t: 'Pronto: o pedido pago com Pix entra em "Confirmado" com os selos "PAGO ONLINE" e "Pix automático — Mercado Pago", sem precisar clicar em "Pix recebido".' },
    ],
    dicas: ['No PDV, escolher "PIX" mostra o QR code e o código na hora, com "Copiar código" e "Enviar pelo WhatsApp".'],
    avisos: [
      'Chave Pix cadastrada em outro banco não vale aqui. Sem chave no Mercado Pago, o Pix usa a chave Pix manual da loja e a confirmação é pelo botão "Pix recebido".',
      '"Desvincular" volta a usar a chave Pix manual da loja.',
      'Na venda de balcão do PDV não é gerado Pix automático.',
    ],
    relacao: ['Restaurante > Formas de Pagamento: o que o cliente pode usar.', 'Restaurante > Chave Pix: a chave manual, usada como reserva.'],
  }),
  // specs/0244 (13/12/2026) — versão 2 (captura em v2/integracoes e slug público; sem vídeo).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-ifood`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'iFood', linkTo: '/settings/ifood', title: 'iFood (pedidos do iFood no painel)',
    slug: 'ifood', videos: helpVideos(49),
    para: 'Traz os pedidos feitos no iFood para a tela Pedidos do app, junto com os pedidos do seu app. Assim você atende tudo num lugar só.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'Antes, no Portal do Parceiro do iFood, copie o Merchant ID da sua loja e autorize o aplicativo BsDelivery a acessar a loja.' },
      { t: 'No menu, abra Integrações > iFood. Em "Vincular sua loja do iFood", cole o "Merchant ID" e clique em "Conectar iFood". Aparece "Integração com o iFood conectada".', img: 'ifood' },
      { t: 'Pronto: os pedidos do iFood chegam em Pedido > Pedidos do app, com a etiqueta vermelha "iFood".' },
      { t: 'Atenda como os outros pedidos. Quando você confirma o pedido aqui, o iFood também fica sabendo.' },
    ],
    dicas: ['O pedido do iFood já chega pago pelo próprio iFood.', '"Abrir meus pedidos no iFood (Portal do Parceiro)" abre o portal do iFood em outra aba.'],
    avisos: [
      'Quando o cliente pede o cancelamento no iFood, o pedido mostra "O cliente pediu o cancelamento no iFood". Clique em "Aceitar cancelamento" ou em "Recusar".',
      'Para trocar de loja, clique em "Desvincular" e conecte de novo com o Merchant ID novo.',
    ],
    relacao: ['Pedido > Pedidos do app: onde chegam os pedidos do iFood.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-99food`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: '99Food', linkTo: '/settings/99food', title: '99Food (pedidos do 99Food no painel)',
    slug: '99food', videos: helpVideos(50),
    para: 'Traz os pedidos feitos no 99Food para a tela Pedidos do app, junto com os pedidos do seu app. Com o 99 Entrega ativado, você também pode chamar um entregador da 99 para esses pedidos.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Integrações > 99Food. Em "Autorizar vinculação", clique em "Gerar link para autorizar". O site do 99Food abre em outra aba: escolha sua loja e autorize.', img: '99food' },
      { t: 'Volte para a tela e atualize a página. Aparece "Integração com o 99Food conectada".' },
      { t: 'Pronto: os pedidos do 99Food chegam em Pedido > Pedidos do app, com a etiqueta amarela "99Food". Quando você confirma o pedido aqui, o 99Food também fica sabendo.' },
      { t: 'Para chamar entregador da 99: já conectado, no cartão "99 Entrega", clique em "Ativar 99 Entrega". Aparece "99 Entrega ativado".' },
      { t: 'Em Pedido > Pedidos do app, no pedido de entrega do 99Food em "Em preparo" sem motoboy, clique em "Despachar via 99 Entrega" e confirme em "Despachar".' },
    ],
    dicas: ['O pedido do 99Food já chega pago pelo próprio 99Food.', '"Abrir minha loja no 99Food" abre o portal do 99Food em outra aba.'],
    avisos: [
      'Se a aba de autorização não abrir, use o endereço que aparece em "Link gerado".',
      'O 99 Entrega só vale para pedidos que vieram do 99Food.',
      'Para parar de usar o 99 Entrega, clique em "Desvincular" no cartão "99 Entrega" e confirme.',
    ],
    relacao: ['Pedido > Pedidos do app: onde chegam os pedidos do 99Food.', 'Integrações > Uber Entregas: entregador avulso para os outros pedidos.'],
  }),
  // specs/0244 (bloco J, 12/12/2026) — versão 2 (capturas em v2/integracoes, slug público e vídeos 42/43 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-fiscal`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 5, itemLabel: 'Fiscal', linkTo: '/settings/fiscal', title: 'Nota fiscal (NFC-e)',
    slug: 'nota-fiscal', videos: helpVideos(42, 43),
    para: 'Emite a nota fiscal do consumidor (NFC-e) de cada pedido, pela FocusNFe. Com a emissão automática, a nota sai sozinha quando o pedido é entregue ou a conta é fechada.',
    quem: ['Só o dono configura a integração.'],
    passos: [
      { t: 'Antes, contrate a FocusNFe e cadastre lá o CNPJ, o regime tributário e o certificado digital. A FocusNFe gera um token de acesso.' },
      { t: 'No menu, abra Integrações > Fiscal. Preencha o "Token de acesso", o "CNPJ do emitente" e o "Ambiente" (comece em homologação, para testar) e salve. Conectada, a tela mostra "Configuração fiscal conectada", com o tipo de nota e o ambiente.', img: 'fiscal' },
      { t: 'Em "Emitir nota fiscal automaticamente", deixe ligado para a nota sair sozinha. Desligado, você emite cada nota em "Emitir nota fiscal".' },
      { t: 'Em cada produto (Cardápio > Produtos > "Alterar"), na aba "Fiscal", preencha o "Código NCM", o "CEST", o "GTIN (código de barras)" e a "Unidade comercial". Peça esses dados ao seu contador.', img: 'produto-fiscal' },
      { t: 'Para ver a nota: em Pedido > Atendimento de mesas, aba "Fechados" (mesa e balcão), ou em Pedidos do app, aba "Entregues". Aparece "Nota fiscal emitida".', img: 'nota-emitida' },
      { t: 'Para reimprimir, clique em "Detalhes" e em "DANFE": a nota abre em outra aba, pronta para imprimir.' },
      { t: 'Para cancelar, clique em "Detalhes" e em "Cancelar nota fiscal". Escreva a "Justificativa", com pelo menos 15 letras, e clique em "Cancelar nota". A nota passa para "Nota fiscal cancelada".', img: 'cancelar-nota' },
    ],
    dicas: ['Em produção aparece mais uma chave, "Ativar emissão em produção". Ligue só depois de testar em homologação.', 'Relatórios > Notas Fiscais lista todas as notas do período.'],
    avisos: [
      'A SEFAZ só aceita o cancelamento até 30 minutos depois da emissão.',
      'Nota rejeitada mostra o motivo no pedido, com o botão "Reemitir nota fiscal". O motivo mais comum é o NCM do produto.',
      'Os dados fiscais do produto nunca aparecem no app do cliente.',
    ],
    relacao: ['Relatórios > Notas Fiscais: a lista das notas.', 'Cardápio > Produtos: a aba "Fiscal".'],
  }),
  // specs/0244 (13/12/2026) — versão 2 (captura em v2/integracoes, slug público e vídeo 10 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-uber-entregas`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 6, itemLabel: 'Uber Entregas', linkTo: '/settings/uber-direct', title: 'Uber Entregas (entregador avulso)',
    slug: 'uber-entregas', videos: helpVideos(10),
    para: 'Chama um entregador avulso da Uber para um pedido de entrega específico, quando você não tem motoboy próprio disponível. O despacho é sempre manual, pedido por pedido.',
    quem: ['Só o dono configura a conexão.', 'Quem atende os pedidos pode despachar pela Uber.'],
    passos: [
      { t: 'Antes, crie a aplicação no portal de desenvolvedor da Uber Direct. Lá são geradas as credenciais: Customer ID, Client ID e Client secret.' },
      { t: 'No menu, abra Integrações > Uber Entregas. Preencha o Customer ID, o Client ID, o Client secret e o CEP de origem (de onde o entregador busca o pedido) e clique em "Salvar configuração". Aparece "Uber Entregas conectado".', img: 'uber-entregas' },
      { t: 'Em "URL do webhook", clique em "Copiar" e cole a URL no painel de desenvolvedor da Uber, em Webhooks.' },
      { t: 'Para chamar o entregador: em Pedido > Pedidos do app, no pedido de entrega em "Em preparo" sem motoboy, clique em "Despachar via Uber Entregas" e confirme em "Despachar".' },
      { t: 'Pronto: o pedido mostra o selo "Uber Entregas: solicitado", que muda sozinho conforme a entrega anda (entregador aceitou, coletou, a caminho e entregue). Em "Rastrear entrega" você acompanha o entregador no mapa.' },
    ],
    dicas: ['O endereço do cliente com CEP ajuda a Uber a encontrar o local.'],
    avisos: [
      'Sem a URL do webhook no painel da Uber, o selo do pedido não se atualiza sozinho.',
      'A Uber pode recusar o endereço quando ele fica fora da área atendida por ela.',
      'Para trocar as credenciais, clique em "Desvincular" e conecte de novo com os dados novos.',
    ],
    relacao: ['Pedido > Pedidos do app: onde fica o botão "Despachar via Uber Entregas".', 'Restaurante > Entrega: a taxa de entrega cobrada do cliente.'],
  }),
];

async function main(): Promise<void> {
  const dbUrl = process.env.DB_URL ?? 'mongodb://localhost:27017/mobbs-delivery';
  await mongoose.connect(dbUrl);
  console.log(`Conectado a ${dbUrl.replace(/:\/\/.*@/, '://***:***@')}`);

  // specs/0244 T015 (REQ-9) — "Asaas" saiu do menu (RETIRED_PATHS em nav-items.tsx): apaga o artigo do banco.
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
