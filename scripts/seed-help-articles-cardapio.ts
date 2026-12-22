/**
 * specs/0105-modulo-ajuda-retaguarda — Fase 2 (grupo "Cardápio", 7 itens). Idempotente via `_id` determinístico.
 *
 * specs/0244 (bloco D, 12/12/2026) — os 7 artigos foram refeitos no formato v2 (`articleV2`): texto simples, capturas
 * reais da loja de demonstração em hml (`v2/cardapio/`), slug público e os vídeos 13 a 19 da specs/0303. As imagens
 * antigas (`retaguarda/cardapio/`) continuam no S3, só não são mais usadas.
 *
 * Uso: npm run seed:help-articles-cardapio
 */
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config({ path: '.env' });

import { HelpArticleModel } from '../src/modules/help/infra/help-article.mongoose.model';
import { articleV2 } from './help-article-v2';
import { helpVideos } from './help-videos';

const MODULE_KEY = 'cardapio';
const MODULE_LABEL = 'Cardápio';
const MODULE_ORDER = 2;
const base = { moduleKey: MODULE_KEY, moduleLabel: MODULE_LABEL, moduleOrder: MODULE_ORDER };

const ARTICLES = [
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-cardapio`,
    itemOrder: 1, itemLabel: 'Cardápio', linkTo: '/menu', title: 'Categorias do cardápio',
    slug: 'categorias-do-cardapio', videos: helpVideos(13),
    para: 'Aqui você cria as categorias, que são as seções do cardápio (Pizzas, Lanches, Bebidas...). A ordem desta tela é a ordem das abas que o cliente vê no app.',
    quem: ['Dono e gerente.', 'Excluir categoria: só o dono.'],
    passos: [
      { t: 'No menu, abra Cardápio > Cardápio. Cada categoria mostra quantos produtos tem.', img: 'cardapio-lista' },
      { t: 'Para criar, digite o nome em "Nova categoria" e clique em "Adicionar". Ela entra no fim da lista, ativa em todos os dias.' },
      { t: 'Para editar, clique no nome da categoria. Dá para trocar o nome e colocar uma imagem em "Adicionar imagem (opcional)".', img: 'cardapio-categoria' },
      { t: 'Em "Dias ativos", clique nos dias para ligar ou desligar: verde é ativo, cinza é inativo. Depois clique em "Salvar".' },
      { t: 'Use as setas ↑ e ↓ para mudar a ordem. A primeira categoria é a primeira aba do app.' },
      { t: 'A chave ao lado de cada categoria esconde a categoria do app, com todos os produtos dela, sem apagar nada. Ligue de novo para voltar a mostrar.' },
    ],
    dicas: [
      'Use dias ativos para um cardápio só de fim de semana. Exemplo: "Pizzas doces" só de sexta a domingo.',
      'Os produtos são cadastrados em Cardápio > Produtos, escolhendo uma destas categorias.',
    ],
    avisos: [
      'A lixeira fica travada enquanto a categoria tiver produtos. Mova ou exclua os produtos antes.',
      '"Categoria tem produtos cadastrados e não pode ser excluída": a categoria ainda tem produto dentro.',
      'Fora dos dias ativos, a categoria some do app, mesmo com produtos disponíveis dentro.',
    ],
    relacao: ['Produtos: cada produto fica em uma categoria.', 'Acessórios > Cardápio: o PDF segue a mesma ordem das categorias.'],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-produtos`,
    itemOrder: 2, itemLabel: 'Produtos', linkTo: '/products', title: 'Produtos: cadastro, foto, pausa e adicionais',
    slug: 'produtos', videos: helpVideos(14, 15, 16, 56),
    para: 'Aqui você cadastra o que vende: nome, descrição, preço e foto. Também pausa um produto que acabou, limita dias e horários e coloca adicionais, como bacon extra ou sem cebola.',
    quem: ['Dono e gerente.', 'Excluir produto: só o dono.'],
    passos: [
      { t: 'No menu, abra Cardápio > Produtos. Use "Buscar por nome" e "Pesquisar" para achar um produto.', img: 'produtos-lista' },
      { t: 'Acabou o produto? Desligue a chave "Disponível" na lista. Ele some do app na hora. Ligue de novo quando chegar.' },
      { t: 'Para criar, clique no "+". Para mudar um produto, clique nos três pontinhos (⋮) da linha e em "Alterar".' },
      { t: 'Na aba "Básico", preencha o nome, a descrição, a "Categoria de menu" e o "Preço (R$)".', img: 'produtos-basico' },
      { t: 'Em "Fotos", clique em "Enviar foto" ou cole um link em "Adicionar por link". São até 5 fotos. A marcada como "Principal" é a que aparece no app.' },
      { t: 'Na aba "Disponibilidade", em "Dias ativos deste item", deixe verde só os dias em que o produto é vendido. Para limitar o horário, ligue "Este item deve ser exibido apenas em um horário específico" e preencha "Horário início" e "Horário fim".', img: 'produtos-disponibilidade' },
      { t: 'Na aba "Adicionais", clique em "Adicionar grupo". Dê o nome, escolha o "Tipo" (Adicionar cobra um valor a mais; Remover tira um ingrediente, sem preço) e preencha "Mín. seleções" e "Máx. seleções".' },
      { t: 'Em cada grupo, clique em "Adicionar opção" e preencha o "Nome da opção" e o "Preço adicional (R$)". A opção pode ser Manual, "Produto vinculado" ou "Matéria-prima vinculada".', img: 'produtos-adicionais' },
      { t: 'Clique em "Salvar". O produto aparece na lista e no app.' },
    ],
    dicas: [
      'Foto: o ideal é quadrada, com até 1080×1080 pixels.',
      'No ⋮, "Copiar" cria um produto parecido, já com os adicionais, sem digitar tudo de novo.',
      'Marque "Obrigatório" quando o cliente precisa escolher algo no grupo. Exemplo: o tamanho.',
      'Grupo que se repete em vários produtos (tamanho, sabores, bordas)? Crie uma vez em Cardápio > Grupos de Adicionais e use "Vincular grupo reutilizável".',
      'A aba "Fiscal" só é necessária se você emite nota fiscal.',
    ],
    avisos: [
      '"Nome é obrigatório", "Categoria é obrigatória" ou "Preço é obrigatório": preencha o campo na aba "Básico".',
      '"Preço deve ser maior que zero": o preço não pode ser 0.',
      '"a quantidade de opções cadastradas precisa ser maior ou igual ao máximo de seleções": o máximo do grupo é maior que o número de opções. Diminua o máximo ou cadastre mais opções.',
      '"Produto já foi usado em algum pedido e não pode ser excluído": desligue "Disponível" em vez de excluir.',
      'Fora dos dias e do horário escolhidos, o produto some do app sozinho e volta na hora certa.',
      // specs/0365 T011 — cardápio do dia no pedido agendado.
      'Com pedidos agendados ligados (Restaurante > Entrega), o cliente que agenda para outro dia vê o cardápio daquele dia. Exemplo: marmita de frango só na segunda e de peixe só na terça. Se ele trocar de dia com a sacola cheia, o app tira os itens que não são vendidos no novo dia e avisa.',
    ],
    relacao: [
      'Cardápio: as categorias do produto.',
      'Grupos de Adicionais: grupos prontos para usar em vários produtos.',
      'Matéria-prima: ingrediente com preço único, usado como opção de adicional.',
    ],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-materia-prima`,
    itemOrder: 3, itemLabel: 'Matéria-prima', linkTo: '/raw-materials', title: 'Matéria-prima',
    slug: 'materia-prima', videos: helpVideos(18),
    para: 'Matéria-prima é o ingrediente: queijo, bacon, gorgonzola... Ela vira opção de adicional com um preço único em todo o cardápio e pode ter o estoque controlado.',
    quem: ['Dono e gerente.', 'Excluir matéria-prima: só o dono.'],
    passos: [
      { t: 'No menu, abra Cardápio > Matéria-prima.', img: 'materia-prima-lista' },
      { t: 'Clique no "+". Preencha o "Nome", o "Preço padrão (R$)" e a "Unidade de medida" (exemplo: kg, un, porção). A foto e a "Descrição" são opcionais e aparecem na opção do adicional.', img: 'materia-prima-form' },
      { t: 'Para controlar o estoque, ligue "Controlar estoque desta matéria-prima" e preencha o "Estoque mínimo (alerta)". Clique em "Salvar".' },
      { t: 'Para usar no produto: em Cardápio > Produtos, abra o produto, vá na aba "Adicionais", clique em "Adicionar opção", escolha "Matéria-prima vinculada" e a matéria-prima.' },
      { t: 'O "Preço adicional (R$)" vem travado, com o preço da matéria-prima. Clique em "Salvar" no produto.', img: 'materia-prima-vinculada' },
    ],
    dicas: [
      'Escreva a unidade sempre do mesmo jeito (kg, un, L). Assim os relatórios não separam a mesma coisa em duas.',
      'A chave "Ativo" na lista tira a matéria-prima de uso sem apagar.',
    ],
    avisos: [
      'Mudar o "Preço padrão" muda o preço em todos os produtos que usam a matéria-prima.',
      'No estoque, a matéria-prima só sai quando o cliente escolhe como adicional. Não existe ficha técnica.',
      '"Nome é obrigatório" ou "Unidade de medida é obrigatória": preencha o campo.',
      '"Matéria-prima já foi usada em algum produto e não pode ser excluída": desligue "Ativo" em vez de excluir.',
    ],
    relacao: ['Produtos: a aba "Adicionais" usa a matéria-prima.', 'Estoque: a posição e o pedido de compra das matérias-primas com estoque controlado.'],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-grupos-adicionais`,
    itemOrder: 4, itemLabel: 'Grupos de Adicionais', linkTo: '/additional-groups', title: 'Grupos de adicionais: tamanhos e sabores',
    slug: 'grupos-de-adicionais', videos: helpVideos(17),
    para: 'Aqui ficam os grupos reutilizáveis, como tamanhos, sabores e bordas. Você cria uma vez e usa em vários produtos. Alterar o grupo aqui muda em todos eles.',
    quem: ['Dono e gerente.', 'Excluir grupo: só o dono.'],
    passos: [
      { t: 'No menu, abra Cardápio > Grupos de Adicionais. A lista mostra o tipo, se é obrigatório, o mínimo e o máximo e quantas opções o grupo tem.', img: 'grupos-lista' },
      { t: 'Clique no "+". Preencha o "Nome do grupo", o "Tipo", a "Mín. seleções" e a "Máx. seleções". Marque "Obrigatório" se o cliente tem que escolher.' },
      { t: 'Clique em "Adicionar opção" para cada escolha e preencha o "Nome da opção" e o "Preço adicional (R$)". Exemplo de pizza com até 2 sabores: obrigatório, mínimo 1 e máximo 2, uma opção por sabor.', img: 'grupos-form' },
      { t: 'Clique em "Salvar".' },
      { t: 'Para usar: em Cardápio > Produtos, abra o produto, vá na aba "Adicionais" e escolha o grupo em "Vincular grupo reutilizável". Clique em "Salvar".' },
    ],
    dicas: [
      'Tamanho: cada tamanho soma o seu "Preço adicional" ao preço do produto. Exemplo: média +R$ 10, grande +R$ 20.',
      'Marcar "Obrigatório" põe o mínimo em 1. Desmarcar volta o mínimo para 0.',
      'Fez um grupo dentro de um produto e quer usar em outros? No produto, clique em "Transformar em reutilizável".',
    ],
    avisos: [
      'O sistema não faz média de preço entre sabores. Cada sabor tem o seu próprio "Preço adicional".',
      'O máximo de seleções não pode ser maior que o número de opções.',
      'Desligar "Ativo" não tira o grupo dos produtos que já usam. Só impede vincular em produtos novos.',
      '"Grupo de adicionais já foi usado em algum produto e não pode ser excluído": desligue "Ativo" em vez de excluir.',
    ],
    relacao: ['Produtos: onde o grupo é vinculado.', 'Matéria-prima: uma opção do grupo pode usar uma matéria-prima.'],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-destaques`,
    itemOrder: 5, itemLabel: 'Destaques', linkTo: '/highlights', title: 'Destaques do cardápio',
    slug: 'destaques', videos: helpVideos(19),
    para: 'Destaques é a vitrine no topo do cardápio do app. Use para mostrar o que você mais quer vender.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'Em Cardápio > Produtos, abra o produto (⋮ > "Alterar") e vá na aba "Disponibilidade".' },
      { t: 'Em "Vitrine no app do cliente", ligue "Aparecer em Destaques" e clique em "Salvar".', img: 'vitrine-produto' },
      { t: 'Para mudar a ordem, abra Cardápio > Destaques e use as setas ↑ e ↓. A ordem daqui é a ordem no app.', img: 'destaques-lista' },
      { t: 'No app do cliente, os produtos aparecem na seção "Destaques".', img: 'app-vitrine' },
    ],
    dicas: ['Lançamentos e produtos com mais lucro são bons destaques.', 'A seção só aparece no app se "Mostrar destaques" estiver ligado em Restaurante > App do cliente.'],
    avisos: ['A tela Destaques só mostra e ordena. Para tirar um produto, desligue "Aparecer em Destaques" no cadastro dele.', 'Produto indisponível não aparece no app, mesmo marcado como destaque.'],
    relacao: ['Mais pedidos e Peça também: funcionam do mesmo jeito.', 'Restaurante > App do cliente: liga e desliga as seções da vitrine.'],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-mais-pedidos`,
    itemOrder: 6, itemLabel: 'Mais pedidos', linkTo: '/products/best-sellers', title: 'Mais pedidos',
    slug: 'mais-pedidos', videos: helpVideos(19),
    para: 'Mostra a seção "Mais pedidos" no cardápio do app, com a etiqueta "Mais pedido" na foto. É você quem escolhe os produtos.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'Em Cardápio > Produtos, abra o produto (⋮ > "Alterar") e vá na aba "Disponibilidade".' },
      { t: 'Em "Vitrine no app do cliente", ligue "Aparecer em mais pedidos" e clique em "Salvar".' },
      { t: 'Para mudar a ordem, abra Cardápio > Mais pedidos e use as setas ↑ e ↓.', img: 'mais-pedidos-lista' },
    ],
    dicas: ['Dá para usar para dar visibilidade a um produto novo.'],
    avisos: ['O sistema não calcula os mais pedidos pelas vendas. Só aparece o que você marcar.', 'Para tirar um produto da lista, desligue "Aparecer em mais pedidos" no cadastro dele.'],
    relacao: ['Destaques e Peça também: funcionam do mesmo jeito.', 'Restaurante > App do cliente: liga e desliga as seções da vitrine.'],
  }),
  articleV2({
    ...base, id: `help-retaguarda-${MODULE_KEY}-peca-tambem`,
    itemOrder: 7, itemLabel: 'Peça também', linkTo: '/products/cart-suggestions', title: 'Peça também: sugestões no carrinho',
    slug: 'peca-tambem', videos: helpVideos(19),
    para: 'Sugere produtos no carrinho do cliente, antes de ele fechar o pedido. Bom para vender uma bebida ou uma sobremesa a mais.',
    quem: ['Dono e gerente.'],
    passos: [
      { t: 'Em Cardápio > Produtos, abra o produto (⋮ > "Alterar") e vá na aba "Disponibilidade".' },
      { t: 'Em "Vitrine no app do cliente", ligue "Aparecer em peça também" e clique em "Salvar".' },
      { t: 'Para mudar a ordem, abra Cardápio > Peça também e use as setas ↑ e ↓.', img: 'peca-tambem-lista' },
    ],
    dicas: ['Prefira itens baratos e fáceis de somar ao pedido, como bebida e sobremesa.'],
    avisos: ['Para tirar um produto das sugestões, desligue "Aparecer em peça também" no cadastro dele.'],
    relacao: ['Destaques e Mais pedidos: funcionam do mesmo jeito.'],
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
