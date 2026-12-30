import { IProduct, IProductAdditionalGroup, IProductAdditionalGroupInput, IProductAdditionalOption } from '../../domain/entities/product.entity';
import {
  IAffectedProduct,
  IProductListFilters,
  IProductRepository,
  NewProductInput,
  ProductUpdateInput,
} from '../../domain/repositories/product.repository.interface';
import { escapeRegex } from '../../../../shared/utils/escape-regex';
import { AdditionalGroupTemplateModel } from '../../../additional-group-templates/infra/models/additional-group-template.mongoose.model';
import { IPromotion } from '../../../promotions/domain/entities/promotion.entity';
import { computePromotionalPrice, isPromotionCurrentlyActive } from '../../../promotions/domain/promotion-pricing';
import { ProductReadOptions } from '../../domain/repositories/product.repository.interface';
import { IPromotionRepository } from '../../../promotions/domain/repositories/promotion.repository.interface';
import { ProductModel } from '../models/product.mongoose.model';
import { RawMaterialModel } from '../../../raw-materials/infra/models/raw-material.mongoose.model';

interface ProductLeanDocument extends Omit<IProduct, 'id'> {
  _id: string;
}

export interface AdditionalGroupTemplateLeanDocument {
  _id: string;
  name: string;
  type: 'adicionar' | 'remover';
  required: boolean;
  minSelections: number;
  maxSelections: number;
  options: { id: string; name: string; priceDelta?: number; rawMaterialId?: string; linkedProductId?: string; imageUrl?: string; description?: string }[];
}

interface LinkedProductLeanDocument {
  _id: string;
  name: string;
  // specs/0044-promocoes-produtos (follow-up) — base do `priceDelta` resolvido "ao vivo" de uma
  // opção vinculada (ver resolveOptionLinkedProduct); com promoção ativa no produto vinculado,
  // o desconto é aplicado por cima deste valor. Sem `imageUrl` aqui — specs/0056: essa foto NÃO
  // é mais forçada na leitura (ver comentário de `resolveOptionLinkedProduct`).
  price: number;
  // specs/0087-descricao-adicional-vinculado — mesmo raciocínio de `name`/`priceDelta`: sempre o
  // valor ATUAL do produto vinculado, nunca um snapshot persistido na opção.
  description?: string;
  tracksStock?: boolean;
  stockQuantity?: number;
}

function buildListQuery(restaurantId: string, filters?: IProductListFilters): Record<string, unknown> {
  const query: Record<string, unknown> = { restaurantId };
  if (filters?.name) query.name = { $regex: escapeRegex(filters.name), $options: 'i' };
  if (filters?.isAvailable !== undefined) query.isAvailable = filters.isAvailable;
  // specs/0294 — `$ne: false`: documento antigo sem o campo conta como ligado (mesmo default da leitura).
  if (filters?.menu === 'delivery') query.showInDeliveryMenu = { $ne: false };
  if (filters?.menu === 'salao') query.showInTableMenu = { $ne: false };
  return query;
}

function toEntity(doc: ProductLeanDocument): IProduct {
  return {
    id: doc._id,
    restaurantId: doc.restaurantId,
    menuCategoryId: doc.menuCategoryId,
    name: doc.name,
    description: doc.description,
    imageUrl: doc.imageUrl,
    images: doc.images?.length ? doc.images : doc.imageUrl ? [doc.imageUrl] : [],
    defaultImageUrl: doc.defaultImageUrl,
    price: doc.price,
    isAvailable: doc.isAvailable,
    additionalGroups: doc.additionalGroups ?? [],
    isFeatured: doc.isFeatured ?? false,
    featuredOrder: doc.featuredOrder ?? 0,
    availableAsAdditional: doc.availableAsAdditional ?? false,
    stockQuantity: doc.stockQuantity,
    minimumStockAlert: doc.minimumStockAlert,
    tracksStock: doc.tracksStock ?? (doc.stockQuantity !== undefined && doc.stockQuantity !== null),
    activePromotionPercentage: doc.activePromotionPercentage,
    promotionalPrice: doc.promotionalPrice,
    // specs/0116-ajustes-cadastro-produto.
    posId: doc.posId,
    cost: doc.cost,
    ncmCode: doc.ncmCode,
    // specs/0207-dados-fiscais-cadastro REQ-9 — produto gravado antes desta spec (sem `unit`) é
    // tratado como `'UN'` na leitura, mesmo padrão de `isAlcoholic ?? false` acima; o `default`
    // do schema Mongoose só se aplica a documento novo, não resolve sozinho o `.lean()`.
    cestCode: doc.cestCode,
    gtin: doc.gtin,
    unit: doc.unit ?? 'UN',
    // specs/0379 — só presentes em produto vendido por peso.
    ...(doc.soldByWeight ? { soldByWeight: true, ...(doc.minimumChargeKg ? { minimumChargeKg: doc.minimumChargeKg } : {}) } : {}),
    activeDays: doc.activeDays,
    isAlcoholic: doc.isAlcoholic ?? false,
    showInTableMenu: doc.showInTableMenu ?? true,
    showInDeliveryMenu: doc.showInDeliveryMenu ?? true,
    scheduleStartTime: doc.scheduleStartTime,
    scheduleEndTime: doc.scheduleEndTime,
    // specs/0117-vitrine-manual-e-ajustes-formularios.
    isBestSeller: doc.isBestSeller ?? false,
    bestSellerOrder: doc.bestSellerOrder ?? 0,
    isSuggestedInCart: doc.isSuggestedInCart ?? false,
    cartSuggestionOrder: doc.cartSuggestionOrder ?? 0,
    // specs/0187-kds-cozinha REQ-18.
    kitchenStation: doc.kitchenStation,
  };
}

/** specs/0109-galeria-fotos-produto REQ-12 — `imageUrl` sempre sincronizado com `images[0]`
 * quando `images` vem no payload de escrita (array vazio = produto sem foto nenhuma). */
export function syncPrimaryImage<T extends { images?: string[]; imageUrl?: string }>(input: T): T {
  if (input.images === undefined) return input;
  return { ...input, imageUrl: input.images[0] };
}

// REQ-7 (`specs/0007-cadastro-produtos`) — desce a árvore recursiva de `additionalGroups`
// procurando alguma opção que referencie `rawMaterialId`, em qualquer nível de aninhamento
// (produto composto, arquétipo 4).
function referencesRawMaterial(groups: IProductAdditionalGroup[], rawMaterialId: string): boolean {
  return groups.some((group) =>
    group.options.some(
      (option) =>
        option.rawMaterialId === rawMaterialId ||
        (option.nestedAdditionalGroups && referencesRawMaterial(option.nestedAdditionalGroups, rawMaterialId)),
    ),
  );
}

// specs/0025-adicionais-reutilizaveis-remocao REQ-3 — grupos de 1º nível nunca aninham
// (`nestedAdditionalGroups` não se aplica a templates), então não precisa descer recursivamente
// como `referencesRawMaterial` — só olhar `additionalGroups` direto.
function referencesTemplate(groups: IProductAdditionalGroup[], templateId: string): boolean {
  return groups.some((group) => group.templateId === templateId);
}

// specs/0041-item-adicional-vinculado-produto REQ-4 — mesmo raciocínio recursivo de
// `referencesRawMaterial` (produto composto pode ter o vínculo em qualquer nível de
// `nestedAdditionalGroups`), só que procurando `linkedProductId` em vez de `rawMaterialId`.
function referencesLinkedProduct(groups: IProductAdditionalGroup[], linkedProductId: string): boolean {
  return groups.some((group) =>
    group.options.some(
      (option) =>
        option.linkedProductId === linkedProductId ||
        (option.nestedAdditionalGroups && referencesLinkedProduct(option.nestedAdditionalGroups, linkedProductId)),
    ),
  );
}

interface LinkedRawMaterialLeanDocument {
  _id: string;
  name: string;
  priceDelta: number;
  description?: string;
  imageUrl?: string;
  tracksStock?: boolean;
  currentStock?: number;
}

// specs/0079-adicional-materia-prima-some-sem-estoque REQ-4/REQ-6 — "vínculo vivo" igual
// `resolveOptionLinkedProduct`, mas pra `rawMaterialId`: `name`/`priceDelta` sempre refletem a
// `RawMaterial` atual, nunca o snapshot digitado na opção. Matéria-prima removida mantém o último
// snapshot conhecido (mesmo comportamento de produto vinculado removido). Não aplica desconto de
// promoção — matéria-prima não entra em promoção (só `Product` entra).
export function resolveOptionLinkedRawMaterial(
  option: IProductAdditionalOption,
  rawMaterialsById: Map<string, LinkedRawMaterialLeanDocument>,
): IProductAdditionalOption {
  const nestedAdditionalGroups = option.nestedAdditionalGroups?.map((group) => resolveGroupLinkedRawMaterials(group, rawMaterialsById));
  const linked = option.rawMaterialId ? rawMaterialsById.get(option.rawMaterialId) : undefined;
  if (!linked) return nestedAdditionalGroups ? { ...option, nestedAdditionalGroups } : option;

  return {
    ...option,
    name: linked.name,
    priceDelta: linked.priceDelta,
    description: option.description ?? linked.description,
    imageUrl: option.imageUrl || linked.imageUrl,
    stockAvailable: !linked.tracksStock || (linked.currentStock ?? 0) > 0,
    nestedAdditionalGroups,
  };
}

function resolveGroupLinkedRawMaterials(
  group: IProductAdditionalGroup,
  rawMaterialsById: Map<string, LinkedRawMaterialLeanDocument>,
): IProductAdditionalGroup {
  return { ...group, options: group.options.map((option) => resolveOptionLinkedRawMaterial(option, rawMaterialsById)) };
}

function collectRawMaterialIds(groups: IProductAdditionalGroup[], acc: Set<string>): void {
  for (const group of groups) {
    for (const option of group.options) {
      if (option.rawMaterialId) acc.add(option.rawMaterialId);
      if (option.nestedAdditionalGroups) collectRawMaterialIds(option.nestedAdditionalGroups, acc);
    }
  }
}

// Mesma ordem de `resolveLinkedProducts`: depois de `resolveTemplates`, pra cobrir opções vindas de
// template reutilizável também.
//
// Achado de auditoria (2026-10-31, crítico) — filtra por `restaurantId` além de `_id`: sem isso,
// uma opção com `rawMaterialId` apontando pra matéria-prima de OUTRO restaurante (salva sem
// validação de posse, ver `catalog.controller.ts`) resolvia normalmente, vazando nome/preço de
// um recurso que não pertence a quem está vendo. `docs` sempre vem de uma única query já
// escopada por restaurante (todo chamador usa `restaurantId` ou busca um produto específico já
// carregado) — por isso é seguro derivar `restaurantId` do primeiro doc do lote.
async function resolveLinkedRawMaterials(docs: ProductLeanDocument[]): Promise<void> {
  if (docs.length === 0) return;
  const restaurantId = docs[0].restaurantId;
  const rawMaterialIds = new Set<string>();
  for (const doc of docs) {
    collectRawMaterialIds(doc.additionalGroups ?? [], rawMaterialIds);
  }
  if (rawMaterialIds.size === 0) return;

  const rawMaterials = await RawMaterialModel.find({ _id: { $in: [...rawMaterialIds] }, restaurantId })
    .select('_id name priceDelta description imageUrl tracksStock currentStock')
    .lean<LinkedRawMaterialLeanDocument[]>();
  const rawMaterialsById = new Map(rawMaterials.map((rawMaterial) => [rawMaterial._id, rawMaterial]));

  for (const doc of docs) {
    doc.additionalGroups = (doc.additionalGroups ?? []).map((group) => resolveGroupLinkedRawMaterials(group, rawMaterialsById));
  }
}

function templateToOptions(template: AdditionalGroupTemplateLeanDocument, groupId: string): IProductAdditionalOption[] {
  return template.options.map((option) => ({
    id: option.id,
    groupId,
    name: option.name,
    priceDelta: option.priceDelta,
    rawMaterialId: option.rawMaterialId,
    linkedProductId: option.linkedProductId,
    imageUrl: option.imageUrl,
    description: option.description,
  }));
}

// specs/0041-item-adicional-vinculado-produto REQ-3 — "vínculo vivo" igual `resolveGroup`, mas
// pra opções com `linkedProductId`: `name` sempre reflete o produto vinculado ATUAL (nunca o
// snapshot persistido na opção). Pura de propósito, mesmo raciocínio de `resolveGroup`.
//
// specs/0044-promocoes-produtos (follow-up) — `priceDelta` de uma opção vinculada NUNCA é
// digitado nem armazenado (schema/model garantem isso — ver catalog.schemas.ts): é sempre
// substituído aqui pelo `price` ATUAL do produto vinculado, com o desconto da promoção ativa
// (`promotionsByProductId`, default vazio — mantém as chamadas de teste antigas sem promoção
// passando) aplicado por cima. Isso implementa "opção B" acordada com o usuário: o preço do
// adicional vinculado segue o preço avulso do produto automaticamente, sem risco de
// dessincronia — quem quiser um preço de combo diferente do avulso não vincula o produto (usa
// `priceDelta` livre em vez de `linkedProductId`).
//
// specs/0056-preco-adicional-vinculado-sincroniza-produto (follow-up) — `imageUrl`, diferente de
// `name`/`priceDelta`, NÃO é forçado aqui: bug real reportado pelo usuário — sobrescrever sempre
// com `linked.imageUrl` descartava silenciosamente qualquer foto própria que o operador enviasse
// pra opção (voltava a foto do produto no próximo carregamento da página, mesmo já salva). A web
// carrega `imageUrl` automaticamente a partir do produto SÓ no momento em que ele é escolhido
// (`AdditionalGroupFieldsEditor`), mas depois disso é um campo normal, editável e persistido —
// `option.imageUrl` (via `...option` abaixo) já é o valor certo, sem precisar tocar aqui.
export function resolveOptionLinkedProduct(
  option: IProductAdditionalOption,
  productsById: Map<string, LinkedProductLeanDocument>,
  promotionsByProductId: Map<string, IPromotion> = new Map(),
): IProductAdditionalOption {
  const nestedAdditionalGroups = option.nestedAdditionalGroups?.map((group) =>
    resolveGroupLinkedProducts(group, productsById, promotionsByProductId),
  );
  const linked = option.linkedProductId ? productsById.get(option.linkedProductId) : undefined;
  if (!linked) return nestedAdditionalGroups ? { ...option, nestedAdditionalGroups } : option;

  const promotion = option.linkedProductId ? promotionsByProductId.get(option.linkedProductId) : undefined;
  const priceDelta = promotion ? computePromotionalPrice(linked.price, promotion.discountPercentage) : linked.price;

  return {
    ...option,
    name: linked.name,
    description: option.description ?? linked.description,
    priceDelta,
    stockAvailable: !linked.tracksStock || (linked.stockQuantity ?? 0) > 0,
    nestedAdditionalGroups,
  };
}

function resolveGroupLinkedProducts(
  group: IProductAdditionalGroup,
  productsById: Map<string, LinkedProductLeanDocument>,
  promotionsByProductId: Map<string, IPromotion>,
): IProductAdditionalGroup {
  return { ...group, options: group.options.map((option) => resolveOptionLinkedProduct(option, productsById, promotionsByProductId)) };
}

// REQ-3 — "vínculo vivo": um grupo com `templateId` sempre reflete os dados ATUAIS do template
// (nunca o que foi persistido no documento do produto, que é só um snapshot congelado de quando
// foi vinculado — ver comentário em `product.entity.ts`). Pura (sem I/O) de propósito — é a única
// peça de lógica desta classe testável sem mocar o Model do Mongoose (convenção deste projeto:
// `.mongoose.repository.ts` não ganha teste unitário próprio, só via repositório mockado nos
// testes de controller — ver `migrate-operator-roles-to-dono.spec.ts` — mas essa regra não cobre
// uma função pura extraída e exportada como esta).
export function resolveGroup(
  group: IProductAdditionalGroup,
  templatesById: Map<string, AdditionalGroupTemplateLeanDocument>,
): IProductAdditionalGroup {
  if (!group.templateId) return group;
  const template = templatesById.get(group.templateId);
  if (!template) return group; // template apagado/não encontrado — mantém o último snapshot conhecido
  return {
    ...group,
    name: template.name,
    type: template.type,
    required: template.required,
    minSelections: template.minSelections,
    maxSelections: template.maxSelections,
    options: templateToOptions(template, group.id),
  };
}

// Achado de auditoria (2026-10-31, crítico) — mesmo raciocínio de `resolveLinkedRawMaterials`:
// filtra por `restaurantId` além de `_id`, pra um `templateId` de outro restaurante nunca
// resolver.
async function resolveTemplates(docs: ProductLeanDocument[]): Promise<void> {
  if (docs.length === 0) return;
  const restaurantId = docs[0].restaurantId;
  const templateIds = new Set<string>();
  for (const doc of docs) {
    for (const group of doc.additionalGroups ?? []) {
      if (group.templateId) templateIds.add(group.templateId);
    }
  }
  if (templateIds.size === 0) return;

  const templates = await AdditionalGroupTemplateModel.find({ _id: { $in: [...templateIds] }, restaurantId }).lean<
    AdditionalGroupTemplateLeanDocument[]
  >();
  const templatesById = new Map(templates.map((template) => [template._id, template]));

  for (const doc of docs) {
    doc.additionalGroups = (doc.additionalGroups ?? []).map((group) => resolveGroup(group, templatesById));
  }
}

function collectLinkedProductIds(groups: IProductAdditionalGroup[], acc: Set<string>): void {
  for (const group of groups) {
    for (const option of group.options) {
      if (option.linkedProductId) acc.add(option.linkedProductId);
      if (option.nestedAdditionalGroups) collectLinkedProductIds(option.nestedAdditionalGroups, acc);
    }
  }
}

// specs/0041-item-adicional-vinculado-produto REQ-3 — chamada sempre DEPOIS de `resolveTemplates`
// (nunca antes): um grupo vinculado a template só revela suas opções — e um `linkedProductId`
// eventual dentro delas — depois de resolvido; chamar na ordem contrária deixaria de resolver o
// nome/imagem de opções vindas de template.
// Achado de auditoria (2026-10-31, crítico) — mesmo raciocínio de `resolveLinkedRawMaterials`:
// filtra por `restaurantId` além de `_id`. Sem isso, um `linkedProductId` apontando pra produto
// de outro restaurante (descoberto via rota pública de cardápio) exibia nome/preço/disponibilidade
// desse produto como se fosse um adicional do próprio cardápio, sem consentimento do dono.
async function resolveLinkedProducts(docs: ProductLeanDocument[], promotionsByProductId: Map<string, IPromotion>): Promise<void> {
  if (docs.length === 0) return;
  const restaurantId = docs[0].restaurantId;
  const linkedProductIds = new Set<string>();
  for (const doc of docs) {
    collectLinkedProductIds(doc.additionalGroups ?? [], linkedProductIds);
  }
  if (linkedProductIds.size === 0) return;

  const linkedProducts = await ProductModel.find({ _id: { $in: [...linkedProductIds] }, restaurantId })
    .select('_id name price description tracksStock stockQuantity')
    .lean<LinkedProductLeanDocument[]>();
  const productsById = new Map(linkedProducts.map((product) => [product._id, product]));

  for (const doc of docs) {
    doc.additionalGroups = (doc.additionalGroups ?? []).map((group) => resolveGroupLinkedProducts(group, productsById, promotionsByProductId));
  }
}

/**
 * specs/0044-promocoes-produtos REQ-2/REQ-3 — cruza os produtos lidos com as promoções
 * "efetivamente ativas" (`isPromotionCurrentlyActive`, isActive + dentro da janela de datas) dos
 * restaurantes envolvidos, preenchendo `activePromotionPercentage`/`promotionalPrice` nos que
 * estão em promoção. Devolve o map productId -> promoção, reaproveitado por
 * `resolveLinkedProducts` (REQ-8: mesma promoção desconta o `priceDelta` de opções vinculadas a
 * esse produto).
 */
async function resolvePromotions(
  docs: ProductLeanDocument[],
  promotionRepository: IPromotionRepository,
  // specs/0365 REQ-10 — pedido agendado: preço da promoção no horário agendado, não agora.
  now: Date = new Date(),
): Promise<Map<string, IPromotion>> {
  const restaurantIds = new Set(docs.map((doc) => doc.restaurantId));
  const promotionsByProductId = new Map<string, IPromotion>();

  for (const restaurantId of restaurantIds) {
    const activePromotions = await promotionRepository.findActiveByRestaurantId(restaurantId);
    for (const promotion of activePromotions) {
      if (!isPromotionCurrentlyActive(promotion, now)) continue;
      for (const productId of promotion.productIds) {
        promotionsByProductId.set(productId, promotion);
      }
    }
  }

  for (const doc of docs) {
    const promotion = promotionsByProductId.get(doc._id);
    if (!promotion) continue;
    doc.activePromotionPercentage = promotion.discountPercentage;
    doc.promotionalPrice = computePromotionalPrice(doc.price, promotion.discountPercentage);
  }

  return promotionsByProductId;
}

/**
 * specs/0253 REQ-1/REQ-4 — mesmos passos de leitura de `findById`/`listByRestaurant` (modelo de
 * grupo, produto vinculado, matéria-prima vinculada) para quem lê a árvore de `additionalGroups`
 * por conta própria — o cardápio leve (`MenuCategoryMongooseRepository`) só precisa dela para
 * calcular `hasPricedAdditionals`, sem mandar a árvore para o app. Sem promoção: o desconto não
 * muda se o adicional custa mais que zero.
 */
export async function resolveAdditionalGroupsForReading<T extends { _id: string; restaurantId: string; additionalGroups?: IProductAdditionalGroup[] }>(
  docs: T[],
): Promise<void> {
  const leanDocs = docs as unknown as ProductLeanDocument[];
  await resolveTemplates(leanDocs);
  await resolveLinkedProducts(leanDocs, new Map());
  await resolveLinkedRawMaterials(leanDocs);
}

/** QA B21 (04/12/2026) — NCM, CEST e GTIN apagados no cadastro chegam como `''`: saem do `$set` e vão para o
 * `$unset` (antes o campo vazio nem era enviado e o código antigo ficava). Sem o NCM, a emissão volta ao padrão. */
const CLEARABLE_FISCAL_CODES = ['ncmCode', 'cestCode', 'gtin'] as const;

export function splitClearedFiscalCodes<T extends Partial<Record<(typeof CLEARABLE_FISCAL_CODES)[number], string>>>(input: T): { set: T; unset: Record<string, ''> } {
  const set = { ...input };
  const unset: Record<string, ''> = {};
  for (const key of CLEARABLE_FISCAL_CODES) {
    if (typeof set[key] === 'string' && set[key]!.trim() === '') {
      delete set[key];
      unset[key] = '';
    }
  }
  return { set, unset };
}

export class ProductMongooseRepository implements IProductRepository {
  constructor(private readonly promotionRepository: IPromotionRepository) {}

  async findById(id: string, options?: ProductReadOptions): Promise<IProduct | null> {
    const doc = await ProductModel.findById(id).lean<ProductLeanDocument>();
    if (!doc) return null;
    const promotionsByProductId = await resolvePromotions([doc], this.promotionRepository, options?.pricingAt);
    await resolveTemplates([doc]);
    await resolveLinkedProducts([doc], promotionsByProductId);
    await resolveLinkedRawMaterials([doc]);
    return toEntity(doc);
  }

  // Achado crítico de auditoria pré-produção (31/10/2026) — "reserva de estoque no checkout:
  // N+1 sequencial por item/adicional": `StockReservationService.isTracked` chamava `findById`
  // (que por sua vez resolve promoção/template/produto e matéria-prima vinculados — caro) uma
  // vez por produto de cada item/adicional do pedido. Este método busca TODOS de uma vez, num só
  // round-trip, e de propósito NÃO resolve promoção/template/vínculos (quem usa este método só
  // precisa de `restaurantId`/`tracksStock`, nunca dessas resoluções extras).
  async findManyByIds(ids: string[]): Promise<IProduct[]> {
    if (ids.length === 0) return [];
    const docs = await ProductModel.find({ _id: { $in: ids } }).lean<ProductLeanDocument[]>();
    return docs.map(toEntity);
  }

  async listByRestaurant(restaurantId: string, filters?: IProductListFilters): Promise<IProduct[]> {
    const docs = await ProductModel.find(buildListQuery(restaurantId, filters)).lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  // Achado da auditoria pré-produção (31/10/2026) — "listas carregam tudo de uma vez; paginação
  // só no front": `listByRestaurant` acima continua intacto (vários consumidores internos do
  // BFF precisam da lista inteira); este método paginado é só pra tela de lista de produtos da
  // retaguarda. `createdAt` desc como ordenação estável (sem isso, skip/limit sobre `_id`
  // aleatório — UUID, não ObjectId sequencial — não garante página alguma consistente).
  async listByRestaurantPage(
    restaurantId: string,
    filters: IProductListFilters,
    pagination: { skip: number; limit: number },
  ): Promise<{ items: IProduct[]; total: number }> {
    const query = buildListQuery(restaurantId, filters);
    const [docs, total] = await Promise.all([
      ProductModel.find(query).sort({ createdAt: -1 }).skip(pagination.skip).limit(pagination.limit).lean<ProductLeanDocument[]>(),
      ProductModel.countDocuments(query),
    ]);
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return { items: docs.map(toEntity), total };
  }

  async create(restaurantId: string, input: NewProductInput): Promise<IProduct> {
    const tracksStock = input.tracksStock ?? input.stockQuantity !== undefined;
    const { set } = splitClearedFiscalCodes(syncPrimaryImage(input));
    const doc = await ProductModel.create({
      restaurantId,
      ...set,
      tracksStock,
      stockQuantity: tracksStock ? input.stockQuantity ?? 0 : input.stockQuantity,
    });
    return toEntity(doc.toObject() as ProductLeanDocument);
  }

  async update(id: string, input: ProductUpdateInput): Promise<IProduct> {
    // `$set` com `imageUrl: undefined` é silenciosamente ignorado pelo driver do Mongo (não
    // remove o campo) — mesmo cuidado já tomado em `MenuCategoryMongooseRepository.update`:
    // galeria esvaziada (`images: []`) precisa de `$unset` explícito pra tirar a foto principal
    // de verdade, não só deixar o valor antigo intacto.
    const normalized = syncPrimaryImage(input);
    const tracksStock = normalized.tracksStock ?? (normalized.stockQuantity !== undefined ? true : undefined);
    const { set: withoutClearedCodes, unset: clearedCodes } = splitClearedFiscalCodes(normalized);
    const { imageUrl, ...rest } = withoutClearedCodes;
    if (tracksStock !== undefined) rest.tracksStock = tracksStock;
    if (tracksStock && normalized.stockQuantity === undefined) rest.stockQuantity = 0;
    const unset = { ...clearedCodes, ...(imageUrl === undefined && input.images !== undefined ? { imageUrl: '' } : {}) };
    const doc = await ProductModel.findByIdAndUpdate(
      id,
      {
        $set: imageUrl === undefined && input.images !== undefined ? rest : { ...rest, imageUrl },
        ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
      },
      { new: true },
    ).lean<ProductLeanDocument>();
    return toEntity(doc as ProductLeanDocument);
  }

  async setAvailable(id: string, isAvailable: boolean): Promise<IProduct> {
    const doc = await ProductModel.findByIdAndUpdate(
      id,
      { $set: { isAvailable } },
      { new: true },
    ).lean<ProductLeanDocument>();
    return toEntity(doc as ProductLeanDocument);
  }

  async findActiveByRawMaterialId(restaurantId: string, rawMaterialId: string): Promise<IAffectedProduct[]> {
    // Sem query recursiva nativa do Mongo pra árvore de profundidade arbitrária — filtra em
    // memória (catálogo por restaurante é pequeno o suficiente pra isso ser aceitável nesta v1).
    const docs = await ProductModel.find({ restaurantId, isAvailable: true }).lean<ProductLeanDocument[]>();
    return docs
      .filter((doc) => referencesRawMaterial(doc.additionalGroups ?? [], rawMaterialId))
      .map((doc) => ({ id: doc._id, name: doc.name }));
  }

  async findActiveByTemplateId(restaurantId: string, templateId: string): Promise<IAffectedProduct[]> {
    const docs = await ProductModel.find({ restaurantId, isAvailable: true }).lean<ProductLeanDocument[]>();
    return docs
      .filter((doc) => referencesTemplate(doc.additionalGroups ?? [], templateId))
      .map((doc) => ({ id: doc._id, name: doc.name }));
  }

  async remove(id: string): Promise<void> {
    await ProductModel.findByIdAndDelete(id);
  }

  async countAnyByRawMaterialId(restaurantId: string, rawMaterialId: string): Promise<number> {
    // Diferente de `findActiveByRawMaterialId` — sem `isAvailable: true`, pra REQ-5 (bloquear
    // exclusão se já foi usado alguma vez, ativo ou não).
    const docs = await ProductModel.find({ restaurantId }).lean<ProductLeanDocument[]>();
    return docs.filter((doc) => referencesRawMaterial(doc.additionalGroups ?? [], rawMaterialId)).length;
  }

  async countAnyByTemplateId(restaurantId: string, templateId: string): Promise<number> {
    const docs = await ProductModel.find({ restaurantId }).lean<ProductLeanDocument[]>();
    return docs.filter((doc) => referencesTemplate(doc.additionalGroups ?? [], templateId)).length;
  }

  /**
   * specs/0028-destaques-vendidos-banners REQ-3 — mesmo padrão de
   * `MenuCategoryMongooseRepository.reorder`: só reatribui `featuredOrder` de produtos que
   * realmente pertencem a este restaurante, ignora ids de fora (isolamento multi-tenant).
   */
  async reorderFeatured(restaurantId: string, orderedIds: string[]): Promise<IProduct[]> {
    const owned = await ProductModel.find({ restaurantId }).select('_id').lean<{ _id: string }[]>();
    const ownedIds = new Set(owned.map((doc) => doc._id));

    await Promise.all(
      orderedIds
        .filter((id) => ownedIds.has(id))
        .map((id, index) => ProductModel.updateOne({ _id: id }, { $set: { featuredOrder: index } })),
    );

    const docs = await ProductModel.find({ restaurantId, isFeatured: true })
      .sort({ featuredOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login — mesma query de
   * `reorderFeatured` (sem a parte de reatribuir `featuredOrder`), mas só produtos
   * **disponíveis** (`reorderFeatured` é retaguarda, mostra tudo pro operador reordenar).
   */
  async getFeatured(restaurantId: string): Promise<IProduct[]> {
    const docs = await ProductModel.find({ restaurantId, isFeatured: true, isAvailable: true })
      .sort({ featuredOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-9 — cópia de `reorderFeatured`
   * pro par `isBestSeller`/`bestSellerOrder`.
   */
  async reorderBestSellers(restaurantId: string, orderedIds: string[]): Promise<IProduct[]> {
    const owned = await ProductModel.find({ restaurantId }).select('_id').lean<{ _id: string }[]>();
    const ownedIds = new Set(owned.map((doc) => doc._id));

    await Promise.all(
      orderedIds
        .filter((id) => ownedIds.has(id))
        .map((id, index) => ProductModel.updateOne({ _id: id }, { $set: { bestSellerOrder: index } })),
    );

    const docs = await ProductModel.find({ restaurantId, isBestSeller: true })
      .sort({ bestSellerOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0117-vitrine-manual-e-ajustes-formularios REQ-1/REQ-3 — cópia de `getFeatured` pro par
   * `isBestSeller`/`bestSellerOrder` (substitui o cálculo por volume de pedidos que existia
   * antes desta spec — mesma URL de endpoint, implementação trocada).
   */
  async getBestSellers(restaurantId: string): Promise<IProduct[]> {
    const docs = await ProductModel.find({ restaurantId, isBestSeller: true, isAvailable: true })
      .sort({ bestSellerOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-9 — cópia de `reorderFeatured` pro
   * par `isSuggestedInCart`/`cartSuggestionOrder`.
   */
  async reorderCartSuggestions(restaurantId: string, orderedIds: string[]): Promise<IProduct[]> {
    const owned = await ProductModel.find({ restaurantId }).select('_id').lean<{ _id: string }[]>();
    const ownedIds = new Set(owned.map((doc) => doc._id));

    await Promise.all(
      orderedIds
        .filter((id) => ownedIds.has(id))
        .map((id, index) => ProductModel.updateOne({ _id: id }, { $set: { cartSuggestionOrder: index } })),
    );

    const docs = await ProductModel.find({ restaurantId, isSuggestedInCart: true })
      .sort({ cartSuggestionOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0117-vitrine-manual-e-ajustes-formularios REQ-2/REQ-4 — cópia de `getFeatured` pro par
   * `isSuggestedInCart`/`cartSuggestionOrder`.
   */
  async getCartSuggestions(restaurantId: string): Promise<IProduct[]> {
    const docs = await ProductModel.find({ restaurantId, isSuggestedInCart: true, isAvailable: true })
      .sort({ cartSuggestionOrder: 1 })
      .lean<ProductLeanDocument[]>();
    const promotionsByProductId = await resolvePromotions(docs, this.promotionRepository);
    await resolveTemplates(docs);
    await resolveLinkedProducts(docs, promotionsByProductId);
    await resolveLinkedRawMaterials(docs);
    return docs.map(toEntity);
  }

  /**
   * specs/0109-galeria-fotos-produto REQ-13 — usada antes de apagar uma foto removida da galeria
   * do S3 (edição ou exclusão do produto), pra não apagar uma URL que outro produto do mesmo
   * restaurante ainda referencia.
   */
  async existsProductWithImageUrl(restaurantId: string, url: string, excludingProductId: string): Promise<boolean> {
    const count = await ProductModel.countDocuments({
      restaurantId,
      _id: { $ne: excludingProductId },
      $or: [{ imageUrl: url }, { images: url }],
    });
    return count > 0;
  }

  async countByMenuCategory(restaurantId: string, menuCategoryId: string): Promise<number> {
    return ProductModel.countDocuments({ restaurantId, menuCategoryId });
  }

  async decrementStock(id: string, quantity: number): Promise<boolean> {
    const result = await ProductModel.updateOne(
      { _id: id, tracksStock: true, stockQuantity: { $gte: quantity } },
      { $inc: { stockQuantity: -quantity } },
    );
    return result.modifiedCount > 0;
  }

  async decrementStockIfAvailable(id: string, quantity: number): Promise<boolean> {
    return this.decrementStock(id, quantity);
  }

  async restoreStock(id: string, quantity: number): Promise<boolean> {
    const result = await ProductModel.updateOne({ _id: id }, { $inc: { stockQuantity: quantity } });
    return result.modifiedCount > 0;
  }

  async incrementStock(id: string, quantity: number): Promise<boolean> {
    // Pedido explícito do usuário (follow-up) — mesma regra de `decrementStock`: só soma em
    // produtos com `stockQuantity` já definido (feito sob demanda = `null`/ausente, nunca mexido).
    const result = await ProductModel.updateOne(
      { _id: id, tracksStock: true, stockQuantity: { $ne: null } },
      { $inc: { stockQuantity: quantity } },
    );
    return result.matchedCount > 0;
  }

  async findAnyByLinkedProductId(restaurantId: string, linkedProductId: string): Promise<IAffectedProduct[]> {
    // Sem `isAvailable: true` — REQ-4 bloqueia a exclusão independente do produto que usa o
    // vínculo estar disponível ou não (mesmo espírito de `countAnyByRawMaterialId`).
    const docs = await ProductModel.find({ restaurantId }).lean<ProductLeanDocument[]>();
    return docs
      .filter((doc) => referencesLinkedProduct(doc.additionalGroups ?? [], linkedProductId))
      .map((doc) => ({ id: doc._id, name: doc.name }));
  }

  async findForeignAdditionalReferences(restaurantId: string, groups: IProductAdditionalGroupInput[]): Promise<string[]> {
    const rawMaterialIds = new Set<string>();
    const linkedProductIds = new Set<string>();
    const templateIds = new Set<string>();
    collectAdditionalReferenceIds(groups, rawMaterialIds, linkedProductIds, templateIds);

    const foreign: string[] = [];

    if (rawMaterialIds.size > 0) {
      const owned = await RawMaterialModel.find({ _id: { $in: [...rawMaterialIds] }, restaurantId }).select('_id').lean<{ _id: string }[]>();
      const ownedIds = new Set(owned.map((doc) => doc._id));
      for (const id of rawMaterialIds) if (!ownedIds.has(id)) foreign.push(id);
    }
    if (linkedProductIds.size > 0) {
      const owned = await ProductModel.find({ _id: { $in: [...linkedProductIds] }, restaurantId }).select('_id').lean<{ _id: string }[]>();
      const ownedIds = new Set(owned.map((doc) => doc._id));
      for (const id of linkedProductIds) if (!ownedIds.has(id)) foreign.push(id);
    }
    if (templateIds.size > 0) {
      const owned = await AdditionalGroupTemplateModel.find({ _id: { $in: [...templateIds] }, restaurantId }).select('_id').lean<{ _id: string }[]>();
      const ownedIds = new Set(owned.map((doc) => doc._id));
      for (const id of templateIds) if (!ownedIds.has(id)) foreign.push(id);
    }

    return foreign;
  }
}

// Achado de auditoria (2026-10-31, crítico) — mesmo papel de `collectRawMaterialIds`/
// `collectLinkedProductIds` acima, mas operando no tipo de ENTRADA (`IProductAdditionalGroupInput`,
// aceito em `saveProductSchema`/`updateProductSchema`), que inclui o grupo-referência a template
// ({id, productId, templateId}, sem `options` próprias) além do grupo inline completo — por isso
// não dá pra reaproveitar os coletores existentes (que só conhecem a forma de leitura, já
// resolvida). Usado só por `findForeignAdditionalReferences`, chamado ANTES de persistir.
function collectAdditionalReferenceIds(
  groups: IProductAdditionalGroupInput[],
  rawMaterialIds: Set<string>,
  linkedProductIds: Set<string>,
  templateIds: Set<string>,
): void {
  for (const group of groups) {
    if (group.templateId) templateIds.add(group.templateId);
    if (!('options' in group)) continue;
    for (const option of group.options) {
      if (option.rawMaterialId) rawMaterialIds.add(option.rawMaterialId);
      if (option.linkedProductId) linkedProductIds.add(option.linkedProductId);
      if (option.nestedAdditionalGroups) collectAdditionalReferenceIds(option.nestedAdditionalGroups, rawMaterialIds, linkedProductIds, templateIds);
    }
  }
}
