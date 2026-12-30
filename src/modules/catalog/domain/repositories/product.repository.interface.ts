import { DayOfWeek } from '../../../../shared/utils/day-of-week';
import { IProduct, IProductAdditionalGroupInput, ProductCommercialUnit } from '../entities/product.entity';

export type NewProductInput = {
  menuCategoryId: string;
  name: string;
  description?: string;
  imageUrl?: string;
  /** specs/0109-galeria-fotos-produto — ver comentário do mesmo campo em `IProduct`. */
  images?: string[];
  /** specs/0249 S40 — só o seed do cardápio padrão preenche (ver `IProduct.defaultImageUrl`). */
  defaultImageUrl?: string;
  price: number;
  isAvailable: boolean;
  additionalGroups: IProductAdditionalGroupInput[];
  /** specs/0041-item-adicional-vinculado-produto REQ-1 — default `false` quando ausente. */
  availableAsAdditional?: boolean;
  /** specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — ausente/`undefined` =
   * feito sob demanda, sem controle de estoque (ver `IProduct.stockQuantity`). */
  stockQuantity?: number;
  minimumStockAlert?: number;
  tracksStock?: boolean;
  /** specs/0116-ajustes-cadastro-produto — ver comentários dos mesmos campos em `IProduct`. */
  posId?: string;
  cost?: number;
  ncmCode?: string;
  /** specs/0207-dados-fiscais-cadastro — ver comentários dos mesmos campos em `IProduct`. */
  cestCode?: string;
  gtin?: string;
  /** default `'UN'` quando ausente (ver `toEntity`/schema Mongoose). */
  unit?: ProductCommercialUnit;
  /** specs/0379 — ver comentários dos mesmos campos em `IProduct`. */
  soldByWeight?: boolean;
  minimumChargeKg?: number | null;
  activeDays?: DayOfWeek[];
  isAlcoholic?: boolean;
  /** specs/0287 REQ-1 — default `true` quando ausente. */
  showInTableMenu?: boolean;
  /** specs/0287 REQ-4 — default `true` quando ausente. */
  showInDeliveryMenu?: boolean;
  scheduleStartTime?: string;
  scheduleEndTime?: string;
  /** specs/0117-vitrine-manual-e-ajustes-formularios — ver comentários dos mesmos campos em `IProduct`. */
  isBestSeller?: boolean;
  isSuggestedInCart?: boolean;
  /** specs/0187-kds-cozinha REQ-18 — ver comentário do mesmo campo em `IProduct`. */
  kitchenStation?: string;
};

export type ProductUpdateInput = Partial<NewProductInput>;

/** REQ-7 (`specs/0007-cadastro-produtos`) — produto ativo que referencia um `RawMaterial`. */
export interface IAffectedProduct {
  id: string;
  name: string;
}

/** specs/0026-selecao-clonar-excluir-busca-web REQ-7 — busca por nome (parcial) + disponibilidade. */
export interface IProductListFilters {
  name?: string;
  isAvailable?: boolean;
  /** specs/0294-filtro-cardapio-lista-produtos — só os produtos daquele cardápio (switch ligado; produto antigo
   * sem o campo conta como ligado). Ausente = todos. */
  menu?: 'delivery' | 'salao';
}

/** specs/0365 REQ-10 — `pricingAt`: preço de promoção nesse instante (pedido agendado); ausente = agora. */
export interface ProductReadOptions {
  pricingAt?: Date;
}

export interface IProductRepository {
  /** REQ-3: produto completo (com `additionalGroups`) — `null` se o `id` não existir. */
  findById(id: string, options?: ProductReadOptions): Promise<IProduct | null>;

  /**
   * Achado crítico de auditoria pré-produção (31/10/2026) — "reserva de estoque no checkout:
   * N+1 sequencial por item/adicional": `StockReservationService` usa pra buscar TODOS os
   * produtos de um pedido de uma vez, num só round-trip. De propósito NÃO resolve promoção/
   * template/vínculos de `findById` (só precisa de `restaurantId`/`tracksStock` aqui).
   */
  findManyByIds(ids: string[]): Promise<IProduct[]>;

  /** REQ-2 (retaguarda) — todos os produtos do restaurante do operador, com `additionalGroups`.
   * Usado por vários consumidores internos do BFF que precisam da lista INTEIRA (cozinha,
   * emissão fiscal, totem, checklist de onboarding) — nunca paginado; ver `listByRestaurantPage`
   * pra paginação real. */
  listByRestaurant(restaurantId: string, filters?: IProductListFilters): Promise<IProduct[]>;

  /** Achado da auditoria pré-produção (31/10/2026) — "listas carregam tudo de uma vez;
   * paginação só no front": método NOVO, separado de `listByRestaurant` de propósito (que
   * continua devolvendo tudo, sem paginar, pros consumidores que precisam da lista inteira) —
   * só a tela de lista de produtos da retaguarda usa este aqui. */
  listByRestaurantPage(
    restaurantId: string,
    filters: IProductListFilters,
    pagination: { skip: number; limit: number },
  ): Promise<{ items: IProduct[]; total: number }>;

  create(restaurantId: string, input: NewProductInput): Promise<IProduct>;

  update(id: string, input: ProductUpdateInput): Promise<IProduct>;

  setAvailable(id: string, isAvailable: boolean): Promise<IProduct>;

  /** specs/0026-selecao-clonar-excluir-busca-web REQ-4 — exclusão real (diferente de setAvailable). */
  remove(id: string): Promise<void>;

  /**
   * REQ-7: produtos **ativos** do restaurante cuja árvore de `additionalGroups` (recursiva)
   * referencia `rawMaterialId` em algum nível — usado pra avisar antes de desativar um
   * `RawMaterial`.
   */
  findActiveByRawMaterialId(restaurantId: string, rawMaterialId: string): Promise<IAffectedProduct[]>;

  /**
   * specs/0025-adicionais-reutilizaveis-remocao REQ-4 — produtos **ativos** do restaurante com
   * algum grupo de 1º nível vinculado (`templateId`) ao template dado — usado pra avisar antes de
   * desativar um `AdditionalGroupTemplate`.
   */
  findActiveByTemplateId(restaurantId: string, templateId: string): Promise<IAffectedProduct[]>;

  /**
   * specs/0026-selecao-clonar-excluir-busca-web REQ-5 — quantos produtos (ATIVOS OU NÃO,
   * diferente de `findActiveByRawMaterialId`) referenciam esse `rawMaterialId` — usado pra
   * bloquear a exclusão real de uma matéria-prima já usada alguma vez.
   */
  countAnyByRawMaterialId(restaurantId: string, rawMaterialId: string): Promise<number>;

  /** REQ-5 — idem, pra `AdditionalGroupTemplate` (qualquer produto, ativo ou não). */
  countAnyByTemplateId(restaurantId: string, templateId: string): Promise<number>;

  /**
   * specs/0028-destaques-vendidos-banners REQ-3 — reatribui `featuredOrder` sequencial (0, 1, 2,
   * ...) aos produtos do restaurante na ordem recebida em `orderedIds` (mesmo padrão de
   * `MenuCategoryRepository.reorder`). Só reordena — não altera `isFeatured`.
   */
  reorderFeatured(restaurantId: string, orderedIds: string[]): Promise<IProduct[]>;

  /**
   * specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login — produtos **disponíveis** do
   * restaurante marcados como destaque (`isFeatured: true`), ordenados por `featuredOrder`.
   * Usado tanto pelo cardápio (cliente) quanto pela seção "Peça também" do Carrinho — endpoint
   * leve dedicado, mesmo espírito de `GET /restaurants/:id/best-sellers` (evita baixar o
   * cardápio inteiro só pra filtrar destaques no cliente).
   */
  getFeatured(restaurantId: string): Promise<IProduct[]>;

  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-9 — mesmo padrão de
   * `reorderFeatured`, pro par `isBestSeller`/`bestSellerOrder`. */
  reorderBestSellers(restaurantId: string, orderedIds: string[]): Promise<IProduct[]>;

  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-3 — mesmo padrão de `getFeatured`,
   * pro par `isBestSeller`/`bestSellerOrder` (substitui o cálculo por volume de pedidos). */
  getBestSellers(restaurantId: string): Promise<IProduct[]>;

  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-9 — mesmo padrão de
   * `reorderFeatured`, pro par `isSuggestedInCart`/`cartSuggestionOrder`. */
  reorderCartSuggestions(restaurantId: string, orderedIds: string[]): Promise<IProduct[]>;

  /** specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-4 — mesmo padrão de
   * `getFeatured`, pro par `isSuggestedInCart`/`cartSuggestionOrder`. */
  getCartSuggestions(restaurantId: string): Promise<IProduct[]>;

  /**
   * specs/0032-ajustes-diversos-rating-taxa-entrega REQ-5 — quantos produtos (ativos ou não)
   * pertencem a essa categoria — usado pra bloquear a exclusão real de uma categoria já usada
   * por algum produto.
   */
  countByMenuCategory(restaurantId: string, menuCategoryId: string): Promise<number>;

  /**
   * specs/0041-item-adicional-vinculado-produto REQ-4 — produtos (ativos OU NÃO, mesmo espírito
   * de `countAnyByRawMaterialId`) cuja árvore de `additionalGroups` (recursiva, só grupos
   * inline — grupos vinculados a template são cobertos por
   * `IAdditionalGroupTemplateRepository.findAnyByLinkedProductId`) referencia `linkedProductId`
   * em alguma opção — usado pra bloquear a exclusão real do produto vinculado, listando onde ele
   * é usado.
   */
  findAnyByLinkedProductId(restaurantId: string, linkedProductId: string): Promise<IAffectedProduct[]>;

  /** specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — baixa `quantity` do
   * `stockQuantity` do produto (nunca abaixo de 0); não faz nada se o produto não tiver
   * `stockQuantity` definido (feito sob demanda). Devolve `true` se de fato baixou (produto
   * existe e tem `stockQuantity` definido), `false` caso contrário. */
  decrementStock(id: string, quantity: number): Promise<boolean>;

  /** Pedido explícito do usuário (follow-up) — soma `quantity` ao `stockQuantity` do produto, ao
   * receber um pedido de compra que inclui este produto pronto pra revenda (`ReceivePurchaseOrderService`).
   * Mesma regra de [decrementStock]: não faz nada se o produto não tiver `stockQuantity` definido
   * (feito sob demanda nunca passa a ser rastreado só por receber uma compra). Devolve `true` se
   * de fato incrementou. */
  incrementStock(id: string, quantity: number): Promise<boolean>;

  /** specs/0108 — decremento condicional; false quando não há saldo suficiente ou rastreamento desligado. */
  decrementStockIfAvailable(id: string, quantity: number): Promise<boolean>;
  restoreStock(id: string, quantity: number): Promise<boolean>;

  /** specs/0109-galeria-fotos-produto REQ-13 — se algum OUTRO produto do restaurante (exceto
   * `excludingProductId`) ainda tem `url` em `images`/`imageUrl`, não deve ser apagada do S3 ao
   * ser removida da galeria do produto atual (ou do produto sendo excluído). */
  existsProductWithImageUrl(restaurantId: string, url: string, excludingProductId: string): Promise<boolean>;

  /**
   * Achado de auditoria (2026-10-31, crítico) — confirma que todo `rawMaterialId`/
   * `linkedProductId`/`templateId` referenciado em `groups` (recursivo, incluindo grupos-
   * referência a template) pertence a este restaurante. Sem isso, salvar um adicional apontando
   * pra um recurso de OUTRO restaurante (descoberto via rota pública de cardápio) fazia o nome/
   * preço/disponibilidade desse recurso vazar pro cardápio de quem não é dono. Devolve os ids
   * que NÃO pertencem (vazio = tudo ok) — quem chama decide como rejeitar.
   */
  findForeignAdditionalReferences(restaurantId: string, groups: IProductAdditionalGroupInput[]): Promise<string[]>;
}
