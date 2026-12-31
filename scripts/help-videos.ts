/**
 * specs/0244 REQ-15 / specs/0303 — lista única dos vídeos "como fazer" já aprovados e publicados no S3
 * (`mobbs-delivery-images/platform/help/videos/`, o mesmo bucket em hml e produção). Os seeds dos artigos citam o
 * vídeo pelo número; o título e o endereço ficam só aqui. Só entra vídeo aprovado no check da specs/0303.
 */
import type { HelpArticleVideo } from '../src/modules/help/domain/help-article';

const VIDEO_BASE = 'https://mobbs-delivery-images.s3.us-east-1.amazonaws.com/platform/help/videos';

export const HELP_VIDEOS: Record<number, HelpArticleVideo> = {
  1: { number: 1, title: 'Como criar minha conta grátis?', url: `${VIDEO_BASE}/01-como-criar-minha-conta-gratis.mp4` },
  2: { number: 2, title: 'Como abrir minha loja pela primeira vez?', url: `${VIDEO_BASE}/02-como-abrir-minha-loja-pela-primeira-vez.mp4` },
  3: {
    number: 3,
    title: 'Como alterar o perfil, o endereço e o horário da loja?',
    url: `${VIDEO_BASE}/03-como-alterar-o-perfil-o-endereco-e-o-horario-da-loja.mp4`,
  },
  4: {
    number: 4,
    title: 'Como cadastrar meus funcionários (gerente, caixa, garçom, motoboy)?',
    url: `${VIDEO_BASE}/04-como-cadastrar-meus-funcionarios.mp4`,
  },
  5: {
    number: 5,
    title: 'Onde ficam as configurações gerais (pedido mínimo, cancelamento, mesas)?',
    url: `${VIDEO_BASE}/05-onde-ficam-as-configuracoes-gerais-v2.mp4`,
  },
  6: {
    number: 6,
    title: 'Como configurar as formas de pagamento e a chave Pix?',
    url: `${VIDEO_BASE}/06-como-configurar-as-formas-de-pagamento-e-a-chave-pix.mp4`,
  },
  7: {
    number: 7,
    title: 'Como receber Pix automático e cartão online pelo Mercado Pago?',
    url: `${VIDEO_BASE}/07-como-receber-pix-automatico-e-cartao-online-pelo-mercado-pago.mp4`,
  },
  8: {
    number: 8,
    title: 'Como configurar a entrega e a retirada?',
    url: `${VIDEO_BASE}/08-como-configurar-a-entrega-e-a-retirada.mp4`,
  },
  9: {
    number: 9,
    title: 'Como cobrar a taxa de entrega por bairro?',
    url: `${VIDEO_BASE}/09-como-cobrar-a-taxa-de-entrega-por-bairro.mp4`,
  },
  10: {
    number: 10,
    title: 'Como chamar um entregador da Uber?',
    url: `${VIDEO_BASE}/10-como-chamar-um-entregador-da-uber.mp4`,
  },
  11: {
    number: 11,
    title: 'Como conectar o WhatsApp e escolher as mensagens?',
    url: `${VIDEO_BASE}/11-como-conectar-o-whatsapp-e-escolher-as-mensagens.mp4`,
  },
  12: {
    number: 12,
    title: 'Como personalizar o app do cliente (logo, cores e banners)?',
    url: `${VIDEO_BASE}/12-como-personalizar-o-app-do-cliente.mp4`,
  },
  13: {
    number: 13,
    title: 'Como criar e organizar as categorias do cardápio?',
    url: `${VIDEO_BASE}/13-como-criar-e-organizar-as-categorias-do-cardapio.mp4`,
  },
  14: { number: 14, title: 'Como cadastrar um produto com foto?', url: `${VIDEO_BASE}/14-como-cadastrar-um-produto-com-foto-v2.mp4` },
  15: {
    number: 15,
    title: 'Como pausar um produto ou vender só em alguns dias e horários?',
    url: `${VIDEO_BASE}/15-como-pausar-um-produto-ou-vender-so-em-alguns-dias-e-horarios.mp4`,
  },
  16: {
    number: 16,
    title: 'Como colocar adicionais em um produto (bacon extra, sem cebola)?',
    url: `${VIDEO_BASE}/16-como-colocar-adicionais-em-um-produto.mp4`,
  },
  17: {
    number: 17,
    title: 'Como fazer tamanhos e pizza com mais de um sabor?',
    url: `${VIDEO_BASE}/17-como-fazer-tamanhos-e-pizza-com-mais-de-um-sabor.mp4`,
  },
  18: {
    number: 18,
    title: 'Para que serve a matéria-prima?',
    url: `${VIDEO_BASE}/18-para-que-serve-a-materia-prima.mp4`,
  },
  19: {
    number: 19,
    title: 'Como escolher os destaques, os mais pedidos e as sugestões do carrinho?',
    url: `${VIDEO_BASE}/19-como-escolher-os-destaques-os-mais-pedidos-e-as-sugestoes-do-carrinho.mp4`,
  },
  20: {
    number: 20,
    title: 'Como divulgar meu cardápio (PDF, QR code e ímã de geladeira)?',
    url: `${VIDEO_BASE}/20-como-divulgar-meu-cardapio-pdf-qr-code-e-ima-de-geladeira.mp4`,
  },
  21: {
    number: 21,
    title: 'Como acompanhar os pedidos no quadro (kanban)?',
    url: `${VIDEO_BASE}/21-como-acompanhar-os-pedidos-no-quadro-kanban.mp4`,
  },
  22: {
    number: 22,
    title: 'Como ligar o alarme de pedido novo?',
    url: `${VIDEO_BASE}/22-como-ligar-o-alarme-de-pedido-novo.mp4`,
  },
  23: {
    number: 23,
    title: 'Como mandar o pedido para o motoboy?',
    url: `${VIDEO_BASE}/23-como-mandar-o-pedido-para-o-motoboy.mp4`,
  },
  24: {
    number: 24,
    title: 'Como confirmar um Pix e como cancelar um pedido?',
    url: `${VIDEO_BASE}/24-como-confirmar-um-pix-e-como-cancelar-um-pedido.mp4`,
  },
  25: {
    number: 25,
    title: 'Onde vejo os pedidos entregues e cancelados e o mapa?',
    url: `${VIDEO_BASE}/25-onde-vejo-os-pedidos-entregues-e-cancelados-e-o-mapa.mp4`,
  },
  26: {
    number: 26,
    title: 'Como lançar um pedido de entrega pelo telefone (PDV)?',
    url: `${VIDEO_BASE}/26-como-lancar-um-pedido-de-entrega-pelo-telefone-pdv.mp4`,
  },
  27: {
    number: 27,
    title: 'Como fazer uma venda de retirada ou de balcão no PDV?',
    url: `${VIDEO_BASE}/27-como-fazer-uma-venda-de-retirada-ou-de-balcao-no-pdv.mp4`,
  },
  28: {
    number: 28,
    title: 'Como cobrar com Pix pelo PDV e mandar o QR code no WhatsApp?',
    url: `${VIDEO_BASE}/28-como-cobrar-com-pix-pelo-pdv-e-mandar-o-qr-code-no-whatsapp.mp4`,
  },
  29: {
    number: 29,
    title: 'Como usar o PDV ao lado do WhatsApp Web (extensão do Chrome)?',
    url: `${VIDEO_BASE}/29-como-usar-o-pdv-ao-lado-do-whatsapp-web.mp4`,
  },
  30: {
    number: 30,
    title: 'Como fazer uma encomenda?',
    url: `${VIDEO_BASE}/30-como-fazer-uma-encomenda.mp4`,
  },
  31: {
    number: 31,
    title: 'Como cadastrar as mesas e o QR code de mesa?',
    url: `${VIDEO_BASE}/31-como-cadastrar-as-mesas-e-o-qr-code-de-mesa.mp4`,
  },
  32: {
    number: 32,
    title: 'Como abrir uma mesa e lançar os pedidos?',
    url: `${VIDEO_BASE}/32-como-abrir-uma-mesa-e-lancar-os-pedidos.mp4`,
  },
  33: {
    number: 33,
    title: 'Como pôr taxa de serviço, couvert, desconto ou transferir uma mesa?',
    url: `${VIDEO_BASE}/33-como-por-taxa-de-servico-couvert-desconto-ou-transferir-uma-mesa.mp4`,
  },
  34: {
    number: 34,
    title: 'Como fechar a conta, receber em partes e dividir o pagamento?',
    url: `${VIDEO_BASE}/34-como-fechar-a-conta-receber-em-partes-e-dividir-o-pagamento.mp4`,
  },
  35: {
    number: 35,
    title: 'Como abrir o caixa e lançar sangria ou suprimento?',
    url: `${VIDEO_BASE}/35-como-abrir-o-caixa-e-lancar-sangria-ou-suprimento-v2.mp4`,
  },
  36: {
    number: 36,
    title: 'Como fechar o caixa e conferir o dinheiro?',
    url: `${VIDEO_BASE}/36-como-fechar-o-caixa-e-conferir-o-dinheiro-v2.mp4`,
  },
  37: {
    number: 37,
    title: 'O que fazer com caixa pendente, como reabrir e como deixar o caixa automático?',
    url: `${VIDEO_BASE}/37-o-que-fazer-com-caixa-pendente-como-reabrir-e-como-deixar-o-caixa-automatico-v2.mp4`,
  },
  38: {
    number: 38,
    title: 'Como calcular o pagamento dos motoboys e dos garçons?',
    url: `${VIDEO_BASE}/38-como-calcular-o-pagamento-dos-motoboys-e-dos-garcons.mp4`,
  },
  39: {
    number: 39,
    title: 'Como lançar contas a pagar e a receber?',
    url: `${VIDEO_BASE}/39-como-lancar-contas-a-pagar-e-a-receber.mp4`,
  },
  40: {
    number: 40,
    title: 'Como controlar o estoque dos produtos?',
    url: `${VIDEO_BASE}/40-como-controlar-o-estoque-dos-produtos.mp4`,
  },
  41: {
    number: 41,
    title: 'Como cadastrar fornecedores e dar entrada de compras?',
    url: `${VIDEO_BASE}/41-como-cadastrar-fornecedores-e-dar-entrada-de-compras.mp4`,
  },
  42: {
    number: 42,
    title: 'Como configurar a emissão de nota fiscal (NFC-e)?',
    url: `${VIDEO_BASE}/42-como-configurar-a-emissao-de-nota-fiscal-nfc-e.mp4`,
  },
  43: {
    number: 43,
    title: 'Como emitir, reimprimir e cancelar uma nota fiscal?',
    url: `${VIDEO_BASE}/43-como-emitir-reimprimir-e-cancelar-uma-nota-fiscal-v2.mp4`,
  },
  44: {
    number: 44,
    title: 'Onde vejo meus clientes e o histórico de pedidos?',
    url: `${VIDEO_BASE}/44-onde-vejo-meus-clientes-e-o-historico-de-pedidos.mp4`,
  },
  45: {
    number: 45,
    title: 'Como bloquear um cliente e responder avaliações?',
    url: `${VIDEO_BASE}/45-como-bloquear-um-cliente-e-responder-avaliacoes.mp4`,
  },
  46: {
    number: 46,
    title: 'Como criar um cupom de desconto ou uma promoção?',
    url: `${VIDEO_BASE}/46-como-criar-um-cupom-de-desconto-ou-uma-promocao.mp4`,
  },
  47: {
    number: 47,
    title: 'Como funciona o cashback e o cartão fidelidade?',
    url: `${VIDEO_BASE}/47-como-funciona-o-cashback-e-o-cartao-fidelidade.mp4`,
  },
  48: {
    number: 48,
    title: 'Como mandar uma campanha no WhatsApp para os meus clientes?',
    url: `${VIDEO_BASE}/48-como-mandar-uma-campanha-no-whatsapp-para-os-meus-clientes.mp4`,
  },
  // specs/0303 T023 (18/12/2026) — bloco L gravado com dados simulados no banco de hml (pedidos fictícios; iFood e
  // 99Food sem loja real; impressão com o programa de verdade e impressora simulada).
  49: {
    number: 49,
    title: 'Como receber os pedidos do iFood no BsDelivery?',
    url: `${VIDEO_BASE}/49-como-receber-os-pedidos-do-ifood-no-bsdelivery.mp4`,
  },
  50: {
    number: 50,
    title: 'Como conectar o 99Food e usar o 99 Entrega?',
    url: `${VIDEO_BASE}/50-como-conectar-o-99food-e-usar-o-99-entrega.mp4`,
  },
  51: {
    number: 51,
    title: 'Como deixar a impressão automática funcionando?',
    url: `${VIDEO_BASE}/51-como-deixar-a-impressao-automatica-funcionando.mp4`,
  },
  52: {
    number: 52,
    title: 'Como tirar os relatórios de vendas, caixa e contas?',
    url: `${VIDEO_BASE}/52-como-tirar-os-relatorios-de-vendas-caixa-e-contas-v2.mp4`,
  },
  53: {
    number: 53,
    title: 'Como ver os gráficos de vendas e faturamento?',
    url: `${VIDEO_BASE}/53-como-ver-os-graficos-de-vendas-e-faturamento-v2.mp4`,
  },
  54: {
    number: 54,
    title: 'Como funciona o meu plano e como pago a assinatura?',
    url: `${VIDEO_BASE}/54-como-funciona-o-meu-plano-e-como-pago-a-assinatura.mp4`,
  },
  55: {
    number: 55,
    title: 'Onde peço ajuda, vejo o manual e mando sugestões?',
    url: `${VIDEO_BASE}/55-onde-peco-ajuda-vejo-o-manual-e-mando-sugestoes.mp4`,
  },
  // specs/0365 T011 (22/12/2026) — pedidos agendados e cardápio do dia.
  56: {
    number: 56,
    title: 'Como receber pedidos agendados e mostrar o cardápio do dia?',
    url: `${VIDEO_BASE}/56-como-receber-pedidos-agendados-e-mostrar-o-cardapio-do-dia.mp4`,
  },
  // specs/0371 (26/12/2026) — importar o cardápio por planilha.
  57: {
    number: 57,
    title: 'Como importar o cardápio por uma planilha?',
    url: `${VIDEO_BASE}/57-como-importar-o-cardapio-por-uma-planilha.mp4`,
  },
  // specs/0381 (31/12/2026) — self-service, balança, comandas e caixa. 05, 14, 35, 36, 37, 43, 52 e 53 regravados
  // com as telas novas, em arquivos "-v2" (os antigos continuam no S3 para a produção até o deploy dessas specs).
  58: {
    number: 58,
    title: 'Como cadastrar um produto vendido por peso?',
    url: `${VIDEO_BASE}/58-como-cadastrar-um-produto-vendido-por-peso.mp4`,
  },
  59: {
    number: 59,
    title: 'Como configurar a balança neste computador?',
    url: `${VIDEO_BASE}/59-como-configurar-a-balanca-neste-computador.mp4`,
  },
  60: {
    number: 60,
    title: 'Como configurar o self-service?',
    url: `${VIDEO_BASE}/60-como-configurar-o-self-service.mp4`,
  },
  61: {
    number: 61,
    title: 'PDV: como vender por quilo no balcão?',
    url: `${VIDEO_BASE}/61-pdv-como-vender-por-quilo-no-balcao.mp4`,
  },
  62: {
    number: 62,
    title: 'PDV: como lançar na comanda do cliente?',
    url: `${VIDEO_BASE}/62-pdv-como-lancar-na-comanda-do-cliente.mp4`,
  },
  63: {
    number: 63,
    title: 'Como atender comandas no Atendimento de mesas?',
    url: `${VIDEO_BASE}/63-como-atender-comandas-no-atendimento-de-mesas.mp4`,
  },
  64: {
    number: 64,
    title: 'Como receber a comanda no caixa?',
    url: `${VIDEO_BASE}/64-como-receber-a-comanda-no-caixa.mp4`,
  },
  65: {
    number: 65,
    title: 'Tablet do garçom: como usar as comandas?',
    url: `${VIDEO_BASE}/65-tablet-do-garcom-como-usar-as-comandas.mp4`,
  },
  66: {
    number: 66,
    title: 'Como receber Pix pela chave da loja no PDV?',
    url: `${VIDEO_BASE}/66-como-receber-pix-pela-chave-da-loja-no-pdv.mp4`,
  },
  67: {
    number: 67,
    title: 'Por que o caixa não fecha com mesa, balcão ou comanda aberta?',
    url: `${VIDEO_BASE}/67-por-que-o-caixa-nao-fecha-com-mesa-balcao-ou-comanda-aberta.mp4`,
  },
  68: {
    number: 68,
    title: 'Como ver quem lançou cada movimento do caixa?',
    url: `${VIDEO_BASE}/68-como-ver-quem-lancou-cada-movimento-do-caixa.mp4`,
  },
};

/** Vídeos de um artigo, na ordem dada; número sem vídeo publicado é erro (o seed não roda pela metade). */
export function helpVideos(...numbers: number[]): HelpArticleVideo[] {
  return numbers.map((number) => {
    const video = HELP_VIDEOS[number];
    if (!video) throw new Error(`Vídeo ${number} ainda não está publicado em HELP_VIDEOS (specs/0303).`);
    return video;
  });
}
