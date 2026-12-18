/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 11 (grupo "Aplicativos", 4 itens). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-aplicativos
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'aplicativos';
const MODULE_LABEL = 'Aplicativos';
const MODULE_ORDER = 11;

const ARTICLES = [
  // specs/0244 (13/12/2026) — versão 2 (capturas em v2/aplicativos e slug público); vídeo 51 desde 18/12/2026.
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-impressao-automatica`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Impressão Automática', linkTo: '/auto-print', title: 'Impressão Automática',
    slug: 'impressao-automatica', videos: helpVideos(51),
    para: 'Imprime o pedido sozinho, sem ninguém clicar em "Imprimir". Funciona com um programa instalado no computador ligado à impressora.',
    quem: ['Dono, gerente e financeiro.'],
    passos: [
      { t: 'No menu, abra Aplicativos > Impressão Automática. Ligue a chave "Impressão automática". A tela salva sozinha e mostra "Salvo".', img: 'impressao-automatica' },
      { t: 'Em "Chave de API do bridge", clique em "Gerar chave" e confirme em "Gerar nova chave". Depois clique em "Copiar".' },
      { t: 'No computador ligado à impressora, clique em "Baixar para Windows" ou em "Baixar para Linux" e siga os passos escritos no cartão de cada um.' },
      { t: 'Na primeira vez, o programa pede a Chave de API: cole a chave copiada. Depois informe a impressora (o nome dela no computador ou o endereço de rede).' },
      { t: 'Pronto: deixe o programa aberto. O pedido de entrega ou retirada imprime quando é confirmado, e a conta da mesa imprime quando é fechada.' },
    ],
    dicas: [
      '"Intervalo de consulta (segundos)": de quanto em quanto tempo o programa procura pedidos novos. Entre 5 e 120. Padrão: 10.',
      '"Imprimir só pedidos feitos até (minutos atrás)": evita imprimir de uma vez os pedidos que ficaram parados com a impressora desligada. Entre 1 e 60. Padrão: 5.',
      'Para imprimir de novo à mão: mesa e balcão em Pedido > Atendimento de mesas, aba "Fechados"; entrega e retirada em Pedido > Pedidos do app, botão "Imprimir".',
    ],
    avisos: [
      'O programa só imprime enquanto está aberto e o computador está ligado.',
      '"Gerar nova chave" faz a chave antiga parar de funcionar na hora. Cole a chave nova no programa.',
      'No Windows, se aparecer o aviso de "aplicativo desconhecido", clique em "Mais informações" e em "Executar assim mesmo".',
    ],
    relacao: ['Acessórios > Sugestão de Impressoras: modelos de impressora térmica.', 'Configurações > Alarme de pedidos: o som de pedido novo.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-comanda`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Comanda', linkTo: '/settings/comanda-app', title: 'Comanda (app do garçom)',
    slug: 'comanda',
    para: 'App de comanda para o celular ou tablet do garçom. Nele o garçom abre a mesa, lança os itens e fecha a conta.',
    quem: ['Dono e gerente baixam o app nesta tela.', 'No app entram dono, gerente, financeiro e garçom, cada um com o próprio login.'],
    passos: [
      { t: 'No celular ou tablet do garçom, abra a retaguarda, vá em Aplicativos > Comanda e clique em "Baixar .apk da Comanda". O app não fica na Play Store.', img: 'comanda' },
      { t: 'No Android do aparelho, ative "Instalar apps de fontes desconhecidas" antes de abrir o arquivo baixado. Costuma ficar em Configurações > Apps > Acesso especial, ou o aviso aparece ao abrir o arquivo.' },
      { t: 'Abra o arquivo baixado e confirme a instalação.' },
      { t: 'Abra o app e entre com o "E-mail" e a "Senha" do operador, os mesmos da retaguarda. Clique em "Entrar".' },
      { t: 'Pronto: aparecem as mesas. Toque na mesa e em "Lançar item" para lançar os pedidos. No fim, use "Fechar comanda" para fechar a conta.' },
    ],
    dicas: ['Cada garçom entra com o próprio login. Cadastre os operadores em Restaurante > Operadores.'],
    avisos: ['O app só funciona no Android.', 'O motoboy não entra na Comanda.'],
    relacao: ['Pedido > Atendimento de mesas: as mesas e as contas abertas pela Comanda.', 'Restaurante > Mesas: o cadastro das mesas.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-kds`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'KDS', linkTo: '/settings/kds-app', title: 'KDS (tela da cozinha)',
    slug: 'kds',
    para: 'App para o tablet ou monitor da cozinha. Mostra os pedidos em tempo real, por ordem de chegada, e a cozinha avisa quando cada um fica pronto.',
    quem: ['Dono e gerente baixam o app nesta tela.', 'No app entram dono, gerente, financeiro e cozinha, cada um com o próprio login.'],
    passos: [
      { t: 'No tablet da cozinha, abra a retaguarda, vá em Aplicativos > KDS e clique em "Baixar .apk do KDS". O app não fica na Play Store.', img: 'kds' },
      { t: 'No Android do aparelho, ative "Instalar apps de fontes desconhecidas" antes de abrir o arquivo baixado. Costuma ficar em Configurações > Apps > Acesso especial, ou o aviso aparece ao abrir o arquivo.' },
      { t: 'Abra o arquivo baixado e confirme a instalação.' },
      { t: 'Abra o app e entre com o "E-mail" e a "Senha" do operador. Clique em "Entrar".' },
      { t: 'Em "Escolha a praça", toque na praça da cozinha ou em "Todas as praças".' },
      { t: 'Pronto: os pedidos aparecem na tela. Quando um pedido ficar pronto, toque em "Pronto".' },
    ],
    dicas: ['Crie um operador com o papel "Cozinha" em Restaurante > Operadores: ele entra só no KDS, não na retaguarda.'],
    avisos: ['O app só funciona no Android.', 'Garçom e motoboy não entram no KDS: aparece "Este papel não tem acesso ao app da cozinha".'],
    relacao: ['Restaurante > Operadores: os logins da cozinha.', 'Cardápio > Produtos: a praça de preparo de cada produto.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-autoatendimento`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: 'Autoatendimento', linkTo: '/settings/totem', title: 'Autoatendimento (totem)',
    slug: 'autoatendimento',
    para: 'Um tablet dentro da loja onde o próprio cliente monta e faz o pedido, sem passar pelo caixa.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Aplicativos > Autoatendimento. Ligue a chave "Totem desligado", que passa para "Totem ligado". A tela salva sozinha e mostra "Salvo".', img: 'autoatendimento' },
      { t: 'Em "Formas de pagamento no totem", marque "Dinheiro (pago no caixa)" e/ou "Pix (QR code na tela do totem)".' },
      { t: 'Em "Chave de pareamento do totem", clique em "Gerar chave" e confirme em "Gerar nova chave". Depois clique em "Copiar".' },
      { t: 'No tablet, clique em "Baixar .apk do Totem". No Android do aparelho, ative "Instalar apps de fontes desconhecidas" antes de abrir o arquivo baixado. Costuma ficar em Configurações > Apps > Acesso especial, ou o aviso aparece ao abrir o arquivo.' },
      { t: 'Abra o arquivo baixado e confirme a instalação.' },
      { t: 'Abra o app. Em "Parear totem", preencha o "Slug do restaurante" e a "Chave de API do totem" (a chave copiada) e toque em "Parear".' },
    ],
    dicas: ['O "Slug do restaurante" é o "Código do restaurante", em Restaurante > Onboarding.'],
    avisos: [
      'No totem só há dinheiro e Pix. Não há maquininha de cartão ligada ao totem.',
      '"Gerar nova chave" faz a chave antiga parar de funcionar na hora: o totem para de mostrar o cardápio e de fazer pedidos até ser pareado de novo.',
      '"Chave de pareamento inválida": confira o código do restaurante e a chave.',
    ],
    relacao: ['Restaurante > Onboarding: o código do restaurante.', 'Pedido > Pedidos do app: onde chegam os pedidos.'],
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
