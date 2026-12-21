/**
 * specs/0244 — artigo da Home (tela inicial do painel), novo na versão 2: não existia na Central de Ajuda.
 * Idempotente via `_id` determinístico. Imagens reais de hml em `platform/help/retaguarda/v2/home/`.
 *
 * Uso: npm run seed:help-articles-home
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'home';

const ARTICLES = [
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-home`, moduleKey: MODULE_KEY, moduleLabel: 'Home', moduleOrder: 0,
    itemOrder: 1, itemLabel: 'Home', linkTo: '/', title: 'Home: primeiros passos e resumo do dia',
    slug: 'home', videos: helpVideos(1, 2),
    para: 'É a primeira tela depois de entrar. Mostra o que falta para a loja funcionar, os avisos que pedem ação e, depois do primeiro pedido, o resumo das vendas de hoje.',
    quem: [
      'Dono e gerente: primeiros passos, avisos e resumo do dia.',
      'Caixa: avisos do caixa e resumo do dia.',
      'O garçom entra direto no Atendimento de mesas, e o motoboy em "Minhas entregas".',
      'A cozinha não usa o painel: ela usa o app KDS, e a Home mostra como instalar.',
    ],
    passos: [
      { t: 'Loja nova: o quadro "Sua loja está fechada" mostra os dois passos para abrir. Clique em "Abrir Perfil" para confirmar o endereço e em "Abrir Horários" para confirmar o horário.', img: 'home-loja-fechada' },
      { t: 'Com os dois passos confirmados, clique em "Abrir loja". A partir daí os clientes já conseguem pedir.', img: 'home-abrir-loja' },
      { t: 'O quadro "Falta pouco pra sua loja funcionar de verdade" mostra o que ainda falta configurar e quanto já foi feito. Clique no link ao lado de cada item para ir direto à tela.', img: 'home-checklist' },
      { t: 'Depois do primeiro pedido, ou com tudo configurado, a Home mostra o resumo de hoje: faturamento, total de pedidos, ticket médio, status do caixa e os gráficos do dia. Os botões no fim levam ao PDV, aos Pedidos do app, ao Atendimento de mesas e ao Movimento de caixa.', img: 'home-painel' },
      { t: 'Os avisos que pedem ação aparecem no alto da Home. Exemplos: "WhatsApp desconectado" e caixa de um dia anterior ainda aberto. Clique no aviso para ir à tela que resolve.' },
    ],
    dicas: [
      'O selo "Aberto"/"Fechado", no alto do menu, mostra se a loja está recebendo pedidos agora. Ele também abre e fecha a loja, em qualquer tela.',
      'Quando tudo do "Falta pouco..." estiver pronto, o quadro some.',
      '"Ver período", no quadro "Dados de pedidos", abre os números de outros dias.',
    ],
    avisos: [
      '"Abrir loja" cinza, com "Disponível depois de confirmar o endereço e o horário.": falta confirmar o endereço (Perfil) ou o horário.',
      '"WhatsApp desconectado": clique no aviso, que abre Restaurante > Notificações, e leia o QR code com o celular da loja.',
      '"Não foi possível carregar os pedidos de hoje.": atualize a página.',
    ],
    relacao: [
      'Restaurante > Perfil e Horário de funcionamento: os dois passos para abrir a loja.',
      'Restaurante > Onboarding: o item "Link e QR code da minha loja".',
      'Relatórios e Gráficos: números de outros períodos.',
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

  console.log(`\n${ARTICLES.length} artigo(s) aplicado(s) (audience=retaguarda, moduleKey=${MODULE_KEY}).`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Falha ao aplicar os artigos de ajuda:', error);
  process.exitCode = 1;
});
