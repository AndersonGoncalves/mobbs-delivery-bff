import { BusinessType } from './business-type';
import { appImageUrl } from './default-image-url';

interface DefaultCatalogProduct {
  name: string;
  description?: string;
  price: number;
  /**
   * specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-12 — nomes (não ids, que só
   * existem depois de criados) de `DefaultCatalogAdditionalGroupTemplate` do mesmo catálogo a
   * vincular (`templateId`) neste produto — resolvido em `seedDefaultCatalog.ts` depois de criar
   * todos os templates. Ausente/vazio = produto sem grupos de adicionais (comportamento default,
   * igual a todo o resto do seed — script continua sem vincular automaticamente por padrão,
   * decisão confirmada com o usuário).
   */
  linkedAdditionalGroupTemplateNames?: string[];
  /** specs/0049-catalogo-padrao-bebidas-reais REQ-17 — só os produtos com foto real publicada em
   * `app-imagens/` usam; os demais nascem sem `imageUrl` (caem no `defaultProductImageUrl` do
   * restaurante, igual qualquer produto sem foto própria). */
  imageUrl?: string;
  /** specs/0049-catalogo-padrao-bebidas-reais REQ-17 — `true` nos produtos pensados pra
   * aparecerem como opção vinculável em grupos de adicionais (REQ-18). Ausente = `false`
   * (default de `NewProductInput`), igual a todo o resto do seed. */
  availableAsAdditional?: boolean;
}

interface DefaultCatalogAdditionalGroupTemplateOption {
  name: string;
  priceDelta: number;
  /**
   * specs/0049-catalogo-padrao-bebidas-reais REQ-18 — nome (não id) de um `DefaultCatalogProduct`
   * do mesmo catálogo a vincular (`linkedProductId`) — resolvido em `seedDefaultCatalog.ts`
   * depois de criar todos os produtos (mesmo mecanismo de `linkedAdditionalGroupTemplateNames`,
   * na direção oposta: lá é produto -> template, aqui é opção de template -> produto). Ausente =
   * opção em texto puro, sem vínculo (comportamento default, igual antes desta spec).
   */
  linkedProductName?: string;
  /**
   * Diferente de `name`/`priceDelta` (sempre resolvidos "ao vivo" a partir do produto vinculado),
   * `imageUrl` da opção é um campo independente — só copiado automaticamente do produto no momento
   * em que o operador vincula pela retaguarda web (client-side); o seed não passa por essa UI,
   * então precisa vir preenchido aqui, batendo com o `imageUrl` do `DefaultCatalogProduct` de mesmo
   * `linkedProductName`, senão a opção nasce sem foto mesmo com o produto vinculado tendo uma.
   */
  imageUrl?: string;
}

interface DefaultCatalogAdditionalGroupTemplate {
  name: string;
  type: 'adicionar' | 'remover';
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: DefaultCatalogAdditionalGroupTemplateOption[];
}

interface DefaultCatalogCategory {
  categoryName: string;
  products: DefaultCatalogProduct[];
}

export interface DefaultCatalog {
  categories: DefaultCatalogCategory[];
  additionalGroupTemplates: DefaultCatalogAdditionalGroupTemplate[];
}

// specs/0049-catalogo-padrao-bebidas-reais REQ-17 — 12 produtos de bebida reais, validados
// manualmente pelo usuário em produção ("Bs Delivery") e replicados aqui: substituem as
// opções em texto puro sem vínculo de REFRIGERANTES_TEMPLATE/BEBIDAS_TEMPLATE (ver
// `linkedProductName` nelas, REQ-18) por produtos de verdade, vinculáveis em qualquer grupo de
// adicionais do restaurante (`availableAsAdditional: true`), do mesmo jeito que o usuário fez.
// Todos com foto real publicada em `app-imagens/` — os nomes aqui precisam bater exatamente com
// `linkedProductName` (e o `imageUrl`, repetido) nos templates abaixo.
function bebidasProducts(): DefaultCatalogProduct[] {
  return [
    {
      name: 'Coca-Cola 1 litro',
      price: 10,
      availableAsAdditional: true,
      imageUrl: appImageUrl('coca-cola-1l.jpeg'),
    },
    {
      name: 'Guaraná Antarctica 1 litro',
      price: 8,
      availableAsAdditional: true,
      imageUrl: appImageUrl('guarana-antarctica-1l.jpeg'),
    },
    { name: 'Fanta Laranja 1 litro',
      price: 8,
      availableAsAdditional: true,
      imageUrl: appImageUrl('fanta-laranja-1l.jpeg'),
     },
    { name: 'Fanta Uva 1 litro',
      price: 8,
      availableAsAdditional: true,
      imageUrl: appImageUrl('fanta-uva-1l.webp'),
    },
    { name: 'Sprite 1 litro',
      price: 8,
      availableAsAdditional: true,      
      imageUrl: appImageUrl('sprite-1l.jpeg'),
    },
    { name: 'Coca-Cola lata 350ml',
      price: 6,
      availableAsAdditional: true,
      imageUrl: appImageUrl('coca-cola-350ml.jpeg'),
    },
    { name: 'Guaraná Antarctica lata 350ml',
      price: 5.5,
      availableAsAdditional: true,
      imageUrl: appImageUrl('guarana-antarctica-350ml.jpeg'),
    },
    { name: 'Fanta Laranja lata 350ml',
      price: 5.5,
      availableAsAdditional: true,
      imageUrl: appImageUrl('fanta-laranja-350ml.jpeg'),
    },
    { name: 'Fanta Uva lata 350ml',
      price: 5.5,
      availableAsAdditional: true,
      imageUrl: appImageUrl('fanta-uva-350ml.jpeg'),
    },
    { name: 'Sprite lata 350ml',
      price: 5.5,
      availableAsAdditional: true,
      imageUrl: appImageUrl('sprite-350ml.jpeg'),
    },
    { name: 'Água indaiá com gás 500ml',
      price: 3.5,
      availableAsAdditional: true,
      imageUrl: appImageUrl('agua-indaia-com-gas-500ml.jpeg'),
    },
    { name: 'Água indaiá sem gás 500ml',
      price: 3,
      availableAsAdditional: true,
      imageUrl: appImageUrl('agua-indaia-sem-gas-500ml.jpeg'),
    },
  ];
}

// specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-11 — mesmas 3 categorias, sempre
// nesta ordem, depois da categoria própria do tipo de negócio, pra todos os 6 tipos. "Bebidas" tem os
// 12 produtos reais de `bebidasProducts()` (specs/0049-catalogo-padrao-bebidas-reais). "Lanches" e
// "Sobremesas" ganharam os produtos básicos abaixo (pedido do usuário: principais lanches e sobremesas no
// cadastro, pra todo ramo de atividade). Preços são padrão de partida, editáveis na retaguarda.
const LANCHES_PADRAO: DefaultCatalogProduct[] = [
  { name: 'Coxinha de frango',
    description: 'Massa crocante recheada com frango desfiado.',
    price: 6,
    imageUrl: appImageUrl('coxinha-frango.jpeg'),
  },
  { name: 'Risole de carne',
    description: 'Massa de batata recheada com carne moída temperada.',
    price: 6,
    imageUrl: appImageUrl('risole-carne.jpeg'),
  },
  { name: 'Kibe',
    description: 'Kibe frito, crocante por fora e macio por dentro.',
    price: 6,
    imageUrl: appImageUrl('kibe.jpeg'),
  },
  { name: 'Pão de queijo',
    description: 'Porção com 3 unidades.',
    price: 6,
    imageUrl: appImageUrl('pao-de-queijo.jpeg'),
  },
  { name: 'Empada de frango',
    description: 'Massa amanteigada com recheio de frango.',
    price: 7,
    imageUrl: appImageUrl('empada-frango.jpeg'),
  },
];

const SOBREMESAS_PADRAO: DefaultCatalogProduct[] = [
  { name: 'Pudim de leite',
    description: 'Pudim de leite condensado com calda de caramelo.',
    price: 9,
    imageUrl: appImageUrl('pudim-leite.jpeg'),
  },
  { name: 'Brigadeiro',
    description: 'Unidade de brigadeiro gourmet.',
    price: 3,
    imageUrl: appImageUrl('brigadeiro.jpeg'),
  },
  { name: 'Mousse de maracujá',
    description: 'Mousse cremoso de maracujá.',
    price: 8,
    imageUrl: appImageUrl('mousse-maracuja.jpeg'),
  },
  { name: 'Torta de limão',
    description: 'Fatia de torta de limão com merengue.',
    price: 10,
    imageUrl: appImageUrl('torta-limao.jpeg'),
  },
];

function extraCategories(): DefaultCatalogCategory[] {
  return [
    { categoryName: 'Lanches', products: LANCHES_PADRAO },
    { categoryName: 'Bebidas', products: bebidasProducts() },
    { categoryName: 'Sobremesas', products: SOBREMESAS_PADRAO },
  ];
}

type CommonCategoryName = 'Lanches' | 'Bebidas' | 'Sobremesas';

/** specs/0325-catalogo-padrao-por-ramo — só as categorias comuns que fazem sentido no ramo (ex.: salgados só em
 * pastelaria/lanches/restaurante; açaí sem sobremesas). A ordem segue a de `extraCategories()`. */
function commonCategories(...names: CommonCategoryName[]): DefaultCatalogCategory[] {
  return extraCategories().filter((category) => names.includes(category.categoryName as CommonCategoryName));
}

/** specs/0249 S40 — produtos das categorias comuns (Lanches/Bebidas/Sobremesas) que todo ramo já recebeu no
 * cadastro. Servem para achar a foto original de produto de loja antiga mesmo quando o ramo deixou de trazer a
 * categoria (ex.: Açaí/Sorveteria sem "Lanches" desde o S19). */
export function sharedDefaultCatalogProducts(): DefaultCatalogProduct[] {
  return extraCategories().flatMap((category) => category.products);
}

// Template reaproveitável de Sabores de Pizza (Obrigatório escolher exatamente 2)
const SABORES_PIZZA_TEMPLATE: DefaultCatalogAdditionalGroupTemplate = {
  name: 'Sabores da Pizza',
  type: 'adicionar',
  required: true,
  minSelections: 2,
  maxSelections: 2,
  options: [
    { name: 'Mussarela',
      priceDelta: 0,
      imageUrl: appImageUrl('pizza-mussarela.jpeg')
    },
    { name: 'Mista',
      priceDelta: 0,
      imageUrl: appImageUrl('pizza-mista.jpeg')
    },
    { name: 'Calabresa',
      priceDelta: 0,
      imageUrl: appImageUrl('pizza-calabresa.jpeg')
    },
    { name: 'Frango',
      priceDelta: 0,
      imageUrl: appImageUrl('pizza-frango.jpeg')
    },
    { name: 'Carne do Sol',
      priceDelta: 10,
      imageUrl: appImageUrl('pizza-carne-do-sol.jpeg')
    },
  ],
};

// Template reaproveitável de Refrigerantes 1 Litro — specs/0049-catalogo-padrao-bebidas-reais
// REQ-18/REQ-19: opções agora vinculadas (`linkedProductName`) aos produtos reais de
// `bebidasProducts()`, preços atualizados pros valores validados em produção (Guaraná/Fanta/
// Sprite: R$9 -> R$8; Coca-Cola manteve R$10).
const REFRIGERANTES_TEMPLATE: DefaultCatalogAdditionalGroupTemplate = {
  name: 'Refri?',
  type: 'adicionar',
  required: false,
  minSelections: 0,
  maxSelections: 1,
  options: [
    {
      name: 'Coca-Cola 1 litro',
      priceDelta: 10,
      linkedProductName: 'Coca-Cola 1 litro',
      imageUrl: appImageUrl('coca-cola-1l.jpeg'),
    },
    {
      name: 'Guaraná Antarctica 1 litro',
      priceDelta: 8,
      linkedProductName: 'Guaraná Antarctica 1 litro',
      imageUrl: appImageUrl('guarana-antarctica-1l.jpeg'),
    },
    {
      name: 'Fanta Laranja 1 litro',
      priceDelta: 8,
      linkedProductName: 'Fanta Laranja 1 litro',
      imageUrl: appImageUrl('fanta-laranja-1l.jpeg'),
    },
    {
      name: 'Fanta Uva 1 litro',
      priceDelta: 8,
      linkedProductName: 'Fanta Uva 1 litro',
      imageUrl: appImageUrl('fanta-uva-1l.webp'),
    },
    {
      name: 'Sprite 1 litro',
      priceDelta: 8,
      linkedProductName: 'Sprite 1 litro',
      imageUrl: appImageUrl('sprite-1l.jpeg'),
    },
  ],
};
// Template reaproveitável de Bebidas — specs/0049-catalogo-padrao-bebidas-reais REQ-18/REQ-19:
// opções vinculadas aos produtos reais, "Água com gás" atualizada pro preço validado (R$4 -> R$3,50).
const BEBIDAS_TEMPLATE: DefaultCatalogAdditionalGroupTemplate = {
  name: 'Bebidas?',
  type: 'adicionar',
  required: false,
  minSelections: 0,
  maxSelections: 1,
  options: [
    {
      name: 'Coca-Cola lata 350ml',
      priceDelta: 6,
      linkedProductName: 'Coca-Cola lata 350ml',
      imageUrl: appImageUrl('coca-cola-350ml.jpeg'),
    },
    {
      name: 'Guaraná Antarctica lata 350ml',
      priceDelta: 5.5,
      linkedProductName: 'Guaraná Antarctica lata 350ml',
      imageUrl: appImageUrl('guarana-antarctica-350ml.jpeg'),
    },
    {
      name: 'Fanta Laranja lata 350ml',
      priceDelta: 5.5,
      linkedProductName: 'Fanta Laranja lata 350ml',
      imageUrl: appImageUrl('fanta-laranja-350ml.jpeg'),
    },
    {
      name: 'Fanta Uva lata 350ml',
      priceDelta: 5.5,
      linkedProductName: 'Fanta Uva lata 350ml',
      imageUrl: appImageUrl('fanta-uva-350ml.jpeg'),
    },
    {
      name: 'Sprite lata 350ml',
      priceDelta: 5.5,
      linkedProductName: 'Sprite lata 350ml',
      imageUrl: appImageUrl('sprite-350ml.jpeg'),
    },
    {
      name: 'Água indaiá com gás 500ml',
      priceDelta: 3.5,
      linkedProductName: 'Água indaiá com gás 500ml',
      imageUrl: appImageUrl('agua-indaia-com-gas-500ml.jpeg'),
    },
    {
      name: 'Água indaiá sem gás 500ml',
      priceDelta: 3,
      linkedProductName: 'Água indaiá sem gás 500ml',
      imageUrl: appImageUrl('agua-indaia-sem-gas-500ml.jpeg'),
    },
  ],
};

// specs/0249 S19 / specs/0248 D11 — grupos ligados (templateId) a cada copo de açaí no cadastro de loja nova.
const ACAI_CUP_TEMPLATE_NAMES = ['Fruta (escolha uma)', 'Acompanhamentos'];

// specs/0325 REQ-3 — o Suco Natural de Lanches em geral fica em Bebidas, e não em Lanches. Vem depois das categorias
// comuns: `seedDefaultCatalog` junta as categorias de mesmo nome, então ele entra no fim das Bebidas comuns.
// specs/0325 REQ-5/REQ-6 — mesma porção na hamburgueria e no restaurante. Sem foto real ainda em `app-imagens/`
// (`batata.jpeg` é a batata crua da matéria-prima): nasce com a imagem padrão da loja.
const BATATA_FRITA: DefaultCatalogProduct = { name: 'Batata frita', description: 'Porção de batata frita crocante.', price: 18, imageUrl: appImageUrl('batata-frita.webp') };

const SUCO_NATURAL_CATEGORY: DefaultCatalogCategory = { categoryName: 'Bebidas', products: [{ name: 'Suco Natural', price: 8, imageUrl: appImageUrl('suco-natural.webp') }] };

const SINGLE_BUSINESS_CATALOGS: Record<Exclude<BusinessType, 'restaurante' | 'doceria' | 'emporio' | 'espetaria' | 'padaria' | 'produtos_naturais'>, DefaultCatalog> = {
  pizzaria: {
    categories: [
      {
        categoryName: 'Pizzas',
        products: [
          { name: 'Pizza Mussarela',
            description: 'Molho de tomate e mussarela.',
            price: 38,
            imageUrl: appImageUrl('pizza-mussarela.jpeg'),
          },
          { name: 'Pizza Mista',
            description: 'Molho de tomate, presunto e mussarela.',
            price: 39,
            imageUrl: appImageUrl('pizza-mista.jpeg'),
          },
          { name: 'Pizza Margherita',
            description: 'Molho de tomate, mussarela e manjericão.',
            price: 42,
            imageUrl: appImageUrl('pizza-margherita.jpeg'),
          },
          { name: 'Pizza Calabresa',
            description: 'Molho de tomate, mussarela, calabresa e cebola.',
            price: 44,
            imageUrl: appImageUrl('pizza-calabresa.jpeg'),
          },
          { name: 'Pizza Portuguesa',
            description: 'Presunto, ovos, cebola, azeitona e ervilha.',
            price: 46,
            imageUrl: appImageUrl('pizza-portuguesa.jpeg'),
          },
          { name: 'Pizza Quatro Queijos',
            description: 'Mussarela, provolone, parmesão e gorgonzola.',
            price: 48,
            imageUrl: appImageUrl('pizza-quatro-queijos.jpeg'),
          },
          { name: 'Pizza Frango',
            description: 'Frango desfiado.',
            price: 40,
            imageUrl: appImageUrl('pizza-frango.jpeg'),
          },
          { name: 'Pizza Frango com Catupiry',
            description: 'Frango desfiado e catupiry.',
            price: 45,
            imageUrl: appImageUrl('pizza-frango-com-catupiry.jpeg'),
          },
          { name: 'Pizza Carne do Sol',
            description: 'Carne do sol desfiada.',
            price: 55,
            imageUrl: appImageUrl('pizza-carne-do-sol.jpeg'),
          },
          { name: 'Pizza grande 2 sabores + Refri 1L grátis',
            description: 'Escolha 2 sabores de sua preferência. Acompanha refrigerante de 1 litro grátis.',
            price: 65,
            imageUrl: appImageUrl('pizza-grande-2-sabores.jpeg'),
            linkedAdditionalGroupTemplateNames: ['Bordas', 'Sabores da Pizza', 'Refri?'],
          },
        ],
      },
      // specs/0325 REQ-1 — pedido do usuário (16/12/2026): a pizzaria continua com os salgados comuns.
      ...commonCategories('Lanches', 'Bebidas', 'Sobremesas'),
    ],
    additionalGroupTemplates: [
      {
        name: 'Tamanho',
        type: 'adicionar',
        required: true,
        minSelections: 1,
        maxSelections: 1,
        options: [
          { name: 'Pequena', priceDelta: 0 },
          { name: 'Média', priceDelta: 10 },
          { name: 'Grande', priceDelta: 20 },
        ],
      },
      {
        name: 'Bordas',
        type: 'adicionar',
        required: true,
        minSelections: 1,
        maxSelections: 1,
        options: [
          { name: 'Borda Tradicional', priceDelta: 0 },
          { name: 'Borda Catupiry', priceDelta: 8 },
          { name: 'Borda Cheddar', priceDelta: 8 },
          { name: 'Borda Chocolate', priceDelta: 10 },
          { name: 'Borda Mussarela', priceDelta: 5 },
          { name: 'Borda Cream Cheese', priceDelta: 7 },
          { name: 'Borda Requeijão', priceDelta: 5 },
        ],
      },
      SABORES_PIZZA_TEMPLATE,
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  hamburgueria: {
    categories: [
      {
        categoryName: 'Hambúrgueres',
        products: [
          { name: 'X-Burguer',
            description: 'Pão, carne bovina, queijo e alface.',
            price: 19.9,
            imageUrl: appImageUrl('x-burguer.jpeg'),
          },
          { name: 'X-Salada',
            description: 'Pão, carne bovina, queijo, alface, tomate e maionese.',
            price: 22.9,
            imageUrl: appImageUrl('x-salada.jpeg'),
          },
          { name: 'X-Bacon',
            description: 'Pão, carne bovina, queijo, bacon e alface.',
            price: 25.9,
            imageUrl: appImageUrl('x-bacon.jpeg'),
          },
          { name: 'X-Tudo',
            description: 'Pão, carne bovina, queijo, bacon, ovo, presunto e salada.',
            price: 28.9,
            imageUrl: appImageUrl('x-tudo.jpeg'),
          },
          // Pedido explícito do usuário (10/11/2026) — trocou "Veggie Burger" (sem foto real
          // disponível) por "X-Egg", pra todos os 5 produtos do catálogo padrão terem foto real.
          { name: 'X-Egg',
            description: 'Pão, carne bovina, queijo, ovo e alface.',
            price: 24.9,
            imageUrl: appImageUrl('x-egg.jpeg'),
          },
        ],
      },
      // specs/0325 REQ-5 — porção de batata frita, item básico de hamburgueria. Sem foto real ainda em
      // `app-imagens/` (`batata.jpeg` é a batata crua da matéria-prima): nasce com a imagem padrão da loja.
      {
        categoryName: 'Porções',
        products: [BATATA_FRITA],
      },
      // specs/0325 REQ-1 — sem os salgados comuns (Lanches): não combinam com o ramo.
      ...commonCategories('Bebidas', 'Sobremesas'),
    ],
    additionalGroupTemplates: [
      {
        name: 'Ponto da carne',
        type: 'adicionar',
        required: true,
        minSelections: 1,
        maxSelections: 1,
        options: [
          { name: 'Mal passado', priceDelta: 0 },
          { name: 'Ao ponto', priceDelta: 0 },
          { name: 'Bem passado', priceDelta: 0 },
        ],
      },
      {
        name: 'Adicionais',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 5,
        options: [
          { name: 'Bacon extra', priceDelta: 5 },
          { name: 'Queijo extra', priceDelta: 4 },
          { name: 'Ovo', priceDelta: 3 },
          { name: 'Cebola caramelizada', priceDelta: 3 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  pastelaria: {
    categories: [
      {
        // specs/0039 T026 (pedido do usuário, 30/11/2026) — os 4 primeiros pastéis nasciam sem
        // descrição (nunca tiveram no modelo); agora todos têm, como os da hamburgueria.
        categoryName: 'Pastéis',
        products: [
          { name: 'Pastel de Carne',
            description: 'Recheio de carne moída temperada.',
            price: 12,
            imageUrl: appImageUrl('pastel-carne.jpeg'),
          },
          { name: 'Pastel de Queijo',
            description: 'Recheio de mussarela derretida.',
            price: 10,
            imageUrl: appImageUrl('pastel-queijo.jpeg'),
          },
          { name: 'Pastel de Frango com Catupiry',
            description: 'Recheio de frango desfiado com Catupiry.',
            price: 13,
            imageUrl: appImageUrl('pastel-frango-catupiry.jpeg'),
          },
          { name: 'Pastel de Pizza',
            description: 'Molho de tomate, mussarela e orégano.',
            price: 12,
            imageUrl: appImageUrl('pastel-pizza.jpeg'),
          },
          { name: 'Pastel Doce de Chocolate',
            description: 'Recheio cremoso de chocolate.',
            price: 10,
            imageUrl: appImageUrl('pastel-doce-chocolate.jpeg'),
          },
          // Pedido explícito do usuário (10/11/2026) — 2 produtos novos, pra usar as 2 fotos que
          // sobravam na pasta sem produto correspondente (`Pastel-carne-de-sol`/`Pastel-frango`,
          // distintos de "Pastel de Carne"/"Pastel de Frango com Catupiry" já cadastrados).
          { name: 'Pastel de Carne de Sol',
            description: 'Recheio de carne de sol desfiada.',
            price: 14,
            imageUrl: appImageUrl('pastel-carne-de-sol.jpeg'),
          },
          { name: 'Pastel de Frango',
            description: 'Recheio de frango desfiado.',
            price: 11,
            imageUrl: appImageUrl('pastel-frango.jpeg'),
          },
        ],
      },
      ...extraCategories(),
    ],
    additionalGroupTemplates: [
      {
        name: 'Adicionais',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 3,
        options: [
          { name: 'Queijo extra', priceDelta: 3 },
          { name: 'Molho especial', priceDelta: 2 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  // specs/0266 REQ-1 (09/12/2026) — fotos próprias em `app-imagens/` (prod e hml, com miniatura); os 2 combinados
  // usam hoje a mesma foto, mas cada um tem o seu arquivo. "Hot Roll" segue sem foto até o usuário mandar a dele.
  comida_japonesa: {
    categories: [
      {
        categoryName: 'Combinados',
        products: [
          { name: 'Combinado 10 peças', description: 'Sushi e sashimi variados.', price: 35, imageUrl: appImageUrl('combinado-10-pecas.webp') },
          { name: 'Combinado 20 peças', description: 'Sushi e sashimi variados.', price: 60, imageUrl: appImageUrl('combinado-20-pecas.webp') },
          { name: 'Temaki Salmão', price: 25, imageUrl: appImageUrl('temaki-salmao.webp') },
          { name: 'Yakisoba', description: 'Macarrão oriental com legumes e proteína à escolha.', price: 30, imageUrl: appImageUrl('yakisoba.webp') },
          { name: 'Hot Roll', description: 'Enroladinho empanado, recheio de salmão e cream cheese.', price: 28, imageUrl: appImageUrl('hot-roll.webp') },
        ],
      },
      // specs/0325 REQ-1 — sem os salgados comuns (Lanches): não combinam com o ramo.
      ...commonCategories('Bebidas', 'Sobremesas'),
    ],
    additionalGroupTemplates: [
      {
        name: 'Molhos',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 2,
        options: [
          // specs/0325 REQ-4 — Shoyu, Tarê, Wasabi e Gengibre (Gergelim não é molho).
          { name: 'Shoyu', priceDelta: 0 },
          { name: 'Tarê', priceDelta: 3 },
          { name: 'Wasabi', priceDelta: 2 },
          { name: 'Gengibre', priceDelta: 2 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  // specs/0249 S19 + specs/0248 D11 (decidido em 05/12/2026; desenho de 07/12/2026) — só lojas novas: o ramo
  // Açaí/Sorveteria não traz mais a categoria comum "Lanches" (coxinha etc.), ganha "Sorvetes" e os copos de
  // açaí já nascem ligados aos grupos "Fruta (escolha uma)" e "Acompanhamentos" (modelo montado pelo usuário
  // numa loja real). Os copos continuam separados por tamanho (300/500/700 ml), então não há grupo "Tamanho do
  // copo" — seria duplicar a escolha. "Acompanhamentos" é 0..8 (min != max), nunca vira o seletor de
  // quantidade do app (min == max > 1).
  // specs/0265 REQ-1 (09/12/2026) — fotos próprias em `app-imagens/` (prod e hml, com miniatura); os 3 copos de
  // açaí e as 2 opções de sorvete em bolas usam hoje a mesma foto, mas cada produto tem o seu arquivo (troca um só).
  // specs/0332 (18/12/2026) — Açaí e Sorveteria separados (antes um ramo só, `acai_sorveteria`): mesmas fotos.
  acai: {
    categories: [
      {
        categoryName: 'Açaí',
        products: [
          { name: 'Açaí 300ml', price: 12, imageUrl: appImageUrl('acai-300ml.webp'), linkedAdditionalGroupTemplateNames: ACAI_CUP_TEMPLATE_NAMES },
          { name: 'Açaí 500ml', price: 16, imageUrl: appImageUrl('acai-500ml.webp'), linkedAdditionalGroupTemplateNames: ACAI_CUP_TEMPLATE_NAMES },
          { name: 'Açaí 700ml', price: 20, imageUrl: appImageUrl('acai-700ml.webp'), linkedAdditionalGroupTemplateNames: ACAI_CUP_TEMPLATE_NAMES },
        ],
      },
      // specs/0325 REQ-2 — só Bebidas: sem salgados (S19) e sem as sobremesas comuns (o ramo já é sobremesa).
      ...commonCategories('Bebidas'),
    ],
    additionalGroupTemplates: [
      {
        name: 'Fruta (escolha uma)',
        type: 'adicionar',
        required: true,
        minSelections: 1,
        maxSelections: 1,
        options: [
          { name: 'Banana', priceDelta: 0 },
          { name: 'Morango', priceDelta: 0 },
          { name: 'Kiwi', priceDelta: 0 },
        ],
      },
      {
        name: 'Acompanhamentos',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 8,
        options: [
          { name: 'Ovomaltine', priceDelta: 0 },
          { name: 'Granola', priceDelta: 0 },
          { name: 'Leite Ninho', priceDelta: 0 },
          { name: 'Leite condensado', priceDelta: 0 },
          { name: 'Farofa de amendoim', priceDelta: 0 },
          { name: 'Amendoim triturado', priceDelta: 0 },
          { name: 'Choco Wafer', priceDelta: 0 },
          { name: 'Paçoca', priceDelta: 0 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  sorveteria: {
    categories: [
      {
        categoryName: 'Sorvetes',
        products: [
          { name: 'Sorvete 1 bola', description: 'Uma bola do sabor que preferir, no copinho.', price: 7, imageUrl: appImageUrl('sorvete-1-bola.webp') },
          { name: 'Sorvete 2 bolas', description: 'Duas bolas dos sabores que preferir, no copinho.', price: 12, imageUrl: appImageUrl('sorvete-2-bolas.webp') },
          { name: 'Casquinha', description: 'Sorvete na casquinha crocante.', price: 6, imageUrl: appImageUrl('casquinha.webp') },
          { name: 'Sundae', description: 'Sorvete com calda e cobertura.', price: 10, imageUrl: appImageUrl('sundae.webp') },
          { name: 'Milkshake 300 ml', description: 'Sorvete batido com leite.', price: 14, imageUrl: appImageUrl('milkshake-300ml.webp') },
        ],
      },
      ...commonCategories('Bebidas'),
    ],
    additionalGroupTemplates: [REFRIGERANTES_TEMPLATE, BEBIDAS_TEMPLATE],
  },
  lanches_gerais: {
    categories: [
      {
        categoryName: 'Lanches',
        products: [
          { name: 'Misto Quente', price: 8, imageUrl: appImageUrl('misto-quente.webp') },
          { name: 'Bauru', description: 'Presunto, queijo, tomate e picles.', price: 12, imageUrl: appImageUrl('bauru.webp') },
        ],
      },
      // specs/0325 REQ-3 — "Coxinha" saiu (duplicava a "Coxinha de frango" dos salgados comuns);
      // REQ-7 — "Salgado Assado" saiu (os salgados comuns já cobrem).
      ...extraCategories(),
      SUCO_NATURAL_CATEGORY,
    ],
    additionalGroupTemplates: [
      {
        name: 'Adicionais',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 3,
        options: [
          { name: 'Queijo extra', priceDelta: 2 },
          { name: 'Presunto extra', priceDelta: 2 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
  // Pedido explícito do usuário (10/11/2026) — 7º tipo de negócio.
  // specs/0257 REQ-1/REQ-2 (09/12/2026) — fotos próprias em `app-imagens/marmita-*.webp` (prod e hml, com miniatura);
  // "Vegetariana" com a descrição da foto (sem ovo) e "Sobrecoxa de Frango" nova.
  marmitaria: {
    categories: [
      {
        categoryName: 'Marmitas',
        products: [
          { name: 'Marmita Frango Grelhado', description: 'Frango grelhado, arroz, feijão e salada.', price: 20, imageUrl: appImageUrl('marmita-frango-grelhado.webp') },
          { name: 'Marmita Carne de Panela', description: 'Carne de panela, arroz, feijão e farofa.', price: 24, imageUrl: appImageUrl('marmita-carne-de-panela.webp') },
          { name: 'Marmita Filé de Peixe', description: 'Filé de peixe grelhado, arroz e salada.', price: 26, imageUrl: appImageUrl('marmita-file-de-peixe.webp') },
          { name: 'Marmita Fitness', description: 'Frango grelhado, arroz integral e legumes no vapor.', price: 22, imageUrl: appImageUrl('marmita-fitness.webp') },
          { name: 'Marmita Vegetariana', description: 'Tofu grelhado, arroz, legumes, grão-de-bico e salada.', price: 19, imageUrl: appImageUrl('marmita-vegetariana.webp') },
          { name: 'Marmita Sobrecoxa de Frango', description: 'Arroz, feijão, macarrão e 2 sobrecoxas de frango.', price: 20, imageUrl: appImageUrl('marmita-sobrecoxa-frango.webp') },
        ],
      },
      // specs/0325 REQ-1 — sem os salgados comuns (Lanches): não combinam com o ramo.
      ...commonCategories('Bebidas', 'Sobremesas'),
    ],
    additionalGroupTemplates: [
      {
        name: 'Tamanho',
        type: 'adicionar',
        required: true,
        minSelections: 1,
        maxSelections: 1,
        options: [
          { name: 'Pequena', priceDelta: 0 },
          { name: 'Média', priceDelta: 4 },
          { name: 'Grande', priceDelta: 8 },
        ],
      },
      {
        name: 'Acompanhamentos extra',
        type: 'adicionar',
        required: false,
        minSelections: 0,
        maxSelections: 3,
        options: [
          { name: 'Arroz extra', priceDelta: 3 },
          { name: 'Feijão extra', priceDelta: 3 },
          { name: 'Farofa', priceDelta: 3 },
          { name: 'Salada extra', priceDelta: 4 },
        ],
      },
      REFRIGERANTES_TEMPLATE,
      BEBIDAS_TEMPLATE,
    ],
  },
};

/** Grupo de adicionais de um ramo pelo nome (o mesmo objeto, pra nascer igual nos dois ramos). */
function templateOf(catalog: DefaultCatalog, name: string): DefaultCatalogAdditionalGroupTemplate {
  const template = catalog.additionalGroupTemplates.find((item) => item.name === name);
  if (!template) throw new Error(`Grupo "${name}" não existe no catálogo de origem`);
  return template;
}

// specs/0325-catalogo-padrao-por-ramo REQ-6 — pedido do usuário (16/12/2026): "Restaurante" deixa de ser a soma de
// pizzaria + hamburgueria + pastelaria + lanches (pedido de 27/11/2026) e vira comida de restaurante de bairro:
// pratos executivos, porções, salgados, bebidas e sobremesas. Frango grelhado e filé de peixe reaproveitam as fotos
// das marmitas equivalentes; os outros pratos e as porções nascem sem foto própria (imagem padrão da loja).
const RESTAURANTE_CATALOG: DefaultCatalog = {
  categories: [
    {
      categoryName: 'Pratos executivos',
      products: [
        { name: 'Frango grelhado', description: 'Filé de frango grelhado, arroz, feijão e salada.', price: 28, imageUrl: appImageUrl('frango-grelhado.webp') },
        { name: 'Bife acebolado', description: 'Bife acebolado, arroz, feijão, batata frita e salada.', price: 32, imageUrl: appImageUrl('bife-acebolado.webp'), linkedAdditionalGroupTemplateNames: ['Ponto da carne'] },
        { name: 'Filé de peixe', description: 'Filé de peixe grelhado, arroz, purê e salada.', price: 34, imageUrl: appImageUrl('file-de-peixe.webp') },
        { name: 'Parmegiana de frango', description: 'Filé de frango à parmegiana, arroz e batata frita.', price: 36, imageUrl: appImageUrl('parmegiana-de-frango.webp') },
        { name: 'Strogonoff de frango', description: 'Strogonoff de frango, arroz e batata palha.', price: 30, imageUrl: appImageUrl('strogonoff-de-frango.webp') },
      ],
    },
    {
      categoryName: 'Porções',
      products: [
        BATATA_FRITA,
        { name: 'Calabresa acebolada', description: 'Calabresa fatiada e acebolada.', price: 32, imageUrl: appImageUrl('calabresa-acebolada.webp') },
        { name: 'Frango a passarinho', description: 'Pedaços de frango fritos com alho.', price: 38, imageUrl: appImageUrl('frango-a-passarinho.webp') },
        { name: 'Mandioca frita', description: 'Porção de mandioca frita.', price: 22, imageUrl: appImageUrl('mandioca-frita.webp') },
      ],
    },
    ...extraCategories(),
    SUCO_NATURAL_CATEGORY,
  ],
  additionalGroupTemplates: [
    templateOf(SINGLE_BUSINESS_CATALOGS.marmitaria, 'Acompanhamentos extra'),
    templateOf(SINGLE_BUSINESS_CATALOGS.hamburgueria, 'Ponto da carne'),
    REFRIGERANTES_TEMPLATE,
    BEBIDAS_TEMPLATE,
  ],
};

/** specs/0334 — ramo novo, ainda sem produtos de exemplo (nem fotos): nasce só com as categorias do ramo, vazias
 * para o dono preencher, + Bebidas (as bebidas reais, com foto, e os grupos de refrigerantes/bebidas). */
function categoriesOnlyCatalog(...categoryNames: string[]): DefaultCatalog {
  return {
    categories: [...categoryNames.map((categoryName) => ({ categoryName, products: [] })), ...commonCategories('Bebidas')],
    additionalGroupTemplates: [REFRIGERANTES_TEMPLATE, BEBIDAS_TEMPLATE],
  };
}

export const DEFAULT_CATALOGS_BY_BUSINESS_TYPE: Record<BusinessType, DefaultCatalog> = {
  ...SINGLE_BUSINESS_CATALOGS,
  restaurante: RESTAURANTE_CATALOG,
  doceria: categoriesOnlyCatalog('Doces', 'Bolos e tortas', 'Docinhos'),
  emporio: categoriesOnlyCatalog('Mercearia', 'Frios e laticínios', 'Grãos e cereais'),
  espetaria: categoriesOnlyCatalog('Espetinhos', 'Porções', 'Acompanhamentos'),
  padaria: categoriesOnlyCatalog('Pães', 'Salgados', 'Doces e bolos'),
  produtos_naturais: categoriesOnlyCatalog('Lanches naturais', 'Saladas', 'Sucos e vitaminas'),
};
