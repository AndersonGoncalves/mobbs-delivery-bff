/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 9 (grupo "Acessórios", 7 itens desde a specs/0371). Mesmo molde de
 * `seed-help-articles-restaurante.ts`. Idempotente via `_id` determinístico.
 *
 * Uso: npm run seed:help-articles-acessorios
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'acessorios';
const MODULE_LABEL = 'Acessórios';
const MODULE_ORDER = 9;

const ARTICLES = [
  // specs/0244 (bloco D, 12/12/2026) — versão 2 (capturas da loja de demonstração em v2/acessorios, slug e vídeo 20).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-cardapio-pdf`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 1, itemLabel: 'Cardápio', linkTo: '/menu/pdf', title: 'Cardápio em PDF',
    slug: 'cardapio-em-pdf', videos: helpVideos(20),
    para: 'Gera o cardápio em PDF, pronto para imprimir ou mandar para o cliente. Ele sai sempre com o cardápio atual.',
    quem: ['Dono, gerente, financeiro e garçom.'],
    passos: [
      { t: 'No menu, abra Acessórios > Cardápio. O PDF é gerado sozinho, sem clicar em nada.' },
      { t: 'No computador, o PDF abre na própria tela. Use os botões do leitor de PDF para baixar ou imprimir.' },
      { t: 'No celular, aparece "Cardápio em PDF pronto". Clique em "Abrir PDF" ou em "Baixar PDF".', img: 'cardapio-pdf' },
      { t: 'O PDF traz o nome da loja, o endereço, o WhatsApp, o QR code do app e os produtos de cada categoria, com foto, descrição e preço.', img: 'cardapio-pdf-pagina' },
    ],
    dicas: ['Mudou um preço ou um produto? Abra a tela de novo e baixe outro PDF.', 'O endereço e o WhatsApp vêm de Restaurante > Perfil.'],
    avisos: [
      'Só entram categorias ativas e produtos disponíveis com "Cardápio do salão (QR Code, PDF e totem)" ligado no cadastro do produto.',
      '"Não foi possível gerar o PDF do cardápio.": atualize a página.',
    ],
    relacao: ['Cardápio > Cardápio: a ordem das categorias do PDF.', 'Cardápio > Produtos: aba "Disponibilidade", em "Em quais cardápios aparece".'],
  }),
  // specs/0371 (26/12/2026) — importar o cardápio por planilha (capturas da loja Açaí da Praia em v2/acessorios, vídeo 57).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-importar-cardapio`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 2, itemLabel: 'Importar cardápio', linkTo: '/menu/import', title: 'Importar cardápio (planilha do Excel)',
    slug: 'importar-cardapio', videos: helpVideos(57),
    para: 'Cadastra o cardápio inteiro de uma vez por uma planilha do Excel: categorias, produtos, preços e grupos de adicionais. Também serve para atualizar preços de muitos produtos de uma vez.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'No menu, abra Acessórios > Importar cardápio.', img: 'importar-cardapio' },
      { t: 'Clique em "Baixar planilha modelo". O arquivo vem com as abas "Como preencher", "Produtos" e "Adicionais", já com linhas de exemplo.' },
      { t: 'Na aba "Produtos", preencha uma linha por produto. As colunas com * são obrigatórias: "Categoria", "Nome" e "Preço" (com vírgula nos centavos, ex.: 29,90). "Vende no delivery", "Vende no salão" e "Disponível" aceitam Sim ou Não; vazio = Sim.' },
      { t: 'Na coluna "Grupos de adicionais", escreva os nomes dos grupos da aba "Adicionais", separados por ponto e vírgula (;).' },
      { t: 'Na aba "Adicionais", preencha uma linha por opção, repetindo o nome do grupo. "Mínimo" e "Máximo" valem para o grupo inteiro: basta preencher na primeira linha. Mínimo 1 ou mais = o cliente é obrigado a escolher.' },
      { t: 'Apague as linhas de exemplo, salve a planilha e clique em "Enviar planilha".' },
      { t: 'Aparece a "Prévia da importação": quantas categorias, produtos e grupos serão criados ou atualizados. Se houver erro, ele aparece com a aba e a linha (ex.: "Produtos, linha 4: preço obrigatório"), o botão "Importar cardápio" fica desligado e nada é gravado.', img: 'importar-cardapio-previa' },
      { t: 'Sem erros, confira os números e clique em "Importar cardápio". No fim, clique em "Ver produtos" para conferir.' },
    ],
    dicas: [
      'Produto com o mesmo nome na mesma categoria de um que já existe é atualizado, nunca duplicado. Dá para mandar a planilha de novo só com os preços novos.',
      'Célula opcional vazia mantém o valor que o produto já tem.',
      'Os produtos entram sem foto: depois, abra cada um em Cardápio > Produtos e coloque a foto.',
    ],
    avisos: [
      'A importação não apaga nada: categorias, produtos e grupos que não estão na planilha continuam como estão.',
      '"A planilha precisa ter a aba "Produtos"": use a planilha modelo, sem mudar o nome das abas nem dos títulos das colunas.',
      '"Não foi possível ler o arquivo": salve a planilha no formato do Excel (.xlsx) e envie de novo.',
      'No máximo 2.000 produtos e 2.000 opções de adicionais por planilha.',
    ],
    relacao: ['Cardápio > Produtos: fotos, disponibilidade e o restante de cada produto.', 'Cardápio > Grupos de Adicionais: os grupos criados pela planilha aparecem lá.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-qr-code-app`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 3, itemLabel: 'QR Code do app', linkTo: '/settings/qr-code', title: 'QR Code do app',
    slug: 'qr-code-do-app', videos: helpVideos(20),
    para: 'O QR code que abre o cardápio da sua loja no celular do cliente, para pedidos de entrega e de retirada no balcão.',
    quem: ['Dono, gerente, financeiro e garçom.'],
    passos: [
      { t: 'No menu, abra Acessórios > QR Code do app.' },
      { t: 'Clique em "Imprimir QR Code" para imprimir, ou em "Salvar imagem QR Code" para baixar a imagem e usar em outras artes.', img: 'qr-code-app' },
      { t: 'Embaixo do QR code está o link da loja. Ele também pode ser mandado no WhatsApp e nas redes sociais.' },
    ],
    dicas: ['Cole o QR code no balcão, na embalagem, no panfleto e nas redes sociais.'],
    avisos: ['"Não foi possível gerar o QR code.": atualize a página.', 'Este QR code é para entrega e retirada. Para as mesas, use Acessórios > QR Code de mesa.', 'Trocar o código da loja (em Restaurante > Onboarding) muda o link, e os QR codes já impressos param de funcionar.'],
    relacao: ['Ímã de geladeira: usa o mesmo QR code numa arte pronta.', 'Restaurante > Onboarding: o link e o código da loja.'],
  }),
  // specs/0244 (bloco G, 12/12/2026) — versão 2 (captura em v2/acessorios, slug público e vídeo 31). Corrige a versão
  // antiga: a página do QR de mesa (`PublicTableMenuPage`) só mostra o cardápio; o cliente não escolhe mesa nem faz pedido.
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-qr-code-mesa`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 4, itemLabel: 'QR Code de mesa', linkTo: '/settings/table-qr-code', title: 'QR Code de mesa',
    slug: 'qr-code-de-mesa', videos: helpVideos(31),
    para: 'O QR code que abre o cardápio da loja no celular do cliente, para ele consultar na mesa. Não precisa de login nem do app.',
    quem: ['Dono, gerente, financeiro e garçom.'],
    passos: [
      { t: 'No menu, abra Acessórios > QR Code de mesa.' },
      { t: 'Clique em "Imprimir QR Code" para imprimir, ou em "Salvar imagem QR Code" para baixar a imagem. Cole perto das mesas.', img: 'qr-code-mesa' },
      { t: 'Embaixo do QR code está o link do cardápio de mesa.' },
    ],
    dicas: ['Um QR code só serve para todas as mesas.'],
    avisos: [
      'Por este QR code o cliente só vê o cardápio. Ele não faz pedido: o pedido é lançado pelo garçom no Atendimento de mesas.',
      'Este QR code é para as mesas. Para entrega e retirada, use Acessórios > QR Code do app.',
      '"Não foi possível gerar o QR code.": atualize a página.',
    ],
    relacao: ['Pedido > Atendimento de mesas: onde o garçom lança os pedidos.', 'Restaurante > Mesas: o cadastro das mesas.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-ima-geladeira`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 5, itemLabel: 'Ímã de geladeira', linkTo: '/fridge-magnet', title: 'Ímã de geladeira',
    slug: 'ima-de-geladeira', videos: helpVideos(20),
    para: 'Monta a arte de um ímã de geladeira com o QR code do cardápio, para imprimir e entregar junto com o pedido.',
    quem: ['Dono, gerente, financeiro e garçom.'],
    passos: [
      { t: 'No menu, abra Acessórios > Ímã de geladeira.' },
      { t: 'Em "Imagem de fundo", clique em "Procurar imagem" e escolha a imagem. Para tirar, clique em "Remover imagem".' },
      { t: 'Escreva a "Descrição do ímã de geladeira" e escolha a "Cor dos textos do ímã de geladeira". Confira tudo na "Prévia".', img: 'ima-geladeira' },
      { t: 'Clique em "Salvar imagem do ímã" para baixar a arte, ou em "Imprimir".' },
    ],
    dicas: ['O nome da loja, o QR code, o link e o WhatsApp entram sozinhos. O WhatsApp vem do telefone em Restaurante > Perfil.', 'Leve a imagem baixada para a gráfica.'],
    avisos: [
      'A arte do ímã não fica salva no sistema. Guarde a imagem que você baixou.',
      '"Permita a abertura da janela de impressão.": o navegador bloqueou a janela. Libere as janelas (pop-ups) deste site e clique em "Imprimir" de novo.',
    ],
    relacao: ['QR Code do app: o mesmo QR code, sem a arte.'],
  }),
  // specs/0244 (13/12/2026) — versão 2 (captura em v2/acessorios e slug público; sem vídeo).
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-automacao-instagram`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 6, itemLabel: 'Automação Instagram', linkTo: '/settings/instagram-automation', title: 'Automação Instagram (postagens agendadas)',
    slug: 'automacao-instagram',
    para: 'Agenda postagens no Instagram da loja. Você escolhe a imagem, o texto e o horário, e a postagem sai sozinha na hora marcada.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'Antes, a loja precisa ter uma conta comercial no Instagram, ligada à Página da loja no Facebook.' },
      { t: 'No menu, abra Acessórios > Automação Instagram e clique em "Autorizar no Facebook". A autorização abre em outra aba: entre com a conta do Facebook da loja e autorize.', img: 'automacao-instagram' },
      { t: 'Na outra aba aparece "Conta vinculada com sucesso!". Feche essa aba e atualize a tela. Aparece "Instagram conectado como @" e o nome da conta.' },
      { t: 'Em "Agendamentos", clique em "+ Agendar Postagem". Escolha a "Data da postagem", clique em "Selecionar imagem", escreva o "Texto da postagem" e clique em "Criar Agendamento".' },
      { t: 'A lista mostra cada postagem com a "Situação": "Agendado", "Publicado" ou "Falhou".' },
      { t: 'Para cancelar uma postagem ainda "Agendado", clique na lixeira da linha e em "Cancelar agendamento".' },
    ],
    dicas: ['O texto da postagem aceita até 2.200 letras.', 'Passe o mouse em "Falhou" para ver o motivo.'],
    avisos: [
      '"O navegador bloqueou a nova aba.": libere as janelas (pop-ups) deste site e clique em "Autorizar no Facebook" de novo.',
      '"A conexão com o Instagram está indisponível no momento.": fale com o suporte.',
      'Postagem "Publicado" ou "Falhou" não pode mais ser cancelada.',
      '"Desvincular" tira a conta: as postagens ainda agendadas vão falhar.',
    ],
    relacao: ['Ajuda > Suporte: se precisar de ajuda para ligar o Instagram à Página do Facebook.'],
  }),
  articleV2({
    id: `help-retaguarda-${MODULE_KEY}-sugestao-impressoras`, moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER,
    itemOrder: 7, itemLabel: 'Sugestão de Impressoras', linkTo: '/printer-suggestions', title: 'Sugestão de Impressoras',
    slug: 'sugestao-de-impressoras',
    para: 'Mostra modelos de impressora térmica usados por outras lojas, com o link para comprar.',
    quem: ['Dono, gerente, financeiro e garçom.'],
    passos: [
      { t: 'No menu, abra Acessórios > Sugestão de Impressoras. Os modelos aparecem em dois grupos: "Impressoras Térmicas (Computador)" e "Impressoras Térmicas (Celular)".', img: 'sugestao-de-impressoras' },
      { t: 'Clique em "Clique aqui para comprar", ao lado do modelo. A página de compra abre em outra aba.' },
    ],
    dicas: ['A impressora de computador é a usada pela Impressão Automática.'],
    avisos: ['A lista é só uma sugestão. Outros modelos de impressora térmica também podem funcionar.'],
    relacao: ['Aplicativos > Impressão Automática: imprime os pedidos sozinho no computador ligado à impressora.'],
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
