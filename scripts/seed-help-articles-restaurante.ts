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
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'restaurante';
const MODULE_LABEL = 'Restaurante';
const MODULE_ORDER = 1;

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
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-payment-methods`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Formas de Pagamento', linkTo: '/settings/payment-methods', title: 'Formas de pagamento',
    slug: 'formas-de-pagamento', videos: helpVideos(6, 7),
    para: 'Aqui você escolhe como o cliente pode pagar no app e quais pedidos já entram confirmados, sem ninguém precisar clicar em "Confirmar".',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Formas de Pagamento.' },
      { t: 'Na coluna "Aceita no app", marque as formas que o cliente pode escolher ao fechar o pedido: Dinheiro, PIX, Cartão de Débito Maquininha e Cartão de Crédito Maquininha.', img: 'pagamento-tabela' },
      { t: 'Na coluna "Confirma pedido automaticamente", marque as formas em que o pedido já entra confirmado e vai para a impressão sozinho. Essa coluna só libera para a forma que está marcada em "Aceita no app".' },
      { t: 'Clique em "Salvar". Aparece o aviso verde "Salvo".' },
    ],
    dicas: [
      'Maquininha: o motoboy leva a máquina na entrega, ou o cliente paga no balcão na retirada.',
      'Para o Pix, cadastre também a chave em Restaurante > Chave Pix. Com ela o app gera o Pix copia e cola de cada pedido.',
      '"Cartão de Crédito Online" é o cartão pago dentro do app. Ele precisa do Mercado Pago conectado em Integrações.',
      'Desmarcou "Aceita no app"? O "Confirma pedido automaticamente" daquela forma é desmarcado junto.',
    ],
    avisos: [
      '"Não foi possível salvar — tente novamente.": confira a internet e clique em "Salvar" de novo.',
      'Mudou as marcações e não salvou? Nada muda no app. Sempre termine em "Salvar".',
    ],
    relacao: ['Chave Pix: a chave que recebe o dinheiro do Pix.', 'Integrações > Mercado Pago: libera o cartão de crédito online.'],
  }),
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
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-delivery`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 5, itemLabel: 'Entrega', linkTo: '/settings/delivery', title: 'Entrega, retirada e taxa de entrega',
    slug: 'entrega', videos: helpVideos(8, 9, 56),
    para: 'Aqui você define se a loja faz entrega, retirada ou as duas, o tempo de espera, quanto cobra de taxa e quais cidades atende.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Entrega.' },
      { t: 'Em "Modalidades de pedido", marque Entrega, Retirada ou as duas. Só o que estiver marcado aparece para o cliente.', img: 'entrega-modalidades' },
      { t: 'Preencha o tempo de entrega e o tempo de retirada, mínimo e máximo, em minutos. O cliente vê esse tempo no app.' },
      { t: 'Em "Cálculo da taxa de entrega", escolha "Sem taxa de entrega (grátis)", "Valor fixo" (o mesmo valor para todo endereço) ou "Tabela por bairro".', img: 'entrega-calculo' },
      { t: 'Com "Valor fixo", digite o valor em "Valor da taxa de entrega (R$)".' },
      { t: 'Com "Tabela por bairro", vá até "Taxa de entrega por bairro". Clique em "Adicionar bairro" e preencha o bairro e a taxa. Repita para cada bairro. A lixeira remove a linha.', img: 'entrega-bairros' },
      { t: 'Em "Taxa para os demais bairros (R$)", digite quanto cobrar de um bairro que não está na tabela. Deixe vazio se a loja não entrega fora dos bairros da tabela.' },
      { t: 'Em "Cidades atendidas", a cidade da loja já entra sozinha. Para atender outra cidade, digite o nome em "Cidade" e clique em "Adicionar". O "x" remove a cidade.', img: 'entrega-cidades' },
      // specs/0360 + specs/0365 T011 — pedidos agendados.
      { t: 'Para receber pedidos agendados, vá até "Pedidos agendados" e ligue "Aceitar pedidos agendados". Em "Como funciona", escolha "O cliente escolhe: o quanto antes ou agendado" ou "Só pedidos agendados" (todo pedido precisa de dia e horário).' },
      { t: 'Preencha a "Antecedência mínima (min)", "Até quantos dias à frente" o cliente pode agendar e o "Intervalo entre horários" (o tamanho de cada faixa, ex.: 12:00 – 12:30). Ligue "Aceitar agendamento com a loja fechada" para o cliente agendar mesmo fora do horário, e escolha em "Quando imprimir os pedidos agendados" se eles imprimem na confirmação ou um tempo antes do horário.' },
      { t: 'Clique em "Salvar". Aparece o aviso verde "Salvo".' },
    ],
    dicas: [
      'Com o agendamento ligado, o cliente vê no app a barra "Pedido para", logo abaixo da busca: ele escolhe o dia, e o cardápio mostra só o que é vendido nesse dia (os "Dias ativos" de cada produto e categoria). No checkout, ele escolhe só o horário.',
      'Escreva o bairro do jeito que o cliente conhece. Exemplo: Bela Vista.',
      'Pedido de outra cidade só é aceito se a cidade estiver em "Cidades atendidas".',
      'Só faz retirada? Desmarque "Entrega". A taxa não é cobrada na retirada.',
    ],
    avisos: [
      '"Escolha pelo menos uma modalidade (entrega ou retirada)": marque Entrega ou Retirada antes de salvar.',
      'Tabela por bairro com "Taxa para os demais bairros" vazia: o cliente de um bairro fora da tabela não consegue fechar o pedido.',
      'O card "Taxa de entrega por bairro" fica travado se o cálculo não for "Tabela por bairro".',
    ],
    relacao: ['Perfil: o endereço da loja define a cidade atendida.', 'Formas de Pagamento: como o cliente paga a entrega.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-pix`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 6, itemLabel: 'Chave Pix', linkTo: '/settings/pix', title: 'Chave Pix',
    slug: 'chave-pix', videos: helpVideos(6),
    para: 'Aqui você cadastra a chave Pix que recebe o dinheiro dos pedidos. Com ela, o app gera o Pix copia e cola de cada pedido.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Restaurante > Chave Pix.' },
      { t: 'Em "Chave Pix", digite a chave que recebe o dinheiro.', img: 'pix-formulario' },
      { t: 'Em "Tipo da chave", escolha Telefone, CPF, CNPJ, E-mail ou Chave aleatória, igual à chave digitada.', img: 'pix-tipos' },
      { t: 'Em "Nome do beneficiário", digite o nome igual ao da conta do banco. O cliente confere esse nome antes de pagar.' },
      { t: 'Clique em "Salvar". Aparece o aviso verde "Salvo".' },
    ],
    dicas: [
      'O recibo do pedido no WhatsApp manda o Pix copia e cola numa mensagem separada, só com o código, para o cliente copiar com um toque.',
      'Lembre de marcar o PIX em Restaurante > Formas de Pagamento.',
      'Teste a chave fazendo um Pix de valor pequeno para ela.',
    ],
    avisos: [
      'Chave errada manda o dinheiro para outra conta. Confira cada número antes de salvar.',
      'Tipo da chave diferente da chave digitada: o Pix do cliente pode não funcionar.',
    ],
    relacao: ['Formas de Pagamento: liga o PIX no app.', 'Notificações: o recibo de WhatsApp que leva o Pix copia e cola.'],
  }),
  // specs/0244 (13/12/2026) — versão 2 (captura em v2/restaurante, slug público e vídeo 11 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-notifications`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 7, itemLabel: 'Notificações', linkTo: '/settings/notifications', title: 'Notificações: WhatsApp da loja e mensagens automáticas',
    slug: 'notificacoes', videos: helpVideos(11),
    para: 'Conecta o WhatsApp da loja e define as mensagens automáticas que o cliente recebe: recibo do pedido, pedido confirmado, em preparo, saiu para entrega, entregue, cancelado e outras.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Notificações. Em "Conexão do WhatsApp", clique em "Conectar WhatsApp". Aparece um QR code.' },
      { t: 'No celular da loja, abra o WhatsApp, toque em "Aparelhos conectados" e em "Conectar um aparelho", e leia o código. A tela atualiza sozinha e mostra "WhatsApp conectado".', img: 'notificacoes' },
      { t: 'Em "Mensagens por WhatsApp", cada mensagem tem o seu botão "Ativada"/"Desativada". Ele salva na hora.' },
      { t: 'Para mudar um texto, edite o campo da mensagem. As palavras entre chaves, como {nomeCliente} e {numeroPedido}, são trocadas pelos dados de cada pedido. A "Prévia" mostra como o cliente vai receber.' },
      { t: 'No fim da página, clique em "Salvar". Aparece "Salvo".' },
    ],
    dicas: [
      '"Pedir comprovante do Pix" sai logo depois do recibo, só quando o pagamento é pela chave Pix da loja. O Pix pelo Mercado Pago se confirma sozinho.',
      '"Avisar restaurante de pedido novo" preenche a mensagem do botão "WhatsApp" no acompanhamento do pedido, no app do cliente.',
      'Em "Pedido cancelado", {motivoCancelamento} mostra o motivo informado ao cancelar.',
    ],
    avisos: [
      'Sem o WhatsApp conectado, nenhuma mensagem automática é enviada. A Home mostra o aviso "WhatsApp desconectado".',
      'Não apague as chaves dos textos, só o texto em volta delas.',
      '"Desconectar" para todas as mensagens até conectar de novo.',
    ],
    relacao: ['Chave Pix: a chave usada no recibo com Pix copia e cola.', 'Pedido > Campanhas: mensagens em massa pelo mesmo WhatsApp.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-app`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 8, itemLabel: 'App do cliente', linkTo: '/settings/app', title: 'App do cliente: logo, cores e banners',
    slug: 'app-do-cliente', videos: helpVideos(12),
    para: 'Aqui você deixa o app da loja com a sua cara: logo, cores, tema, mensagens, vitrines do cardápio e banners.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > App do cliente.' },
      { t: 'Em "Identidade visual", clique em "Enviar logo" e escolha a imagem da marca. Depois escolha a "Cor primária do app", a cor dos botões e destaques.', img: 'app-logo-cor' },
      { t: 'Em "Tema do app do cliente", veja a prévia e escolha "Fundo branco" ou "Fundo colorido". Em "Mensagem de boas-vindas", escreva o texto do card que aparece no início do app.', img: 'app-tema-mensagens' },
      { t: 'Em "Vitrine do cardápio", ligue "Mostrar destaques", "Mostrar mais pedidos" e "Sugestões no carrinho (\'Peça também\')".', img: 'app-vitrine' },
      { t: 'Para os banners, ligue "Mostrar banners" e clique em "Adicionar banner". Clique em "Enviar imagem" e, em "Destino ao tocar", escolha para onde o cliente vai: um produto, uma categoria, um link externo, Destaques, Mais pedidos ou Nenhum.', img: 'app-banners' },
      { t: 'Clique em "Salvar", no fim da página. Aparece o aviso verde "Salvo".' },
      { t: 'Abra o link da sua loja para conferir. A cor, a logo, a mensagem e o banner já aparecem para o cliente.', img: 'app-resultado' },
    ],
    dicas: [
      'Logo: imagem quadrada, até 1024×1024px. Banner: imagem bem larga, até 1200×400px.',
      'Os produtos de cada vitrine são marcados no cadastro do produto, em Cardápio > Produtos.',
      'Com vários banners, use as setas para mudar a ordem. A lixeira remove o banner.',
      '"Mensagem de compartilhamento" vai junto com o link quando o cliente compartilha a loja. Ela já vem pronta.',
      'Produto sem foto? Use "Enviar imagem padrão de produto" para mostrar uma imagem da loja no lugar.',
    ],
    avisos: [
      'Mudou e não salvou? Nada muda no app. Sempre termine em "Salvar".',
      'Vitrine ligada sem nenhum produto marcado não aparece no app.',
      '"Não foi possível enviar a imagem. Tente novamente.": confira a internet e envie de novo.',
      '"Sua assinatura está com pendência…": regularize em Financeiro > Planos e assinatura para enviar imagens.',
    ],
    relacao: ['Onboarding: o link e o QR code da loja.', 'Cardápio > Destaques, Mais pedidos e Peça também: a ordem dos produtos em cada vitrine.'],
  }),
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
  // specs/0244 (bloco G, 12/12/2026) — versão 2 (capturas em v2/restaurante, slug público e vídeo 31 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-tables`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 10, itemLabel: 'Mesas', linkTo: '/tables', title: 'Mesas',
    slug: 'mesas', videos: helpVideos(31),
    para: 'É o cadastro das mesas do salão. As mesas cadastradas aqui aparecem em Pedido > Atendimento de mesas.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Restaurante > Mesas. A lista mostra cada mesa, a capacidade e o status ("Livre" ou "Ocupada").', img: 'mesas-lista' },
      { t: 'Para criar várias mesas de uma vez, clique em "Faixas". Em "De" e "Até", digite a faixa (por exemplo, de 1 até 10) e clique em "Criar".', img: 'mesas-faixas' },
      { t: 'Para criar uma mesa só, clique no botão de mais (+). Digite o "Número ou nome" e, se quiser, a "Capacidade (opcional)", e clique em "Salvar".', img: 'mesas-nova' },
      { t: 'Para alterar ou excluir, use o menu de três pontinhos da mesa.' },
      { t: 'Se a loja atende no carro, ligue "Tenho Drive-Thru", no alto da página. O Drive-Thru aparece no Atendimento de mesas.' },
    ],
    dicas: [
      'O status "Livre" ou "Ocupada" muda sozinho quando a mesa é aberta ou fechada no atendimento.',
      'A capacidade é só informativa.',
      'O limite de consumo por mesa e os dias com música ao vivo (couvert) ficam em Configurações > Geral.',
    ],
    avisos: ['Mesa ocupada não pode ser alterada nem excluída. Feche o atendimento antes.', '"Não foi possível excluir a mesa.": atualize a página e tente de novo.'],
    relacao: ['Pedido > Atendimento de mesas: onde as mesas são usadas.', 'Acessórios > QR Code de mesa: o cardápio para o cliente consultar na mesa.'],
  }),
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
