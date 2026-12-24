/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 3 (grupo "Pedido", 11 itens — era 12; "Mapa de
 * pedidos" deixou de ser item de menu/página própria (`/orders-map`) e virou a aba "Mapa" de
 * "Pedidos do app", pedido explícito do usuário (follow-up); o conteúdo foi incorporado no
 * artigo "Pedidos do app" e o artigo próprio antigo é removido do banco por este script). Mesmo
 * molde de `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * ATENÇÃO: o `moduleKey` aqui é `vendas`, não `pedido` — bate com a `key` real do grupo em
 * `nav-items.tsx` (o rótulo exibido é "Pedido", mas a chave interna do grupo sempre foi `vendas`,
 * herdada de uma nomenclatura anterior). Conferido direto no arquivo antes de escrever este seed.
 *
 * Revisão (follow-up, pedido explícito do usuário) — "Atendimento de mesas" ganhou o fluxo
 * completo de verdade (abrir mesa, lançar item, fechar conta, ver no histórico de "Fechados") e
 * cobre balcão explicitamente, não só mesa; "Pedidos do app" mostra o quadro com pedido em mais
 * de uma coluna; "Clientes" ganha um passo pra cada botão da barra de ações (Editar/Ver pedidos/
 * Ver endereços/Meios de pagamento/Cashback e fidelidade), cada um com seu próprio screenshot.
 *
 * Uso: npm run seed:help-articles-pedido
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'vendas';
const MODULE_LABEL = 'Pedido';
const MODULE_ORDER = 3;

const ARTICLES = [
  // specs/0244 (bloco F, 12/12/2026) — versão 2 (capturas em v2/vendas, slug público e vídeos 26, 27 e 28 da specs/0303;
  // 26 e 28 em 13/12/2026; 29, extensão do Chrome, em 13/12/2026).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-pdv`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'PDV', linkTo: '/operator-pdv', title: 'PDV (venda por telefone e no balcão)',
    slug: 'pdv', videos: helpVideos(26, 27, 28, 29),
    para: 'É onde o atendente lança os pedidos feitos por telefone, por WhatsApp ou no balcão: delivery, retirada ou venda de balcão.',
    quem: ['Dono, gerente e financeiro.'],
    passos: [
      { t: 'No menu, abra Pedido > PDV. No alto, escolha o tipo: "Delivery", "Retirada" ou "Balcão".', img: 'pdv' },
      { t: 'Delivery e retirada: digite o "Telefone do cliente" e clique em "Buscar". Cliente que já comprou vem preenchido. Se aparecer "Não encontrado", clique em "Cadastro rápido" para criar o cliente.' },
      { t: 'No delivery, escolha o "Endereço cadastrado" do cliente ou "Outro endereço (digitar abaixo)" e preencha o "Endereço de entrega". Na retirada não precisa de endereço.' },
      { t: 'Balcão: a venda é feita na hora, sem telefone e sem endereço.' },
      { t: 'Em "Buscar produto no cardápio", digite o nome e escolha o produto. Se ele tiver adicionais, escolha antes de adicionar.' },
      { t: 'Escolha a "Forma de pagamento". No delivery em dinheiro, preencha "Troco para" se o cliente precisar de troco.' },
      { t: 'Clique em "Revisar e finalizar". Aparece o número do pedido criado. Delivery e retirada vão para Pedido > Pedidos do app. A venda de balcão já fecha na hora e aparece em Atendimento de mesas, na aba "Fechados". "Imprimir comanda" imprime a comanda e "Novo pedido" limpa a tela.' },
    ],
    dicas: [
      'As abas "Pedido 1" e "Pedido 2" deixam montar dois pedidos ao mesmo tempo, sem perder o que já estava digitado.',
      'O pedido em andamento fica salvo sozinho ("Salvo" no alto). Dá para fechar a página e continuar depois.',
      'O PDV lembra o último tipo usado. Confira "Delivery", "Retirada" ou "Balcão" antes de finalizar.',
      'Os atalhos no alto levam direto para Pedidos do app e Atendimento de mesas.',
      'No ícone de observação de cada item você anota pedidos especiais (ex.: "sem cebola"). Os botões de menos e mais mudam a quantidade.',
      'Com o Mercado Pago vinculado, escolher "PIX" no delivery ou na retirada mostra o QR code e o código na hora, com "Copiar código" e "Enviar pelo WhatsApp". O pedido se confirma sozinho quando o cliente paga.',
      'Com a extensão PDV BS do Chrome, o mesmo PDV abre num painel ao lado de outra página, como o WhatsApp Web. Entre com o e-mail e a senha do dono, do gerente ou do caixa. Os rascunhos "Pedido 1" e "Pedido 2" são os mesmos, e a extensão não imprime: use "Imprimir no painel".',
    ],
    avisos: [
      '"Nenhum caixa aberto: o dinheiro ficará fora da conferência.": aparece na venda em dinheiro sem caixa aberto. Clique em "Abrir caixa" ou em "Continuar assim".',
      '"Este cliente está bloqueado neste restaurante.": o cliente está em Pedido > Bloquear cliente.',
      '"Sem resposta do servidor": confira a internet e tente de novo. O pedido não sai duplicado.',
    ],
    relacao: [
      'Pedido > Pedidos do app: onde o delivery e a retirada seguem até a entrega.',
      'Pedido > Encomendas: o "Converter em pedido" abre o PDV já com a encomenda.',
      'Caixa > Movimento de caixa: as vendas entram sozinhas no caixa.',
    ],
  }),
  // specs/0244 — versão 2 (capturas reais de hml em v2/vendas, slug público e vídeos da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-pedidos-app`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Pedidos do app', linkTo: '/orders', title: 'Pedidos do app',
    slug: 'pedidos-do-app', videos: helpVideos(21, 23, 24, 25, 56),
    para: 'É onde chegam os pedidos de delivery e de retirada feitos pelo cliente no app. Você acompanha cada pedido num quadro, do momento em que ele chega até a entrega, e também vê o mapa do dia, os entregues e os cancelados.',
    quem: ['Dono, gerente e financeiro.', 'O motoboy não vê esta tela: ele usa Pedido > Minhas entregas.'],
    passos: [
      { t: 'No menu, abra Pedido > Pedidos do app. A aba "Pedidos" mostra o quadro, com uma coluna para cada etapa: Aguardando confirmação, Confirmado, Em preparo, Saiu para entrega e Pronto para retirada. O número no alto de cada coluna é a quantidade de pedidos nela, e a setinha ao lado recolhe a coluna.', img: 'pedidos-app-quadro' },
      { t: 'Cada cartão mostra o número e a hora do pedido, o cliente com o WhatsApp, o endereço (ou "Retirada no local"), os itens, a taxa de entrega, o total e a forma de pagamento. O selo colorido diz a situação do pagamento: "A COBRAR" (cobrar na entrega, com o troco quando houver), "PAGO ONLINE" ou "AGUARDANDO PIX".', img: 'pedidos-app-card' },
      { t: 'O botão azul do cartão leva o pedido para a próxima etapa: "Confirmar", depois "Iniciar preparo" e, por fim, "Saiu para entrega" (delivery) ou "Pronto para retirada" e "Marcar retirado" (retirada). O pedido muda de coluna na hora e o cliente acompanha a etapa pelo app.' },
      { t: 'Num delivery em preparo, escolha no campo "Motoboy" quem vai levar o pedido e só depois toque em "Saiu para entrega". O pedido aparece para o motoboy em Minhas entregas, com o endereço e o valor a cobrar.', img: 'pedidos-app-motoboy' },
      { t: 'Pedido em Pix que ainda está "AGUARDANDO PIX": confira o dinheiro na conta e toque em "Pix recebido". O pedido fica pago e já vai para Confirmado.' },
      { t: 'Para cancelar, toque no ícone vermelho de cancelar, no alto do cartão, escreva o "Motivo do cancelamento" e confirme em "Cancelar pedido". O motivo é obrigatório e aparece depois na aba Cancelados. "Voltar" fecha sem cancelar.', img: 'pedidos-app-cancelar' },
      // specs/0365 T011 — pedidos agendados (coluna "Agendados" e "Resumo de produção").
      { t: 'Pedido agendado chega com a etiqueta "Agendado" e o dia e a hora marcados (ex.: "Agendado · seg. 28/12 12:00"). Depois de confirmado, ele fica na coluna "Agendados", à esquerda do quadro, até a hora de preparar. A setinha abre e recolhe a coluna.' },
      { t: 'Em "Resumo de produção", no alto da coluna "Agendados", escolha o "Dia": aparecem os itens somados (quantas marmitas de cada preparar) e os pedidos por horário. "Imprimir" imprime o resumo.' },
      { t: 'A aba "Mapa" mostra os pedidos do dia no mapa, cada um com a cor da sua etapa (a legenda fica no alto). Toque num marcador para ver os detalhes daquele pedido.', img: 'pedidos-app-mapa' },
      { t: 'A aba "Entregues" lista os pedidos finalizados no período escolhido em "De" e "Até" (começa no dia de hoje), com o total do período e os totais por forma de pagamento e por canal. A impressora no alto da lista imprime os pedidos entregues.', img: 'pedidos-app-entregues' },
      { t: 'Em "Detalhes" de um pedido entregue você vê o cliente, os itens, o total e a forma de pagamento. O botão "Pedido" imprime o pedido de novo.', img: 'pedidos-app-detalhes' },
      { t: 'A aba "Cancelados" lista os pedidos cancelados no período, com o motivo de cada um.', img: 'pedidos-app-cancelados' },
    ],
    dicas: [
      'Ligue o alarme em Configurações > Alarme de pedidos para não perder pedido novo.',
      'O ícone de impressora, no alto do cartão, imprime o pedido.',
      'O botão "Movimento de caixa", no alto da página, leva direto ao caixa do dia.',
      'O quadro se atualiza sozinho a cada 15 segundos. Não precisa recarregar a página.',
    ],
    avisos: [
      '"Sair sem entregador?": o delivery está indo para "Saiu para entrega" sem motoboy escolhido. Toque em "Sair sem entregador" só se for isso mesmo, ou escolha o motoboy antes.',
      '"Motivo é obrigatório": escreva o motivo para conseguir cancelar o pedido.',
      '"Nenhum pedido entregue neste período.": confira as datas em "De" e "Até".',
      '"Não foi possível avançar o pedido.": atualize a página e tente de novo.',
    ],
    relacao: [
      'Pedido > Minhas entregas: a tela do motoboy.',
      'Restaurante > Operadores: cadastrar o motoboy (papel "Motoboy") para ele aparecer no campo "Motoboy" do cartão.',
      'Configurações > Alarme de pedidos: o som de pedido novo.',
      'Caixa > Repasses de Motoboys: o que cada motoboy tem a receber.',
    ],
  }),
  // specs/0244 (bloco G, 12/12/2026) — versão 2 (capturas em v2/vendas, slug público e vídeos 32, 33 e 34 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-atendimento-mesas`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'Atendimento de mesas', linkTo: '/table-service', title: 'Atendimento de mesas e balcão',
    slug: 'atendimento-de-mesas', videos: helpVideos(32, 33, 34),
    para: 'É o salão da loja na tela: abrir a mesa, lançar os pedidos, pôr taxa de serviço, couvert ou desconto, transferir e fechar a conta. O mesmo vale para o balcão.',
    quem: ['Dono, gerente, financeiro e garçom.', 'Só o dono e o gerente podem usar "Cancelar atendimento".'],
    passos: [
      { t: 'No menu, abra Pedido > Atendimento de mesas. Cada mesa é um quadro: verde é "Livre", vermelho é "Ocupada" (com valor a pagar) e amarelo é "Sem saldo" (aberta, mas sem nada a pagar). A mesa ocupada mostra o valor e há quanto tempo está aberta.', img: 'atendimento-salao' },
      { t: 'Clique numa mesa livre, escolha o "Garçom" que vai atender e clique em "Abrir atendimento". Para quem consome no balcão, sem ocupar mesa, use "Novo balcão".' },
      { t: 'Em "Buscar no cardápio", digite o nome e clique no produto. Escolha os adicionais, escreva as "Observações" se tiver e clique em "Adicionar ao pedido". Os botões de menos e de mais mudam a quantidade, e "Agrupar iguais" junta linhas repetidas.', img: 'atendimento-mesa-aberta' },
      { t: 'Abaixo da comanda: marque "Taxa de serviço" (o valor sai de "Serviço (%)"), marque "Couvert" e digite o "Couvert (R$)" nos dias com música ao vivo, e use "Ajuste" para desconto ou acréscimo, em reais ou em porcentagem, com "Descrição" e "Valor", clicando em "Aplicar ajuste". O total já mostra tudo.' },
      { t: 'O cliente mudou de mesa? Em "Transferir para", escolha uma mesa livre e clique em "Mover". Escolhendo uma mesa ocupada, o botão vira "Juntar" e os pedidos das duas mesas viram um só.' },
      { t: 'Alguém vai embora antes? Digite o valor em "Pagamento parcial", escolha a "Forma" e clique em "Registrar parcial". O saldo mostra quanto ainda falta. "Imprimir" imprime a conta para o cliente conferir.' },
      { t: 'Para fechar, clique em "Fechar conta". Escolha a "Forma de pagamento" e o "Valor". Para dividir, clique em "Adicionar forma de pagamento": o valor que falta já vem preenchido. Confira o "Total informado" e clique em "Confirmar fechamento". A mesa volta a ficar livre.', img: 'atendimento-fechar-conta' },
      { t: 'O atendimento fechado vai para a aba "Fechados", com o total e as formas de pagamento. Os cancelados ficam na aba "Cancelados".', img: 'atendimento-fechados' },
    ],
    dicas: [
      'No celular do garçom, a tela fica em duas etapas: "Adicionar itens" e "Ver comanda".',
      '"Pessoas (divisão informativa)" mostra quanto dá para cada um. É só uma conta, não divide o pagamento.',
      'A taxa de serviço de cada atendimento vira o repasse do garçom em Caixa > Repasses de Garçons.',
      'Com a nota fiscal automática ligada, a nota sai sozinha no fechamento da conta.',
    ],
    avisos: [
      'Transferir e juntar funcionam só entre mesas, não com o balcão.',
      'Lançou na mesa errada? O dono ou o gerente usa "Cancelar atendimento" e escreve o "Motivo do cancelamento".',
      '"Confirmar mesmo assim?": a mudança deixaria a conta menor do que o que já foi pago, e a diferença precisa ser devolvida de troco.',
      'O "Couvert" só aparece nos dias com música ao vivo marcados em Configurações > Geral.',
    ],
    relacao: [
      'Restaurante > Mesas: o cadastro das mesas.',
      'Restaurante > Operadores: o cadastro dos garçons (papel "Garçom").',
      'Caixa > Repasses de Garçons: o que pagar a cada garçom.',
      'Caixa > Movimento de caixa: as vendas de mesa e balcão entram sozinhas no caixa.',
    ],
  }),
  // specs/0244 (bloco F, 12/12/2026) — artigo novo (specs/0250), capturas em v2/vendas e vídeo 30 da specs/0303.
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-encomendas`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: 'Encomendas', linkTo: '/encomendas', title: 'Encomendas',
    slug: 'encomendas', videos: helpVideos(30),
    para: 'Encomenda é um pedido com dia e hora marcados para o cliente retirar, por exemplo um bolo para sábado. Você anota agora e, no dia, transforma em pedido.',
    quem: ['Dono, gerente e financeiro.'],
    passos: [
      { t: 'No menu, abra Pedido > Encomendas. A lista mostra o número, o cliente, o telefone, o dia e a hora da retirada, o total e a situação.', img: 'encomendas-lista' },
      { t: 'Clique em "Nova". Digite o "Telefone" e clique em "Buscar": cliente que já comprou vem com o nome preenchido. Cliente novo, é só digitar o "Nome do cliente".', img: 'encomenda-nova' },
      { t: 'Em "Retirada", escolha o dia e a hora em que o cliente vem buscar.' },
      { t: 'Em "Buscar produto no cardápio", escolha os itens. Os botões de menos e de mais mudam a quantidade. Em "Observação", escreva os detalhes combinados e clique em "Salvar".' },
      { t: 'A encomenda fica "Pendente" até o dia. Se passar da hora, ganha o selo "Atrasada". No dia, a Home avisa as encomendas para retirar.' },
      { t: 'No menu de três pontinhos da encomenda: "Alterar", "Converter em pedido" ou "Cancelar". Para cancelar, confirme em "Cancelar encomenda".' },
      { t: 'No dia, clique em "Converter em pedido". O PDV abre com o cliente e os itens. Confira se o tipo está em "Retirada", escolha a forma de pagamento e clique em "Revisar e finalizar". Na lista, a situação passa a ser "Convertida em pedido", com o número do pedido.' },
    ],
    dicas: [
      'Use o filtro "Situação" para ver "Pendentes", "Convertidas", "Canceladas" ou "Todas".',
      '"Buscar por nome ou telefone" acha a encomenda de um cliente.',
    ],
    avisos: [
      'A encomenda não cobra nada nem entra no caixa. A venda só acontece quando ela vira pedido no PDV.',
      'O PDV lembra o último tipo usado. Na conversão, confira se está em "Retirada".',
      '"Não foi possível carregar as encomendas.": atualize a página.',
    ],
    relacao: ['Pedido > PDV: onde a encomenda vira pedido.', 'Pedido > Pedidos do app: o pedido de retirada criado na conversão.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-minhas-entregas`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 5, itemLabel: 'Minhas entregas', linkTo: '/my-deliveries', title: 'Minhas entregas (motoboy)',
    slug: 'minhas-entregas', videos: helpVideos(23),
    para: 'É a tela do motoboy, feita para usar no celular. Mostra só os pedidos que a loja mandou para ele, com o endereço, o contato do cliente e o valor a cobrar, e é por ela que ele avisa que entregou.',
    quem: ['Só o motoboy (operador com o papel "Motoboy").', 'Dono e gerente acompanham as entregas em Pedido > Pedidos do app.'],
    passos: [
      { t: 'O motoboy entra com o próprio e-mail e senha. No primeiro acesso, ele toca em "Foi convidado para operar um restaurante? Crie seu acesso aqui", na tela de login, e usa o mesmo e-mail que a loja cadastrou para ele.' },
      { t: 'Abra Pedido > Minhas entregas. Cada cartão traz o número do pedido, o cliente com o WhatsApp, o endereço, o total, o troco e o selo com o valor a cobrar.', img: 'minhas-entregas' },
      { t: '"Abrir no mapa" abre o endereço no aplicativo de mapas do celular. "Chamar no WhatsApp" abre a conversa com o cliente.' },
      { t: 'Depois de entregar, toque em "Marcar como entregue" e confirme em "Entreguei". O pedido sai da lista e vai para os entregues da loja.', img: 'minhas-entregas-confirmar' },
    ],
    dicas: [
      'O selo "Localização ativa" aparece quando o celular libera a localização. Se ela for negada, a tela continua funcionando.',
      'Só aparecem os pedidos que a loja mandou para você. Sem pedido, a tela mostra "Nenhuma entrega atribuída a você no momento."',
    ],
    avisos: [
      '"Não foi possível marcar o pedido como entregue.": confira a internet do celular e tente de novo.',
      'Não aparece o pedido: peça para a loja escolher você no campo "Motoboy" do pedido.',
    ],
    relacao: [
      'Pedido > Pedidos do app: onde a loja escolhe o motoboy.',
      'Restaurante > Operadores: onde a loja cadastra o acesso do motoboy.',
      'Caixa > Repasses de Motoboys: o que cada motoboy tem a receber.',
    ],
  }),
  // specs/0244 (bloco K, 12/12/2026) — versão 2 (capturas em v2/pedido, slug público e vídeos 44 a 48 da specs/0303).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-clientes`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 6, itemLabel: 'Clientes', linkTo: '/customers', title: 'Clientes',
    slug: 'clientes', videos: helpVideos(44, 47),
    para: 'Mostra os clientes da loja, com o total de pedidos, o total gasto e a data do último pedido de cada um.',
    quem: ['Dono, gerente e caixa. Só o dono e o gerente cadastram e alteram clientes.'],
    passos: [
      { t: 'No menu, abra Pedido > Clientes. Para achar um cliente, use "Buscar por nome ou telefone" e clique em "Pesquisar".', img: 'clientes' },
      { t: 'No menu de três pontinhos do cliente, "Ver pedidos" mostra o histórico de pedidos dele, com o número, a data, a situação e o total.', img: 'clientes-ver-pedidos' },
      { t: '"Ver endereços" mostra os endereços de entrega do cliente. "Novo endereço" cadastra mais um.' },
      { t: 'Em "Meios de pagamento", escolha o que esse cliente pode usar. Sem nenhum marcado, ele usa qualquer forma que a loja aceita.' },
      { t: '"Cashback e fidelidade" mostra o saldo de crédito do cliente e quantos pedidos faltam no cartão fidelidade.' },
      { t: 'Para cadastrar um cliente novo, clique no botão de mais (+). Preencha o "Nome" e o "Telefone/WhatsApp" com DDD. CPF, e-mail e endereço são opcionais. Clique em "Cadastrar".', img: 'cliente-novo' },
    ],
    dicas: ['No PDV, o cliente também pode ser criado na hora, em "Cadastro rápido".'],
    avisos: ['O nome e o telefone que o próprio cliente informou no app ficam travados: só ele pode alterar.'],
    relacao: ['Pedido > Bloquear cliente: impedir um cliente de pedir.', 'Pedido > Cashback e Fidelidade: as regras do crédito.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-bloquear-cliente`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 7, itemLabel: 'Bloquear cliente', linkTo: '/block-customer', title: 'Bloquear cliente',
    slug: 'bloquear-cliente', videos: helpVideos(45),
    para: 'Impede um cliente de fazer pedidos na loja, pelo número do celular.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'Primeiro, o bloqueio precisa estar ligado: em Configurações > Geral, deixe "Bloqueio de clientes" habilitado.' },
      { t: 'No menu, abra Pedido > Bloquear cliente. Em "Celular com DDD", digite o número e clique em "Bloquear".', img: 'bloquear-cliente' },
      { t: 'Para liberar, abra o menu de três pontinhos do cliente bloqueado e clique em "Desbloquear".' },
    ],
    avisos: ['O cliente bloqueado não consegue pedir no app nem ser atendido no PDV.'],
    relacao: ['Configurações > Geral: liga e desliga o bloqueio.', 'Pedido > Clientes: o cadastro do cliente.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-avaliacoes`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 8, itemLabel: 'Avaliações', linkTo: '/ratings', title: 'Avaliações',
    slug: 'avaliacoes', videos: helpVideos(45),
    para: 'Mostra as notas e os comentários que os clientes deixam depois do pedido, e deixa a loja responder.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Pedido > Avaliações. Cada avaliação mostra a nota (de 1 a 5 estrelas), o comentário, o cliente e o número do pedido.', img: 'avaliacoes' },
      { t: 'Para responder, escreva no campo "Responder" e clique no botão "Responder". A resposta aparece embaixo, como "Resposta do restaurante".' },
    ],
    dicas: ['A Home avisa quando há avaliações sem resposta.', 'Agradeça os elogios e explique o que vai melhorar nas reclamações.'],
    avisos: ['Cada avaliação aceita uma resposta.', 'A loja não exclui nem altera a avaliação do cliente.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-cupons`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 9, itemLabel: 'Cupons de desconto', linkTo: '/coupons', title: 'Cupons de desconto',
    slug: 'cupons-de-desconto', videos: helpVideos(46),
    para: 'Cria um código de desconto que o cliente digita no carrinho do app.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Pedido > Cupons de desconto e clique no botão de mais (+).', img: 'cupons' },
      { t: 'Preencha o "Código" (o que o cliente digita), o "Tipo de desconto" (percentual ou valor fixo) e o "Desconto".', img: 'cupom-novo' },
      { t: 'Os outros campos são opcionais: "Pedido mínimo (R$)", "Válido a partir de", "Válido até", "Limite de uso total" e "Limite de uso por cliente". Clique em "Salvar".' },
      { t: 'No carrinho do app, o cliente digita o código e o desconto entra no total.' },
    ],
    // specs/0306 REQ-5/REQ-6 — cupom nunca usado pode ser excluído; o já usado só se desativa.
    avisos: [
      'Para parar de valer, desligue a chave "Ativo" na lista.',
      'Cupom criado por engano e nunca usado pode ser excluído no menu de três pontinhos da linha > "Excluir". Cupom que já foi usado em pedidos não se exclui, só se desativa.',
    ],
    relacao: ['Pedido > Promoções: desconto sem código, por produto, dia e horário.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-promocoes`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 10, itemLabel: 'Promoções', linkTo: '/promotions', title: 'Promoções',
    slug: 'promocoes', videos: helpVideos(46),
    para: 'Baixa o preço de produtos escolhidos, nos dias e horários que você definir, sem código.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Pedido > Promoções e clique no botão de mais (+).', img: 'promocoes' },
      { t: 'Preencha o "Nome (uso interno)", que só você vê, o "Desconto (%)" e escolha os "Produtos".', img: 'promocao-nova' },
      { t: 'Escolha o "Início". Se não tem data para acabar, ligue "Sem data de fim". Se tem, preencha o "Fim".' },
      { t: 'Em "Dias da semana", clique nos dias para ligar ou desligar (verde = ativo). Em "Das" e "Às", o horário. Sem horário, vale o dia inteiro. Clique em "Salvar".' },
    ],
    dicas: ['Horário que passa da meia-noite (por exemplo, das 22:00 às 02:00) conta a madrugada como o dia em que a promoção começou.'],
    // specs/0306 REQ-5 — promoção pode ser excluída.
    avisos: [
      'Nesses dias e horários, o preço cai sozinho no app e também no PDV. Fora deles, o produto volta ao preço normal.',
      'Para pausar, desligue a chave "Ativa". Para apagar de vez, use o menu de três pontinhos da linha > "Excluir".',
      'Um produto só pode estar em uma promoção ativa por vez. Se tentar salvar com um produto que já está em outra, o sistema avisa o nome do produto.',
    ],
    relacao: ['Pedido > Cupons de desconto: desconto com código.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-cashback-fidelidade`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 11, itemLabel: 'Cashback e Fidelidade', linkTo: '/settings/cashback-fidelidade', title: 'Cashback e Fidelidade',
    slug: 'cashback-e-fidelidade', videos: helpVideos(47),
    para: 'O cashback devolve uma porcentagem de cada pedido como crédito. O cartão fidelidade dá uma recompensa a cada tantos pedidos. O crédito é usado nos próximos pedidos na loja.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Pedido > Cashback e Fidelidade.', img: 'cashback-fidelidade' },
      { t: 'Em "Percentual de cashback (%)", digite quanto volta para o cliente. Dá para limitar a algumas categorias ou produtos. Em branco, vale para todos.' },
      { t: 'Em "Programa de fidelidade", preencha quantos pedidos completam o cartão, o valor da recompensa (R$) e o valor mínimo de cada pedido para contar. Clique em "Salvar".' },
      { t: 'O crédito sai quando o pedido é entregue (ou retirado). Para ver o saldo de um cliente, abra Pedido > Clientes e, no menu de três pontinhos, "Cashback e fidelidade".', img: 'cliente-cashback' },
    ],
    avisos: ['Para desligar o cashback ou a fidelidade, deixe os campos em branco ou zero.', 'A taxa de entrega não conta para o cashback.'],
    relacao: ['Pedido > Clientes: o saldo de cada cliente.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-campanhas`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 12, itemLabel: 'Campanhas', linkTo: '/campaigns', title: 'Campanhas no WhatsApp',
    slug: 'campanhas', videos: helpVideos(48),
    para: 'Manda uma mensagem pelo WhatsApp da loja para os clientes que já pediram, com o link do cardápio e a opção de descadastro.',
    quem: ['Só o dono.'],
    passos: [
      { t: 'No menu, abra Pedido > Campanhas. Confira a "Conexão do WhatsApp": a campanha sai pelo WhatsApp da loja, que precisa estar conectado.', img: 'campanhas' },
      { t: 'Escreva a "Mensagem". O link do cardápio e o de descadastro entram sozinhos no fim. Para escolher onde o link entra, use {linkCardapio} no texto.' },
      { t: '"Adicionar imagem" é opcional. Em "Excluir clientes deste disparo", escolha quem não deve receber.' },
      { t: 'Clique em "Disparar campanha" e confirme. Na aba "Histórico" ficam as campanhas disparadas, com quantas mensagens foram enviadas.' },
    ],
    dicas: ['Comece com poucos clientes e espere entre uma campanha e outra.'],
    avisos: ['Envio em massa por WhatsApp tem risco real de o número da loja ser bloqueado. Faça campanhas curtas e espaçadas.'],
    relacao: ['Restaurante > Notificações: a conexão do WhatsApp.'],
  }),
];

// (follow-up) — "Mapa de pedidos" deixou de ser item próprio (virou a aba "Mapa" de "Pedidos do
// app", incorporada no artigo acima); remove o artigo antigo do banco pra não deixar um link
// morto (`/orders-map`) na central de ajuda depois que este script roda de novo.
const REMOVED_ARTICLE_IDS = [`help-retaguarda-${MODULE_KEY}-mapa-pedidos`];

async function main(): Promise<void> {
  const dbUrl = process.env.DB_URL ?? 'mongodb://localhost:27017/mobbs-delivery';
  await mongoose.connect(dbUrl);
  console.log(`Conectado a ${dbUrl.replace(/:\/\/.*@/, '://***:***@')}`);

  for (const { _id, ...input } of ARTICLES) {
    await HelpArticleModel.findByIdAndUpdate(_id, { $set: input }, { upsert: true, setDefaultsOnInsert: true });
    console.log(`  ok: ${input.itemLabel}`);
  }

  for (const _id of REMOVED_ARTICLE_IDS) {
    const { deletedCount } = await HelpArticleModel.deleteOne({ _id });
    if (deletedCount > 0) console.log(`  removido: ${_id}`);
  }

  console.log(`\n${ARTICLES.length} artigos aplicados (audience=retaguarda, moduleKey=${MODULE_KEY}).`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Falha ao aplicar os artigos de ajuda:', error);
  process.exitCode = 1;
});
