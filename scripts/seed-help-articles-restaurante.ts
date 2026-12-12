/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 1 (grupo "Restaurante", 12 itens). Idempotente: cada
 * artigo é identificado por um `_id` determinístico (`help-retaguarda-<moduleKey>-<itemSlug>`),
 * então rodar de novo apenas atualiza o conteúdo (upsert), nunca duplica.
 *
 * Revisão (follow-up, pedido explícito do usuário) — "Operadores" ganhou conteúdo bem mais
 * detalhado (papéis, "Acesso total", edição, exclusão bloqueada pro Dono) com um segundo
 * screenshot real do formulário "Novo operador" preenchido, no mesmo formato multi-imagem usado
 * em `seed-help-articles-cardapio.ts`/`seed-help-articles-estoque.ts`.
 *
 * Uso: npm run seed:help-articles-restaurante
 *
 * As imagens referenciadas abaixo (`IMAGE_BASE/<item>.png`) foram capturadas com Playwright +
 * Chrome headless contra a retaguarda local, logado como o operador fictício dedicado a este
 * manual (`manual.ajuda.teste@bsdelivery.com.br`, restaurante "Pizzaria Manual de Ajuda" —
 * 100% dado fictício, nunca a conta real de um restaurante de verdade). Publicar os PNGs no S3
 * antes de rodar este script é responsabilidade de quem roda:
 *
 *   aws s3 cp <pasta-local-dos-pngs> s3://mobbs-delivery-images/platform/help/retaguarda/restaurante/ --recursive
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import type { NewHelpArticle, HelpArticleStep } from '../src/modules/help/domain/help-article';
import { articleV2, legacySlug } from './help-article-v2';
import { helpVideos } from './help-videos';

const IMAGE_BASE = 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/platform/help/retaguarda/restaurante';

const MODULE_KEY = 'restaurante';
const MODULE_LABEL = 'Restaurante';
const MODULE_ORDER = 1;

/** Cada passo decide por conta própria se leva imagem — ver cabeçalho de `seed-help-articles-cardapio.ts`. */
function article(itemOrder: number, itemLabel: string, linkTo: string, articleImageKey: string, steps: ([string] | [string, string])[]): NewHelpArticle & { _id: string } {
  const mapped: HelpArticleStep[] = steps.map(([text, imageKey]) => (imageKey ? { text, imageUrl: `${IMAGE_BASE}/${imageKey}.png` } : { text }));
  return {
    _id: `help-retaguarda-${MODULE_KEY}-${articleImageKey}`,
    audience: 'retaguarda',
    moduleKey: MODULE_KEY,
    moduleLabel: MODULE_LABEL,
    moduleOrder: MODULE_ORDER,
    itemLabel,
    itemOrder,
    linkTo,
    title: itemLabel,
    slug: legacySlug(MODULE_KEY, itemLabel),
    steps: mapped,
  };
}

const ARTICLES = [
  // specs/0244 — versão 2 (texto simples, capturas reais de hml em v2/restaurante, slug público e vídeo da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-onboarding`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Onboarding', linkTo: '/settings/onboarding', title: 'Onboarding: link e QR code da loja',
    slug: 'onboarding', videos: helpVideos(2),
    para: 'Mostra o link da sua loja na internet e o QR code do app, prontos para você divulgar aos clientes.',
    quem: ['Dono e gerente veem a tela e copiam o link e o QR code.', 'Trocar o código da loja: só o dono, ou o gerente com "Acesso total".'],
    passos: [
      { t: 'No menu, abra Restaurante > Onboarding.', img: 'menu-restaurante' },
      { t: 'Em "Endereço da sua loja na web", clique em "Copiar". O botão mostra "Copiado!" e o link já pode ser colado no WhatsApp ou no Instagram.', img: 'onboarding-link' },
      { t: 'Em "QR code / link para o app nativo" está o QR code. O cliente aponta a câmera do celular e abre a sua loja. Você pode imprimir e deixar no balcão ou nas mesas.', img: 'onboarding-qr' },
      { t: 'Para trocar o código da loja, apague o código atual em "Código do restaurante", digite o novo e clique em "Salvar novo código".', img: 'onboarding-codigo' },
      { t: 'Leia o aviso e clique em "Confirmar troca". Para desistir, clique em "Cancelar".', img: 'onboarding-confirmar-troca' },
    ],
    dicas: [
      'No código use só letras minúsculas, números e hífen. Exemplo: pizzaria-do-joao.',
      'Escolha bem o código antes de imprimir cardápios, adesivos ou QR codes.',
      'Depois de trocar o código, atualize o link no Instagram, no WhatsApp e no Google.',
    ],
    avisos: [
      'Ao trocar o código, o link antigo e os QR codes já impressos param de funcionar.',
      '"Não foi possível carregar as informações de onboarding.": atualize a página.',
    ],
    relacao: ['Home: o item "Link e QR code da minha loja" leva para esta tela.', 'Operadores: é lá que o dono dá "Acesso total" ao gerente.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-profile`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Perfil', linkTo: '/settings/profile', title: 'Perfil do restaurante',
    slug: 'perfil', videos: helpVideos(3),
    para: 'Aqui você cadastra o nome, o contato, o endereço e as redes sociais da loja. Também é aqui que você abre ou fecha a loja na hora.',
    quem: ['Dono e gerente.', 'CNPJ e telefone da loja: só o dono, ou o gerente com "Acesso total". Para os outros, esses campos ficam travados.'],
    passos: [
      { t: 'No menu, abra Restaurante > Perfil.' },
      { t: 'Em "Funcionamento da loja", use a chave para abrir ou fechar a loja. Ela salva na hora. Loja fechada não recebe pedidos pelo app.', img: 'perfil-funcionamento' },
      { t: 'Em "Dados da loja", preencha o nome, o CNPJ (se tiver) e o telefone com DDD.', img: 'perfil-dados' },
      { t: 'Em "Endereço", digite o CEP. Rua, bairro, cidade e UF aparecem sozinhos. Complete o número e, se tiver, o complemento.', img: 'perfil-endereco' },
      { t: 'Em "Redes sociais", digite só o nome do perfil do Instagram e do Facebook. Exemplo: sua_loja.', img: 'perfil-redes' },
      { t: 'Clique em "Salvar". Aparece o aviso verde "Salvo".', img: 'perfil-salvo' },
    ],
    dicas: [
      'Esses dados aparecem no app para os clientes e nos comprovantes impressos.',
      'Não sabe o CEP? Clique em "Não sei meu CEP". Endereço sem número? Escreva S/N.',
      'Para uma pausa ou um imprevisto, feche a loja pela chave. Lembre de abrir de novo depois.',
    ],
    avisos: [
      '"Campo obrigatório": falta preencher telefone, CEP, rua, número, bairro, cidade ou UF.',
      '"Telefone incompleto": digite o DDD e o número completo.',
      '"CEP não encontrado": confira o CEP ou preencha o endereço à mão.',
      '"Para abrir a loja, confirme o endereço e o horário de funcionamento na Home.": salve esta tela e o horário de funcionamento. Depois a chave libera.',
      '"Fora do horário de funcionamento": a loja está ligada, mas fora do horário de hoje. Confira o horário de funcionamento.',
    ],
    relacao: ['Horário de funcionamento: define quando a loja aparece aberta no app.', 'Configurações > Geral: estoque nas vendas, abertura do caixa e pedido mínimo ficam lá.'],
  }),
  article(3, 'Formas de Pagamento', '/settings/payment-methods', 'payment-methods', [
    ['Abra Restaurante > Formas de Pagamento.'],
    ['Na coluna "Aceita no app", marque as formas que o cliente pode escolher no checkout: Dinheiro, Pix, Cartão de Débito/Crédito na maquininha, ou Cartão de Crédito Online (quando houver um gateway configurado em Integrações).', 'payment-methods'],
    ['Na coluna "Confirma pedido automaticamente", marque as formas em que o pedido pago já entra direto na fila de preparo (impressão automática), sem o operador precisar tocar em "Confirmar" manualmente.'],
    ['Toque em SALVAR.'],
  ]),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-business-hours`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: 'Horário de funcionamento', linkTo: '/settings/business-hours', title: 'Horário de funcionamento',
    slug: 'horario-de-funcionamento', videos: helpVideos(3),
    para: 'Aqui você define os dias e os horários em que a loja abre. Fora deles, o app mostra a loja fechada.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Horário de funcionamento.' },
      { t: 'Ligue a chave dos dias em que a loja abre e preencha "Abre às" e "Fecha às".', img: 'horario-geral' },
      { t: 'Desligue a chave dos dias em que a loja não abre. Os horários daquele dia somem.', img: 'horario-dia-desligado' },
      { t: 'Clique em "Salvar horários". Aparece o aviso verde "Salvo".' },
    ],
    dicas: [
      'O horário de fechar precisa ser depois do de abrir, no mesmo dia. Use no máximo 23:59.',
      'Para fechar só por um tempo (feriado, imprevisto), use a chave em Perfil. Não precisa mudar os horários.',
    ],
    avisos: ['"Horário de fechamento não pode ser anterior ao de abertura.": corrija o "Fecha às" daquele dia.'],
    relacao: ['Perfil: a chave da loja mostra se você está dentro ou fora do horário.', 'Home: o passo "Confirmar horário" leva para esta tela.'],
  }),
  article(5, 'Entrega', '/settings/delivery', 'delivery', [
    ['Abra Restaurante > Entrega.'],
    ['Em "Modalidades de pedido", marque Entrega e/ou Retirada — só o que for marcado aparece pro cliente escolher no checkout.', 'delivery'],
    ['Preencha o tempo estimado (mínimo e máximo, em minutos) de entrega e de retirada — esse tempo aparece pro cliente acompanhar o pedido.'],
    ['Em "Cálculo da taxa de entrega", escolha como a taxa é cobrada: valor fixo pra qualquer endereço, grátis, ou "Tabela por bairro".'],
    ['Se escolher "Tabela por bairro", role até "Taxa de entrega por bairro" e cadastre cada bairro com sua taxa (R$) — bairros sem valor cadastrado ficam sem taxa calculável, o que pode travar o checkout do cliente.'],
  ]),
  article(6, 'Chave Pix', '/settings/pix', 'pix', [
    ['Abra Restaurante > Chave Pix.'],
    ['Preencha "Chave Pix" com a chave que recebe o dinheiro (pode ser CPF, CNPJ, e-mail, telefone ou chave aleatória) e escolha o "Tipo da chave" correspondente.', 'pix'],
    ['Preencha "Nome do beneficiário" exatamente como aparece na conta bancária dona da chave — é esse nome que aparece pro cliente conferir antes de pagar.'],
    ['Toque em SALVAR. A partir daí, todo pedido passa a gerar um Pix copia-e-cola automático — e o recibo de WhatsApp envia o código numa mensagem separada, só com ele, pra copiar com um toque.'],
  ]),
  article(7, 'Notificações', '/settings/notifications', 'notifications', [
    ['Abra Restaurante > Notificações.'],
    ['Em "Conexão do WhatsApp", toque em CONECTAR WHATSAPP e escaneie o QR code com o WhatsApp do celular do restaurante — sem essa conexão, nenhuma mensagem automática é enviada (o aviso "WhatsApp desconectado" some assim que conectar).', 'notifications'],
    ['Em "Mensagens por WhatsApp", cada tipo de mensagem (recibo do pedido, pedido confirmado, saiu pra entrega, etc.) tem o próprio liga/desliga — desative só o que não quiser enviar.'],
    ['Edite o texto de cada mensagem no campo abaixo dela; os textos entre chaves (ex. {nomeCliente}, {numeroPedido}) são preenchidos automaticamente pelo sistema — não apague as chaves, só o texto ao redor.'],
  ]),
  article(8, 'App do cliente', '/settings/app', 'app', [
    ['Abra Restaurante > App do cliente.'],
    ['Em "Identidade visual", toque em ENVIAR LOGO para subir a logo da loja (recomendado: até 1024×1024px).', 'app'],
    ['Escolha a "Cor primária do app" entre as opções prontas ou digite um código de cor — é a cor usada em botões e destaques no app do cliente.'],
    ['Ajuste também a "Cor do texto/ícone sobre a cor primária" e a "Cor do card de boas-vindas" para manter contraste e legibilidade.'],
    ['Role a página até o final e toque em Salvar.'],
  ]),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-operators`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 9, itemLabel: 'Operadores', linkTo: '/settings/operators', title: 'Operadores (sua equipe)',
    slug: 'operadores', videos: helpVideos(4),
    para: 'Aqui você cadastra as pessoas da equipe que entram no sistema. O papel de cada uma define o que ela vê e faz.',
    quem: ['Dono e gerente.', 'O gerente não cadastra, altera nem exclui um dono.', 'Só o dono liga o "Acesso total" de um gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Operadores. Use "Buscar por nome ou e-mail" para achar alguém.', img: 'operadores-lista' },
      { t: 'Para cadastrar, clique no "+" da barra escura. Preencha o nome e o e-mail. O WhatsApp e a foto são opcionais.', img: 'operadores-novo' },
      { t: 'Escolha o papel. Embaixo aparece o que ele pode acessar. Clique em "Cadastrar operador".', img: 'operadores-papeis' },
      {
        t: [
          'O que cada papel acessa:',
          '• Dono: tudo, inclusive chave Pix, cupons, integrações e assinatura.',
          '• Gerente: cardápio, pedidos, caixa, estoque, relatórios e configurações. Pix, cupons, promoções, cashback, campanhas, integrações e auditoria só com "Acesso total".',
          '• Caixa: PDV, pedidos, mesas, clientes, caixa, repasses e relatórios de pedidos e de caixa.',
          '• Garçom: só o atendimento de mesas.',
          '• Motoboy: só "Minhas entregas".',
          '• Cozinha: só a tela da cozinha (app KDS).',
        ].join('\n'),
      },
      { t: 'Avise a pessoa: ela entra com o e-mail cadastrado, por "Entrar com Google" ou pelo link "Foi convidado para operar um restaurante? Crie seu acesso aqui", na tela de login.' },
      { t: 'Para dar "Acesso total" a um gerente, o dono liga a chave na linha dele. O "?" explica o que é liberado.', img: 'operadores-acesso-total' },
      { t: 'Para alterar ou excluir, clique no "⋮" da linha. Você também pode dar dois cliques na linha para alterar.', img: 'operadores-menu-linha' },
      { t: 'Em "Editar operador" você muda o nome, o WhatsApp e a foto. O e-mail não muda.', img: 'operadores-editar' },
      { t: 'Em "Remover operador?", clique em "Excluir". A pessoa perde o acesso na hora.', img: 'operadores-excluir' },
    ],
    dicas: [
      'Cadastre cada pessoa com o e-mail que ela vai usar para entrar.',
      'Para trocar o papel, escolha o novo direto na coluna "Papel" e confirme.',
      'Garçons e motoboys também são cadastrados aqui.',
      'Ninguém troca o próprio papel, e o dono não pode ser excluído.',
    ],
    avisos: [
      '"Não foi possível cadastrar o operador.": confira o e-mail. Um e-mail só pode estar ativo em um restaurante.',
      '"Não é possível remover o único operador ativo do restaurante.": sempre precisa sobrar um.',
      '"Não é possível rebaixar o único dono ativo do restaurante.": cadastre outro dono antes.',
    ],
    relacao: ['Garçons e Motoboys: mostram quem tem esses papéis.', 'O "Acesso total" tira os cadeados do menu do gerente.'],
  }),
  article(10, 'Mesas', '/tables', 'tables', [
    ['Abra Restaurante > Mesas — o cadastro das mesas físicas do salão, usado depois em Pedido > Atendimento de mesas.', 'tables'],
    ['Toque em NOVA pra cadastrar uma mesa: dê um nome (ex. "Mesa 1") e, se quiser, a capacidade de lugares (só informativo, não bloqueia lançar mais pedidos numa mesa "cheia").'],
    ['Use FAIXAS pra cadastrar várias mesas de uma vez (ex. Mesa 1 a Mesa 10, de uma só tacada) em vez de criar uma por uma — útil ao configurar o salão inteiro pela primeira vez.'],
    ['Cada mesa cadastrada aqui aparece em Pedido > Atendimento de mesas, com o status Livre/Ocupada atualizado automaticamente conforme os pedidos são abertos e fechados — não precisa marcar esse status manualmente.'],
  ]),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-waiters`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 11, itemLabel: 'Garçons', linkTo: '/waiters', title: 'Garçons',
    slug: 'garcons', videos: helpVideos(4),
    para: 'Mostra os garçons da loja, com um atalho para chamar cada um no WhatsApp. Esta tela é só para consulta.',
    quem: ['Dono, gerente e caixa.'],
    passos: [
      { t: 'No menu, abra Restaurante > Garçons. Clique no ícone do WhatsApp para conversar com o garçom.', img: 'garcons-lista' },
      { t: 'Para cadastrar, alterar ou remover um garçom, use Restaurante > Operadores, com o papel "Garçom".' },
    ],
    dicas: ['Ícone do WhatsApp cinza: o garçom não tem WhatsApp cadastrado. Cadastre em Operadores.', 'O garçom entra no sistema e vai direto para o Atendimento de mesas.'],
    avisos: ['"Nenhum garçom cadastrado.": cadastre em Operadores com o papel "Garçom".'],
    relacao: ['Atendimento de mesas: onde o garçom trabalha.', 'Caixa > Repasses de Garçons: o que pagar a cada um.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-motoboys`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 12, itemLabel: 'Motoboys', linkTo: '/motoboys', title: 'Motoboys',
    slug: 'motoboys', videos: helpVideos(4),
    para: 'Mostra os motoboys da loja, com um atalho para chamar cada um no WhatsApp. Esta tela é só para consulta.',
    quem: ['Dono, gerente e caixa.'],
    passos: [
      { t: 'No menu, abra Restaurante > Motoboys. Clique no ícone do WhatsApp para conversar com o motoboy.', img: 'motoboys-lista' },
      { t: 'Para cadastrar, alterar ou remover um motoboy, use Restaurante > Operadores, com o papel "Motoboy".' },
    ],
    dicas: ['O motoboy entra no sistema e vê só "Minhas entregas", onde marca o pedido como entregue.'],
    avisos: ['"Nenhum motoboy cadastrado.": cadastre em Operadores com o papel "Motoboy".'],
    relacao: ['Pedidos do app: onde o motoboy é escolhido para a entrega.', 'Caixa > Repasses de Motoboys: o que pagar a cada um.'],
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
