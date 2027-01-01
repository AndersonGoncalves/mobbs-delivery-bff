import { DayOfWeek } from '../../../../shared/utils/day-of-week';

/**
 * docs/architecture/data-model.md §Product/§ProductAdditionalGroup/§ProductAdditionalOption —
 * os 4 arquétipos de produto (sem variação, sabor único obrigatório, adicionais opcionais,
 * produto composto) usam esta mesma estrutura recursiva, nunca entidades separadas.
 */
export interface IProductAdditionalOption {
  id: string;
  groupId: string;
  name: string;
  /**
   * specs/0044-promocoes-produtos (follow-up) — obrigatório quando a opção NÃO tem
   * `linkedProductId` (preço livre, digitado pelo operador); ausente/ignorado quando TEM
   * `linkedProductId` — nesse caso o preço é sempre resolvido "ao vivo" a partir do `price`
   * atual do produto vinculado (`resolveOptionLinkedProduct`), nunca armazenado. Validado em
   * `catalog.schemas.ts`/`additional-group-template.schemas.ts` (XOR com `linkedProductId`).
   */
  priceDelta?: number;
  rawMaterialId?: string;
  /** specs/0108 — disponibilidade calculada na leitura pública; nunca persistida no item de catálogo. */
  stockAvailable?: boolean;
  /**
   * specs/0041-item-adicional-vinculado-produto REQ-2/REQ-3 — referência opcional a um
   * `IProduct` já cadastrado (produto vendável, ex. "Coca-Cola 1L"), mutuamente exclusiva com
   * `rawMaterialId` (nunca os dois preenchidos ao mesmo tempo, validado em `catalog.schemas.ts`).
   * `name`/`priceDelta` de uma opção com `linkedProductId` são resolvidos "ao vivo" a partir do
   * produto vinculado em toda leitura (mesmo mecanismo de resolução já usado pra `templateId`
   * abaixo) — nada disso é digitado nem sincronizado por escrita. `imageUrl` é diferente (ver
   * abaixo): só carregada automaticamente do produto no momento do vínculo (client-side), depois
   * disso é um campo normal, editável e persistido — nunca forçada na leitura.
   */
  linkedProductId?: string;
  nestedAdditionalGroups?: IProductAdditionalGroup[];
  /**
   * specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-3 — corrige
   * `specs/0029` REQ-3: a foto pertence a cada **opção** do grupo (mostrada na linha da opção,
   * entre o texto e o controle de seleção), não ao grupo inteiro. Numa opção vinda de grupo
   * vinculado a template, é resolvida do template junto com o resto dos campos (mesmo mecanismo
   * de `name`/`priceDelta`/etc.). Numa opção com `linkedProductId`, a retaguarda carrega essa
   * foto automaticamente do produto vinculado só no momento de escolhê-lo — depois disso é um
   * campo normal, editável pelo operador e persistido como qualquer outro (specs/0041,
   * `resolveOptionLinkedProduct` NÃO sobrescreve `imageUrl` na leitura — bug real corrigido em
   * specs/0056: sobrescrever sempre descartava silenciosamente uma foto própria enviada).
   */
  imageUrl?: string;
  /**
   * specs/0087-descricao-adicional-vinculado — só se aplica a uma opção com `linkedProductId`:
   * resolvida "ao vivo" a partir da `description` ATUAL do produto vinculado, mesmo mecanismo de
   * `name`/`priceDelta` (nunca digitada nem persistida na opção). `undefined`/vazio numa opção
   * sem vínculo, ou num produto vinculado sem descrição cadastrada.
   */
  description?: string;
}

/**
 * specs/0025-adicionais-reutilizaveis-remocao REQ-2/REQ-3/REQ-8 — `templateId` presente marca um
 * grupo **vinculado** a um `IAdditionalGroupTemplate` (`modules/additional-group-templates`):
 * `name`/`type`/`required`/`minSelections`/`maxSelections`/`options` são resolvidos a partir do
 * template atual em toda leitura (`ProductMongooseRepository`), nunca sincronizados por escrita —
 * o que fica persistido nesses campos quando há `templateId` é só o último snapshot conhecido
 * (rede de segurança se o template for apagado, nunca lido em uso normal). Só grupos de 1º nível
 * podem ter `templateId` — `nestedAdditionalGroups` (produto composto) nunca vincula a template
 * nesta v1 (`plan.md` §Arquitetura da solução).
 */
export type AdditionalGroupType = 'adicionar' | 'remover';

export interface IProductAdditionalGroup {
  id: string;
  productId: string;
  templateId?: string;
  name: string;
  type: AdditionalGroupType;
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: IProductAdditionalOption[];
}

/**
 * Forma mínima aceita na **escrita** pra um grupo vinculado — o cliente manda só a referência
 * (`catalog.schemas.ts`, `productAdditionalGroupReferenceSchema`); `name`/`type`/`required`/etc.
 * não fazem sentido no payload porque vêm do template, não do cliente. `IProductAdditionalGroup`
 * continua sendo a forma de **leitura**, sempre completa (resolvida antes de responder).
 */
export interface IProductAdditionalGroupReference {
  id: string;
  productId: string;
  templateId: string;
}

export type IProductAdditionalGroupInput = IProductAdditionalGroup | IProductAdditionalGroupReference;

/** specs/0207-dados-fiscais-cadastro REQ-8 */
export type ProductCommercialUnit = 'UN' | 'KG' | 'L' | 'CX' | 'PC' | 'M';

export interface IProduct {
  id: string;
  restaurantId: string;
  menuCategoryId: string;
  name: string;
  description?: string;
  imageUrl?: string;
  /** specs/0109-galeria-fotos-produto REQ-1 — até 5 fotos, na ordem escolhida pelo operador.
   * `images[0]` é sempre a foto principal (sem campo de índice separado — "marcar como
   * principal" é reordenar o array); `imageUrl` acima é mantido sincronizado com `images[0]` em
   * toda escrita que inclua `images` (REQ-12), continua sendo o único campo que o app
   * cliente/listagem leve leem. `undefined`/vazio — produto sem galeria, comportamento igual a
   * antes desta spec. */
  images?: string[];
  /** specs/0249 S40 — foto com que o produto nasceu no cardápio padrão (autocadastro). Gravada só pelo seed de
   * loja nova; nunca aceita no corpo das rotas de escrita. Ausente em produtos de lojas antigas. */
  defaultImageUrl?: string;
  /** specs/0249 S40 — resolvida na leitura da retaguarda (nunca gravada): `defaultImageUrl` ou, sem ela, a foto do
   * produto de mesmo nome no cardápio padrão do ramo. Ausente = não há original para restaurar. */
  originalImageUrl?: string;
  price: number;
  isAvailable: boolean;
  additionalGroups: IProductAdditionalGroup[];
  /** specs/0032-ajustes-diversos-rating-taxa-entrega REQ-1 — `additionalGroups.length > 0`,
   * calculado sem carregar a árvore inteira nas listagens leves (`menu-category.mongoose.
   * repository.ts`, `GET /restaurants/:id/best-sellers`); decide "A partir de R$ X" vs. "R$ X" no
   * card do app cliente. Opcional porque nem toda leitura de `IProduct` precisa dele (a leitura
   * completa já tem `additionalGroups` de verdade, de onde dá pra derivar isso direto). */
  hasAdditionalGroups?: boolean;
  /** specs/0253 REQ-1/REQ-4 — algum adicional custa mais que zero (`hasPricedAdditionals`); só nas
   * listagens leves, decide o "A partir de" do app. */
  hasPricedAdditionals?: boolean;
  /** specs/0028-destaques-vendidos-banners REQ-3 — marca manual de "aparece na seção
   * Destaques do cardápio do cliente". Independente de `isAvailable`. */
  isFeatured: boolean;
  /** specs/0028-destaques-vendidos-banners REQ-3 — ordem de exibição dentro de "Destaques",
   * só relevante quando `isFeatured === true` (mesmo padrão de `MenuCategory.sortOrder`: campo
   * persistido, não posição implícita no array — permite reordenar em lote). */
  featuredOrder: number;
  /** specs/0041-item-adicional-vinculado-produto REQ-1 — marca este produto como candidato a
   * ser escolhido (`linkedProductId`) como opção de um grupo de adicionais de OUTRO produto —
   * default `false`, não afeta a listagem/venda normal deste produto. */
  availableAsAdditional: boolean;
  /** specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — controle de estoque do
   * produto "de prateleira" (mesma semântica já documentada pro `ProductAdmin` do lado web,
   * `docs/architecture/data-model.md` §ProductAdmin: `undefined`/`null` = feito sob demanda, sem
   * controle de estoque nenhum; um número = quantidade disponível, baixada automaticamente
   * quando um pedido com este produto — vendido avulso ou como adicional vinculado,
   * `specs/0041` — muda pra `entregue`). */
  stockQuantity?: number;
  minimumStockAlert?: number;
  /** specs/0108 — true habilita reserva/bloqueio quando o controle global do restaurante está ligado. */
  tracksStock?: boolean;
  /**
   * specs/0044-promocoes-produtos REQ-2/REQ-3 — computados na leitura (nunca armazenados no
   * documento do produto), cruzando com `Promotion`s "efetivamente ativas"
   * (`isPromotionCurrentlyActive`, `modules/promotions`) do restaurante. `undefined` = sem
   * promoção ativa agora — o app cliente mostra o preço base normal, sem tag, quando ausente.
   */
  activePromotionPercentage?: number;
  promotionalPrice?: number;
  /** specs/0116-ajustes-cadastro-produto REQ-3 — "ID do item no PDV"; texto livre, só guardado e
   * devolvido (sem validação de formato nem unicidade), pra facilitar busca externa. */
  posId?: string;
  /** specs/0116-ajustes-cadastro-produto REQ-4 — custo do item, pra um futuro relatório de
   * lucratividade (ainda não existe); nunca aparece em nenhuma tela do app cliente. */
  cost?: number;
  /** specs/0116-ajustes-cadastro-produto REQ-5 — código NCM (classificação fiscal); texto livre
   * nesta v1, sem validação contra a tabela oficial — uso fiscal de verdade fica pra quando
   * `specs/0091-integracao-fiscal-focusnfe` for implementada. */
  ncmCode?: string;
  /** specs/0207-dados-fiscais-cadastro REQ-6 — CEST, opcional, texto livre (mesmo padrão do
   * `ncmCode`: sem validação contra a tabela oficial nesta v1). Enviado em `items[].cest` só
   * quando preenchido (REQ-11) — CEST só é obrigatório pra produto sujeito a Substituição
   * Tributária, omitir é o comportamento correto pros demais. */
  cestCode?: string;
  /** specs/0207-dados-fiscais-cadastro REQ-7 — GTIN (código de barras), opcional, texto livre.
   * Sem valor, a emissão envia `"SEM GTIN"` (REQ-12, convenção padrão de NFe) — nunca omite o
   * campo. */
  gtin?: string;
  /** specs/0207-dados-fiscais-cadastro REQ-8/REQ-9 — unidade comercial, obrigatória, `'UN'` como
   * default em produto novo; produto cadastrado antes desta spec sem o campo é tratado como
   * `'UN'` (migração/backfill via `default` do schema Mongoose, nunca fica inválido). Usada em
   * `unidade_comercial`/`unidade_tributavel` na emissão (REQ-13) em vez do valor fixo de hoje. */
  unit: ProductCommercialUnit;
  /** specs/0379 REQ-1 — "Vendido por peso (kg)": `price` passa a ser o preço do quilo, `unit` é sempre `'KG'`,
   * sem controle de estoque e fora dos cardápios do app/salão/totem (D7). Ausente = vendido por unidade. */
  soldByWeight?: boolean;
  /** specs/0379 D8 — cobrança mínima em kg (ex.: 0,3): pesagem menor é cobrada por este peso. Só com `soldByWeight`. */
  minimumChargeKg?: number;
  /** specs/0116-ajustes-cadastro-produto REQ-6/REQ-7 — mesma mecânica de
   * `MenuCategory.activeDays` (`specs/0115`): ausente/vazio = todos os dias; filtro roda
   * client-side (`MenuPageController.load()`, app). */
  activeDays?: DayOfWeek[];
  /** specs/0116-ajustes-cadastro-produto REQ-8/REQ-9 — "este item é bebida alcoólica"; quando
   * `true`, o app cliente mostra a etiqueta "+18" no card do cardápio e no detalhe do produto. */
  isAlcoholic: boolean;
  /** specs/0287 REQ-1/REQ-6 — aparece nos cardápios do salão (QR Code de mesa, PDF do cardápio e totem);
   * default `true`. Não afeta o app de delivery, PDV nem comanda/garçom. */
  showInTableMenu: boolean;
  /** specs/0287 REQ-4 — aparece no cardápio de delivery do app (cardápio, Destaques, Mais pedidos, Peça também);
   * default `true`. Não afeta salão, PDV nem comanda/garçom. */
  showInDeliveryMenu: boolean;
  /** specs/0116-ajustes-cadastro-produto REQ-10/REQ-11/REQ-12 — janela de horário do dia em que
   * o produto fica visível (`HH:mm`, mesmo formato de `IBusinessHours.openTime`/`closeTime`);
   * só vale quando os DOIS estão presentes (REQ-12: um só preenchido = sem restrição). Sem
   * suporte a virar a meia-noite nesta v1 (mesma simplificação de `isRestaurantOpenNow`). */
  scheduleStartTime?: string;
  scheduleEndTime?: string;
  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-3/REQ-5 — marca manual de
   * "aparece na seção Mais pedidos do cardápio do cliente" (e decide a etiqueta "Mais pedido"
   * nos cards), substituindo o cálculo automático por volume de pedidos que existia antes desta
   * spec — mesmo padrão de `isFeatured`. Independente de `isAvailable`. */
  isBestSeller: boolean;
  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-9 — ordem dentro de "Mais
   * pedidos", só relevante quando `isBestSeller === true` (mesmo padrão de `featuredOrder`). */
  bestSellerOrder: number;
  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-4 — marca manual de "aparece na
   * seção Peça também do carrinho do cliente", substituindo a união de Destaques+Mais vendidos
   * calculados que existia antes desta spec — mesmo padrão de `isFeatured`. */
  isSuggestedInCart: boolean;
  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-9 — ordem dentro de "Peça
   * também", só relevante quando `isSuggestedInCart === true` (mesmo padrão de `featuredOrder`). */
  cartSuggestionOrder: number;
  /** specs/0187-kds-cozinha REQ-18 — praça de preparo (ex. "Chapa", "Bebida", "Montagem"), texto
   * livre (cada restaurante nomeia as próprias praças, sem taxonomia fixa do sistema). Ausente =
   * produto aparece em todas as telas do KDS ("praça Geral"/sem filtro) — nunca some da cozinha
   * por falta de configuração (decisão de design 1, `specs/0187-kds-cozinha/spec.md`). */
  kitchenStation?: string;
}
