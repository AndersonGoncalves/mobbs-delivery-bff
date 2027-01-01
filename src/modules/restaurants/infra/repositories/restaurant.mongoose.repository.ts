import { randomBytes } from 'crypto';
import { escapeRegex } from '../../../../shared/utils/escape-regex';
import { buildDefaultShareMessage } from '../../domain/default-share-message';
import { normalizeScheduledOrders } from '../../domain/scheduled-orders';
import { OrderType, PaymentMethod } from '../../../orders/domain/entities/order.entity';
import {
  CashRegisterMode,
  DeliveryFeeMode,
  IAsaasSubaccountData,
  IBusinessHours,
  IDeliveryFeeZone,
  IPreviousAsaasSubaccount,
  IRestaurant,
  IRestaurantAddress,
  IRestaurantBilling,
  IRestaurantManualBlock,
  IRestaurantBanner,
  IRestaurantOpeningConfirmation,
  IRestaurantSignupInfo,
  IScheduledOrdersSettings,
  PixKeyType,
  IFoodSyncStatus,
  IIntegrationHealth,
  IntegrationHealthKey,
} from '../../domain/entities/restaurant.entity';
import {
  IRestaurantRepository,
  IRestaurantLocation,
  IRestaurantLocationFilter,
  OpeningConfirmationStep,
  RestaurantProfileUpdate,
} from '../../domain/repositories/restaurant.repository.interface';
import { RestaurantModel } from '../models/restaurant.mongoose.model';

interface RestaurantLeanDocument {
  _id: string;
  name: string;
  slug: string;
  isActive: boolean;
  // `null` depois de `$set: { logoUrl: null }` (remoção explícita) — normalizado pra `undefined`
  // em `toEntity`, já que `IRestaurant.logoUrl` nunca guarda null. Mesmo padrão de
  // `defaultProductImageUrl` abaixo.
  logoUrl?: string | null;
  primaryColor?: string;
  onPrimaryColor?: string;
  // `null` depois de `$set: { defaultProductImageUrl: null }` (remoção explícita) — normalizado
  // pra `undefined` em `toEntity`, já que `IRestaurant.defaultProductImageUrl` nunca guarda null.
  defaultProductImageUrl?: string | null;
  businessHours?: IBusinessHours[];
  address?: IRestaurantAddress;
  phone?: string;
  document?: string;
  minimumOrderValue?: number;
  stockControlEnabled?: boolean;
  cashbackPercent?: number;
  loyaltyGoalOrders?: number;
  loyaltyRewardValue?: number;
  loyaltyMinOrderValue?: number;
  cashbackProductIds?: string[];
  cashbackCategoryIds?: string[];
  loyaltyProductIds?: string[];
  loyaltyCategoryIds?: string[];
  deliveryFeeCents?: number;
  shareMessage?: string;
  welcomeMessage?: string;
  welcomeCardColor?: string;
  referralCode?: string;
  pixKey?: string;
  pixKeyType?: PixKeyType;
  pixBeneficiaryName?: string;
  whatsappConnected?: boolean;
  productImageOnRight?: boolean;
  useWhiteBackground?: boolean;
  useWhiteBottomNavBar?: boolean;
  useWhiteTextFieldColor?: boolean;
  useWhiteSearchFieldColor?: boolean;
  showBestSellers?: boolean;
  showHighlights?: boolean;
  showBanners?: boolean;
  showReorderTag?: boolean;
  showMostPurchasedTag?: boolean;
  banners?: IRestaurantBanner[];
  allowCustomerCancelOrder?: boolean;
  deliveryFeeMode?: DeliveryFeeMode;
  deliveryFeeZones?: IDeliveryFeeZone[];
  // specs/0275 — `null` depois de limpar no formulário; normalizado pra `undefined` em `toEntity`.
  deliveryFeeOtherNeighborhoodsCents?: number | null;
  servedCities?: string[];
  billing?: IRestaurantBilling;
  manualBlock?: IRestaurantManualBlock | null;
  instagramUrl?: string;
  deliveryTimeMinMinutes?: number;
  deliveryTimeMaxMinutes?: number;
  pickupTimeMinMinutes?: number;
  pickupTimeMaxMinutes?: number;
  rating?: number;
  ratingCount?: number;
  showHighlightsInMultipleRows?: boolean;
  showBestSellersInMultipleRows?: boolean;
  showCartSuggestions?: boolean;
  category?: string;
  businessHoursReviewedAt?: Date;
  onboardingVisitedItems?: string[];
  openingConfirmation?: { addressConfirmedAt?: Date | null; businessHoursConfirmedAt?: Date | null } | null;
  acceptedPaymentMethods?: PaymentMethod[];
  autoConfirmPaymentMethods?: PaymentMethod[];
  orderTypes?: OrderType[];
  scheduledOrders?: Partial<IScheduledOrdersSettings>;
  notifyRestaurantOnNewOrder?: boolean;
  newOrderRestaurantWhatsAppTemplate?: string;
  notifyCustomerOnOrderConfirmed?: boolean;
  orderConfirmedWhatsAppTemplate?: string;
  notifyCustomerOnPixConfirmed?: boolean;
  pixConfirmedWhatsAppTemplate?: string;
  notifyCustomerOnPixProofRequest?: boolean;
  pixProofRequestWhatsAppTemplate?: string;
  notifyCustomerOnOrderCreated?: boolean;
  orderReceiptWhatsAppTemplate?: string;
  notifyCustomerOnOrderOutForDelivery?: boolean;
  notifyCustomerOnOrderReadyForPickup?: boolean;
  orderOutForDeliveryWhatsAppTemplate?: string;
  orderReadyForPickupWhatsAppTemplate?: string;
  notifyCustomerOnOrderPreparing?: boolean;
  orderPreparingWhatsAppTemplate?: string;
  notifyCustomerOnOrderCancelled?: boolean;
  orderCancelledWhatsAppTemplate?: string;
  notifyCustomerOnOrderDelivered?: boolean;
  orderDeliveredWhatsAppTemplate?: string;
  facebookUrl?: string;
  cashRegisterMode?: CashRegisterMode;
  cashRegisterAutoCloseMode?: CashRegisterMode;
  cashRegisterAutoCloseTime?: string;
  cashRegisterDefaultOpeningBalance?: number;
  cashRegisterBlockOpenTables?: boolean;
  customerBlockingEnabled?: boolean;
  driveThruEnabled?: boolean;
  kanbanShowClosedColumns?: boolean;
  kanbanAutoCollapseAwaiting?: boolean;
  selfServicePaymentFlow?: 'counter' | 'table';
  selfServiceTableMode?: 'comandas-only' | 'tables-and-comandas';
  tableServicePanelSide?: 'right' | 'left';
  scaleType?: 'connected' | 'label';
  scaleLabelContent?: 'weight' | 'price';
  scaleLabelProductCodeDigits?: number;
  selfServiceComandaMin?: number;
  selfServiceComandaMax?: number;
  // specs/0386 — `null` depois de "Remover limite"; normalizado pra `undefined` em `toEntity`.
  selfServiceComandaSpendingLimit?: number | null;
  autoPrintEnabled?: boolean;
  autoPrintIntervalSeconds?: number;
  autoPrintMaxAgeMinutes?: number;
  autoPrintApiKey?: string;
  autoPrintLastPolledAt?: string;
  totemEnabled?: boolean;
  totemPaymentMethods?: PaymentMethod[];
  totemApiKey?: string;
  paymentWebhookApiKey?: string;
  onlinePaymentsEnabled?: boolean;
  asaasAccountId?: string;
  asaasWalletId?: string;
  asaasApiKey?: string;
  asaasWebhookToken?: string;
  asaasSubaccountData?: IAsaasSubaccountData;
  previousAsaasSubaccounts?: IPreviousAsaasSubaccount[];
  asaasCheckoutWebhookRegistered?: boolean;
  mercadoPagoAccessToken?: string;
  mercadoPagoRefreshToken?: string;
  mercadoPagoUserId?: string;
  mercadoPagoTokenExpiresAt?: string;
  instagramAccessToken?: string;
  instagramAccountId?: string;
  instagramPageId?: string;
  instagramUsername?: string;
  ifoodMerchantId?: string;
  ifoodClientId?: string;
  ifoodClientSecret?: string;
  ifoodConnectedAt?: string;
  ifoodSyncStatus?: IFoodSyncStatus;
  ifoodSyncStatusAt?: string;
  ifoodSyncError?: string;
  integrationHealth?: Partial<Record<IntegrationHealthKey, IIntegrationHealth>>;
  ninetyNineFoodAppShopId?: string;
  ninetyNineFoodAuthToken?: string;
  ninetyNineFoodTokenExpiresAt?: string;
  ninetyNineFoodConnectedAt?: string;
  ninetyNineFoodAuthorizationPendingAt?: string;
  ninetyNineFoodEntregaActivatedAt?: string;
  keetaShopId?: string;
  keetaBrandId?: string;
  keetaAccessToken?: string;
  keetaRefreshToken?: string;
  keetaTokenExpiresAt?: string;
  keetaConnectedAt?: string;
  keetaAuthorizationState?: string;
  rappiStoreId?: string;
  rappiStoreName?: string;
  rappiConnectedAt?: string;
}

const ALL_PAYMENT_METHODS: PaymentMethod[] = ['creditCard', 'debitCard', 'pix', 'cash'];

function toEntity(doc: RestaurantLeanDocument): IRestaurant {
  return {
    id: doc._id,
    name: doc.name,
    slug: doc.slug,
    isActive: doc.isActive,
    logoUrl: doc.logoUrl ?? undefined,
    primaryColor: doc.primaryColor,
    onPrimaryColor: doc.onPrimaryColor,
    defaultProductImageUrl: doc.defaultProductImageUrl ?? undefined,
    businessHours: doc.businessHours ?? [],
    address: doc.address,
    phone: doc.phone,
    document: doc.document,
    minimumOrderValue: doc.minimumOrderValue ?? 0,
    stockControlEnabled: doc.stockControlEnabled ?? false,
    cashbackPercent: doc.cashbackPercent,
    loyaltyGoalOrders: doc.loyaltyGoalOrders,
    loyaltyRewardValue: doc.loyaltyRewardValue,
    loyaltyMinOrderValue: doc.loyaltyMinOrderValue,
    cashbackProductIds: doc.cashbackProductIds ?? [],
    cashbackCategoryIds: doc.cashbackCategoryIds ?? [],
    loyaltyProductIds: doc.loyaltyProductIds ?? [],
    loyaltyCategoryIds: doc.loyaltyCategoryIds ?? [],
    deliveryFeeCents: doc.deliveryFeeCents ?? 0,
    shareMessage: doc.shareMessage ?? buildDefaultShareMessage(doc.name),
    welcomeMessage: doc.welcomeMessage,
    welcomeCardColor: doc.welcomeCardColor,
    referralCode: doc.referralCode,
    pixKey: doc.pixKey,
    pixKeyType: doc.pixKeyType,
    pixBeneficiaryName: doc.pixBeneficiaryName,
    whatsappConnected: doc.whatsappConnected ?? false,
    productImageOnRight: doc.productImageOnRight ?? true,
    useWhiteBackground: doc.useWhiteBackground ?? false,
    useWhiteBottomNavBar: doc.useWhiteBottomNavBar ?? true,
    useWhiteTextFieldColor: doc.useWhiteTextFieldColor ?? false,
    useWhiteSearchFieldColor: doc.useWhiteSearchFieldColor ?? false,
    showBestSellers: doc.showBestSellers ?? false,
    showHighlights: doc.showHighlights ?? true,
    showBanners: doc.showBanners ?? true,
    showReorderTag: doc.showReorderTag ?? true,
    showMostPurchasedTag: doc.showMostPurchasedTag ?? true,
    banners: doc.banners ?? [],
    allowCustomerCancelOrder: doc.allowCustomerCancelOrder ?? true,
    deliveryFeeMode: doc.deliveryFeeMode ?? 'fixed',
    deliveryFeeZones: doc.deliveryFeeZones ?? [],
    deliveryFeeOtherNeighborhoodsCents: doc.deliveryFeeOtherNeighborhoodsCents ?? undefined,
    servedCities: doc.servedCities ?? [],
    billing: doc.billing ?? undefined,
    manualBlock: doc.manualBlock ?? null,
    instagramUrl: doc.instagramUrl,
    deliveryTimeMinMinutes: doc.deliveryTimeMinMinutes ?? 40,
    deliveryTimeMaxMinutes: doc.deliveryTimeMaxMinutes ?? 60,
    pickupTimeMinMinutes: doc.pickupTimeMinMinutes ?? 20,
    pickupTimeMaxMinutes: doc.pickupTimeMaxMinutes ?? 40,
    rating: doc.rating ?? 0,
    ratingCount: doc.ratingCount ?? 0,
    showHighlightsInMultipleRows: doc.showHighlightsInMultipleRows ?? false,
    showBestSellersInMultipleRows: doc.showBestSellersInMultipleRows ?? false,
    showCartSuggestions: doc.showCartSuggestions ?? false,
    category: doc.category,
    businessHoursReviewedAt: doc.businessHoursReviewedAt,
    onboardingVisitedItems: doc.onboardingVisitedItems ?? [],
    openingConfirmation: doc.openingConfirmation
      ? {
        addressConfirmedAt: doc.openingConfirmation.addressConfirmedAt ?? null,
        businessHoursConfirmedAt: doc.openingConfirmation.businessHoursConfirmedAt ?? null,
      }
      : undefined,
    acceptedPaymentMethods: doc.acceptedPaymentMethods ?? ALL_PAYMENT_METHODS,
    autoConfirmPaymentMethods: doc.autoConfirmPaymentMethods ?? [],
    orderTypes: doc.orderTypes?.length ? doc.orderTypes : ['delivery', 'pickup'],
    // specs/0360 REQ-1 — ausente continua ausente (= desligado); presente ganha os padrões dos campos novos.
    scheduledOrders: doc.scheduledOrders ? normalizeScheduledOrders(doc.scheduledOrders) : undefined,
    notifyRestaurantOnNewOrder: doc.notifyRestaurantOnNewOrder ?? true,
    newOrderRestaurantWhatsAppTemplate: doc.newOrderRestaurantWhatsAppTemplate,
    notifyCustomerOnOrderConfirmed: doc.notifyCustomerOnOrderConfirmed ?? true,
    orderConfirmedWhatsAppTemplate: doc.orderConfirmedWhatsAppTemplate,
    notifyCustomerOnPixConfirmed: doc.notifyCustomerOnPixConfirmed ?? true,
    pixConfirmedWhatsAppTemplate: doc.pixConfirmedWhatsAppTemplate,
    notifyCustomerOnPixProofRequest: doc.notifyCustomerOnPixProofRequest ?? true,
    pixProofRequestWhatsAppTemplate: doc.pixProofRequestWhatsAppTemplate,
    notifyCustomerOnOrderCreated: doc.notifyCustomerOnOrderCreated ?? true,
    orderReceiptWhatsAppTemplate: doc.orderReceiptWhatsAppTemplate,
    notifyCustomerOnOrderOutForDelivery: doc.notifyCustomerOnOrderOutForDelivery ?? true,
    notifyCustomerOnOrderReadyForPickup: doc.notifyCustomerOnOrderReadyForPickup ?? true,
    orderOutForDeliveryWhatsAppTemplate: doc.orderOutForDeliveryWhatsAppTemplate,
    orderReadyForPickupWhatsAppTemplate: doc.orderReadyForPickupWhatsAppTemplate,
    notifyCustomerOnOrderPreparing: doc.notifyCustomerOnOrderPreparing ?? true,
    orderPreparingWhatsAppTemplate: doc.orderPreparingWhatsAppTemplate,
    notifyCustomerOnOrderCancelled: doc.notifyCustomerOnOrderCancelled ?? true,
    orderCancelledWhatsAppTemplate: doc.orderCancelledWhatsAppTemplate,
    notifyCustomerOnOrderDelivered: doc.notifyCustomerOnOrderDelivered ?? true,
    orderDeliveredWhatsAppTemplate: doc.orderDeliveredWhatsAppTemplate,
    facebookUrl: doc.facebookUrl,
    cashRegisterMode: doc.cashRegisterMode ?? 'manual',
    cashRegisterAutoCloseMode: doc.cashRegisterAutoCloseMode ?? 'manual',
    cashRegisterAutoCloseTime: doc.cashRegisterAutoCloseTime ?? '04:00',
    cashRegisterDefaultOpeningBalance: doc.cashRegisterDefaultOpeningBalance ?? 0,
    cashRegisterBlockOpenTables: doc.cashRegisterBlockOpenTables ?? true,
    customerBlockingEnabled: doc.customerBlockingEnabled ?? false,
    driveThruEnabled: doc.driveThruEnabled ?? false,
    kanbanShowClosedColumns: doc.kanbanShowClosedColumns ?? false,
    // specs/0373 REQ-23 — padrão ligado: loja já cadastrada (sem o campo) também tem a coluna automática.
    kanbanAutoCollapseAwaiting: doc.kanbanAutoCollapseAwaiting ?? false,
    // specs/0379 — restaurante antigo sem os campos lê os padrões (paga no caixa, balança no computador).
    selfServicePaymentFlow: doc.selfServicePaymentFlow ?? 'counter',
    // specs/0385 REQ-2 — padrão "Só comandas".
    selfServiceTableMode: doc.selfServiceTableMode ?? 'comandas-only',
    // specs/0392 REQ-12 — loja sem o campo: painel à direita (como sempre foi).
    tableServicePanelSide: doc.tableServicePanelSide ?? 'right',
    scaleType: doc.scaleType ?? 'connected',
    scaleLabelContent: doc.scaleLabelContent ?? 'weight',
    scaleLabelProductCodeDigits: doc.scaleLabelProductCodeDigits === 5 ? 5 : 4,
    selfServiceComandaMin: doc.selfServiceComandaMin ?? 1,
    selfServiceComandaMax: doc.selfServiceComandaMax ?? 999,
    selfServiceComandaSpendingLimit: doc.selfServiceComandaSpendingLimit ?? undefined,
    autoPrintEnabled: doc.autoPrintEnabled ?? false,
    autoPrintIntervalSeconds: doc.autoPrintIntervalSeconds ?? 10,
    autoPrintMaxAgeMinutes: doc.autoPrintMaxAgeMinutes ?? 5,
    autoPrintApiKey: doc.autoPrintApiKey,
    autoPrintLastPolledAt: doc.autoPrintLastPolledAt,
    totemEnabled: doc.totemEnabled ?? false,
    totemPaymentMethods: doc.totemPaymentMethods ?? [],
    totemApiKey: doc.totemApiKey,
    paymentWebhookApiKey: doc.paymentWebhookApiKey,
    onlinePaymentsEnabled: doc.onlinePaymentsEnabled ?? false,
    asaasAccountId: doc.asaasAccountId,
    asaasWalletId: doc.asaasWalletId,
    asaasApiKey: doc.asaasApiKey,
    asaasWebhookToken: doc.asaasWebhookToken,
    asaasSubaccountData: doc.asaasSubaccountData,
    previousAsaasSubaccounts: doc.previousAsaasSubaccounts ?? [],
    asaasCheckoutWebhookRegistered: doc.asaasCheckoutWebhookRegistered,
    mercadoPagoAccessToken: doc.mercadoPagoAccessToken,
    mercadoPagoRefreshToken: doc.mercadoPagoRefreshToken,
    mercadoPagoUserId: doc.mercadoPagoUserId,
    mercadoPagoTokenExpiresAt: doc.mercadoPagoTokenExpiresAt,
    instagramAccessToken: doc.instagramAccessToken,
    instagramAccountId: doc.instagramAccountId,
    instagramPageId: doc.instagramPageId,
    instagramUsername: doc.instagramUsername,
    ifoodMerchantId: doc.ifoodMerchantId,
    ifoodClientId: doc.ifoodClientId,
    ifoodClientSecret: doc.ifoodClientSecret,
    ifoodConnectedAt: doc.ifoodConnectedAt,
    ifoodSyncStatus: doc.ifoodSyncStatus,
    ifoodSyncStatusAt: doc.ifoodSyncStatusAt,
    ifoodSyncError: doc.ifoodSyncError,
    integrationHealth: doc.integrationHealth,
    ninetyNineFoodAppShopId: doc.ninetyNineFoodAppShopId,
    ninetyNineFoodAuthToken: doc.ninetyNineFoodAuthToken,
    ninetyNineFoodTokenExpiresAt: doc.ninetyNineFoodTokenExpiresAt,
    ninetyNineFoodConnectedAt: doc.ninetyNineFoodConnectedAt,
    ninetyNineFoodAuthorizationPendingAt: doc.ninetyNineFoodAuthorizationPendingAt,
    ninetyNineFoodEntregaActivatedAt: doc.ninetyNineFoodEntregaActivatedAt,
    keetaShopId: doc.keetaShopId,
    keetaBrandId: doc.keetaBrandId,
    keetaAccessToken: doc.keetaAccessToken,
    keetaRefreshToken: doc.keetaRefreshToken,
    keetaTokenExpiresAt: doc.keetaTokenExpiresAt,
    keetaConnectedAt: doc.keetaConnectedAt,
    keetaAuthorizationState: doc.keetaAuthorizationState,
    rappiStoreId: doc.rappiStoreId,
    rappiStoreName: doc.rappiStoreName,
    rappiConnectedAt: doc.rappiConnectedAt,
  };
}

export class RestaurantMongooseRepository implements IRestaurantRepository {
  async create(input: {
    name: string;
    slug: string;
    phone?: string;
    businessHours?: IBusinessHours[];
    showHighlights?: boolean;
    showBanners?: boolean;
    allowCustomerCancelOrder?: boolean;
    productImageOnRight?: boolean;
    category?: string;
    newOrderRestaurantWhatsAppTemplate?: string;
    deliveryFeeMode?: DeliveryFeeMode;
    deliveryFeeCents?: number;
    welcomeMessage?: string;
    referralCode?: string;
    primaryColor?: string;
    onPrimaryColor?: string;
    useWhiteBackground?: boolean;
    isActive?: boolean;
    openingConfirmation?: IRestaurantOpeningConfirmation;
    signupIp?: string;
    signupUserAgent?: string;
    signupViaReseller?: boolean;
  }): Promise<IRestaurant> {
    const doc = await RestaurantModel.create(input);
    return toEntity(doc.toObject());
  }

  async countSignupsByIpSince(ip: string, since: Date): Promise<number> {
    return RestaurantModel.countDocuments({ signupIp: ip, createdAt: { $gte: since }, signupViaReseller: { $ne: true } });
  }

  async findByPhones(phones: string[]): Promise<IRestaurant[]> {
    if (phones.length === 0) return [];
    const docs = await RestaurantModel.find({ phone: { $in: phones } }).lean<RestaurantLeanDocument[]>();
    return docs.map(toEntity);
  }

  async listSignupsSince(since: Date): Promise<IRestaurantSignupInfo[]> {
    const docs = await RestaurantModel.find({ createdAt: { $gte: since } })
      .select({ name: 1, slug: 1, phone: 1, signupIp: 1, signupUserAgent: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .lean<Array<{ _id: unknown; name: string; slug: string; phone?: string; signupIp?: string; signupUserAgent?: string; createdAt: Date }>>();
    return docs.map((doc) => ({
      id: String(doc._id),
      name: doc.name,
      slug: doc.slug,
      ...(doc.phone ? { phone: doc.phone } : {}),
      ...(doc.signupIp ? { signupIp: doc.signupIp } : {}),
      ...(doc.signupUserAgent ? { signupUserAgent: doc.signupUserAgent } : {}),
      createdAt: doc.createdAt,
    }));
  }

  async listAll(): Promise<IRestaurant[]> {
    const docs = await RestaurantModel.find({}).sort({ name: 1 }).lean<RestaurantLeanDocument[]>();
    return docs.map(toEntity);
  }

  // Achado de auditoria pré-produção (31/10/2026) — "'Restaurantes da plataforma' não pagina
  // nem filtra": método NOVO, separado de `listAll` acima de propósito (que continua intacto).
  async listAllPage(
    pagination: { skip: number; limit: number },
    search?: string,
    location?: IRestaurantLocationFilter,
  ): Promise<{ items: IRestaurant[]; total: number }> {
    const conditions: Record<string, unknown>[] = [];
    if (search) {
      conditions.push({ $or: [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { slug: { $regex: escapeRegex(search), $options: 'i' } }] });
    }
    // specs/0301 REQ-2 — região/estado/cidade, já traduzidos pela retaguarda nas grafias gravadas.
    if (location?.states?.length) conditions.push({ 'address.state': { $in: location.states } });
    if (location?.cities?.length) conditions.push({ 'address.city': { $in: location.cities } });
    const query: Record<string, unknown> = conditions.length === 0 ? {} : conditions.length === 1 ? conditions[0] : { $and: conditions };
    const [docs, total] = await Promise.all([
      RestaurantModel.find(query).sort({ name: 1 }).skip(pagination.skip).limit(pagination.limit).lean<RestaurantLeanDocument[]>(),
      RestaurantModel.countDocuments(query),
    ]);
    return { items: docs.map(toEntity), total };
  }

  async listAddressLocations(): Promise<IRestaurantLocation[]> {
    const groups = await RestaurantModel.aggregate<{ _id: { state?: string; city?: string } }>([
      { $match: { 'address.state': { $nin: [null, ''] } } },
      { $group: { _id: { state: '$address.state', city: '$address.city' } } },
    ]);
    return groups
      .filter((group) => typeof group._id.state === 'string' && group._id.state.trim() !== '')
      .map((group) => ({ state: group._id.state as string, city: typeof group._id.city === 'string' ? group._id.city : '' }));
  }

  async findBySlug(slug: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ slug }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findAllByMercadoPagoUserId(mercadoPagoUserId: string): Promise<IRestaurant[]> {
    const docs = await RestaurantModel.find({ mercadoPagoUserId }).lean<RestaurantLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findByReferralCode(code: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ referralCode: code }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findById(id: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findById(id).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async updateProfile(id: string, patch: RestaurantProfileUpdate): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: patch }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async updateBusinessHours(id: string, businessHours: IBusinessHours[]): Promise<IRestaurant> {
    // specs/0039-onboarding-primeiro-acesso REQ-4 — qualquer save de verdade nesta tela marca o
    // horário como revisado (diferencia de nunca ter revisado desde o default automático do
    // autocadastro, REQ-1), independente de mudar algum valor ou só confirmar o que já estava.
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { businessHours, businessHoursReviewedAt: new Date() } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async updateBilling(id: string, billing: IRestaurantBilling): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { billing } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0362 REQ-3 — grava ou apaga só o bloqueio manual (nunca mexe em `billing`).
  async setManualBlock(id: string, manualBlock: IRestaurantManualBlock | null): Promise<IRestaurant | null> {
    const update = manualBlock ? { $set: { manualBlock } } : { $unset: { manualBlock: '' } };
    const doc = await RestaurantModel.findByIdAndUpdate(id, update, { new: true }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc as RestaurantLeanDocument) : null;
  }

  async markOnboardingItemVisited(id: string, key: string): Promise<void> {
    await RestaurantModel.updateOne({ _id: id }, { $addToSet: { onboardingVisitedItems: key } });
  }

  async confirmOpeningStep(id: string, step: OpeningConfirmationStep): Promise<void> {
    const field = step === 'address' ? 'openingConfirmation.addressConfirmedAt' : 'openingConfirmation.businessHoursConfirmedAt';
    // specs/0249 S12 — filtro `openingConfirmation` objeto: lojas sem o campo (anteriores ao
    // autocadastro fechado) não ganham nada; `field: null` grava só a primeira confirmação.
    await RestaurantModel.updateOne(
      { _id: id, openingConfirmation: { $type: 'object' }, [field]: null },
      { $set: { [field]: new Date() } },
    );
  }

  async setActive(id: string, isActive: boolean): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { isActive } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async updateSlug(id: string, slug: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { slug } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findWhatsappConnectedIds(): Promise<string[]> {
    const docs = await RestaurantModel.find({ whatsappConnected: true }, { _id: 1 }).lean<{ _id: string }[]>();
    return docs.map((doc) => String(doc._id));
  }

  async setWhatsappConnected(id: string, connected: boolean): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { whatsappConnected: connected } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async updateRatingStats(id: string, rating: number, ratingCount: number): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { rating, ratingCount } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0139-impressao-automatica-bridge REQ-6/REQ-7.
  async regenerateAutoPrintApiKey(id: string): Promise<IRestaurant> {
    const apiKey = randomBytes(24).toString('hex');
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { autoPrintApiKey: apiKey } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0239 REQ-1 — só a hora; sem devolver o documento (chamado pela fila do bridge).
  async touchAutoPrintPoll(id: string, polledAt: string): Promise<void> {
    await RestaurantModel.updateOne({ _id: id }, { $set: { autoPrintLastPolledAt: polledAt } });
  }

  async findByAutoPrintApiKey(apiKey: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ autoPrintApiKey: apiKey }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0155-app-totem-autoatendimento REQ-1/REQ-22.
  async regenerateTotemApiKey(id: string): Promise<IRestaurant> {
    const apiKey = randomBytes(24).toString('hex');
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { totemApiKey: apiKey } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findByTotemApiKey(apiKey: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ totemApiKey: apiKey }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0140-confirmacao-automatica-pix REQ-1b.
  async regeneratePaymentWebhookApiKey(id: string): Promise<IRestaurant> {
    const apiKey = randomBytes(24).toString('hex');
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { paymentWebhookApiKey: apiKey } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findByPaymentWebhookApiKey(apiKey: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ paymentWebhookApiKey: apiKey }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0101-integracao-asaas (fase 1). `subaccountData` adicionado num follow-up — dados
  // comerciais submetidos, sem segredo nenhum, pra retaguarda reexibir o formulário preenchido.
  async saveAsaasSubaccount(
    id: string,
    data: {
      asaasAccountId: string;
      asaasWalletId: string;
      asaasApiKey: string;
      asaasWebhookToken: string;
      subaccountData: RestaurantLeanDocument['asaasSubaccountData'];
    },
  ): Promise<IRestaurant> {
    const { subaccountData, ...rest } = data;
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { ...rest, asaasSubaccountData: subaccountData, onlinePaymentsEnabled: true } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Achado real (pedido explícito do usuário) — "desvincular" NÃO apaga as credenciais
  // (`asaasAccountId`/`asaasWalletId`/`asaasApiKey`/`asaasWebhookToken`): a subconta continua
  // existindo no Asaas (não chamamos nada lá pra apagar), e o CPF/e-mail dela já está "em uso"
  // por ela mesma — se limpássemos as credenciais aqui, reativar com os mesmos dados tentaria
  // CRIAR uma subconta nova e bateria de novo no erro "CPF/e-mail já está em uso". Só pausa
  // (`onlinePaymentsEnabled: false`); `reactivateAsaasSubaccount` reconecta sem recriar nada.
  async disconnectAsaasSubaccount(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { onlinePaymentsEnabled: false } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Pedido explícito do usuário (18/11/2026) — override de suporte (plataforma), só os campos
  // técnicos, sem mexer em `asaasSubaccountData` (ver interface).
  async adminOverrideAsaasCredentials(
    id: string,
    data: { asaasAccountId: string; asaasWalletId: string; asaasApiKey: string; asaasWebhookToken: string },
  ): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { ...data, onlinePaymentsEnabled: true } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Achado real (pedido explícito do usuário) — reconecta uma subconta que já existe (tem
  // `asaasAccountId` salvo) sem chamar o Asaas de novo — usado quando o operador "ativa" de novo
  // depois de ter "desvinculado" antes, mesmo CPF/e-mail de sempre. Salva `subaccountData`
  // também aqui — necessário pra restaurantes vinculados antes desse campo existir (nunca
  // tiveram `asaasSubaccountData` salvo, formulário aparecia vazio mesmo já vinculados).
  async reactivateAsaasSubaccount(id: string, subaccountData: RestaurantLeanDocument['asaasSubaccountData']): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { onlinePaymentsEnabled: true, asaasSubaccountData: subaccountData } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Pedido explícito do usuário (follow-up) — "esquecer" a subconta ATIVA, pra vincular uma
  // conta Asaas diferente (ver interface). Nunca chama o Asaas — a subconta antiga continua
  // existindo lá, intocada. Diferente da versão original (que fazia só `$unset`): arquiva os
  // campos ativos em `previousAsaasSubaccounts` antes de limpá-los — a chave de API só vem uma
  // vez na criação do Asaas, perdê-la de vez tornava essa subconta irrecuperável pela nossa UI.
  async forgetAsaasSubaccount(id: string): Promise<IRestaurant> {
    const current = await RestaurantModel.findById(id).lean<RestaurantLeanDocument>();
    if (!current?.asaasAccountId || !current.asaasWalletId || !current.asaasApiKey || !current.asaasWebhookToken || !current.asaasSubaccountData) {
      // Nada pra arquivar (restaurante nunca teve subconta vinculada) — só garante o estado limpo.
      const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: { onlinePaymentsEnabled: false } }, { new: true }).lean<RestaurantLeanDocument>();
      return toEntity(doc as RestaurantLeanDocument);
    }

    const archived: IPreviousAsaasSubaccount = {
      asaasAccountId: current.asaasAccountId,
      asaasWalletId: current.asaasWalletId,
      asaasApiKey: current.asaasApiKey,
      asaasWebhookToken: current.asaasWebhookToken,
      subaccountData: current.asaasSubaccountData,
      archivedAt: new Date().toISOString(),
    };
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $set: { onlinePaymentsEnabled: false },
        $unset: { asaasAccountId: 1, asaasWalletId: 1, asaasApiKey: 1, asaasWebhookToken: 1, asaasSubaccountData: 1, asaasCheckoutWebhookRegistered: 1 },
        $push: { previousAsaasSubaccounts: archived },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Pedido explícito do usuário (follow-up) — restaura uma entrada de `previousAsaasSubaccounts`
  // de volta aos campos ativos, sem chamar o Asaas de novo (mesmo espírito de
  // `reactivateAsaasSubaccount`).
  //
  // Achado real — se já existisse uma subconta ATIVA (`asaasAccountId` setado) diferente da que
  // está sendo reconectada, sobrescrever direto com `$set` apagaria as credenciais dela sem
  // arquivar (perda de verdade, diferente de `forgetAsaasSubaccount`, que sempre arquiva antes
  // de limpar). Em vez de arquivar as duas coisas na mesma escrita (MongoDB rejeita `$push` e
  // `$pull` no mesmo caminho `previousAsaasSubaccounts` numa única `update`), a regra é mais
  // simples e segura: só reconecta quando não há nenhuma subconta ativa agora (o operador
  // precisa "Desvincular"/"Vincular outra conta" primeiro) — nunca troca uma ativa por outra
  // silenciosamente.
  async reconnectPreviousAsaasSubaccount(id: string, asaasAccountId: string): Promise<IRestaurant> {
    const current = await RestaurantModel.findOne({ _id: id, 'previousAsaasSubaccounts.asaasAccountId': asaasAccountId }).lean<RestaurantLeanDocument>();
    const entry = current?.previousAsaasSubaccounts?.find((item) => item.asaasAccountId === asaasAccountId);
    if (!entry) {
      throw new Error(`Subconta Asaas arquivada não encontrada (asaasAccountId: ${asaasAccountId})`);
    }
    if (current?.asaasAccountId) {
      throw new Error('Já existe uma subconta Asaas ativa — desvincule ou limpe os dados dela antes de reconectar outra.');
    }

    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $set: {
          onlinePaymentsEnabled: true,
          asaasAccountId: entry.asaasAccountId,
          asaasWalletId: entry.asaasWalletId,
          asaasApiKey: entry.asaasApiKey,
          asaasWebhookToken: entry.asaasWebhookToken,
          asaasSubaccountData: entry.subaccountData,
        },
        $pull: { previousAsaasSubaccounts: { asaasAccountId } },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0170-integracao-mercado-pago.
  async saveMercadoPagoTokens(
    id: string,
    data: { mercadoPagoAccessToken: string; mercadoPagoRefreshToken: string; mercadoPagoUserId: string; mercadoPagoTokenExpiresAt: string },
  ): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: data, $unset: { 'integrationHealth.mercadoPago': 1 } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0226 REQ-A15.
  async disconnectMercadoPago(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $unset: { 'integrationHealth.mercadoPago': 1, mercadoPagoAccessToken: 1, mercadoPagoRefreshToken: 1, mercadoPagoUserId: 1, mercadoPagoTokenExpiresAt: 1 } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // Pedido explícito do usuário (follow-up) — automação de postagens no Instagram.
  async saveInstagramTokens(
    id: string,
    data: { instagramAccessToken: string; instagramAccountId: string; instagramPageId: string; instagramUsername?: string },
  ): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $set: data }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async clearInstagramConnection(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $unset: { instagramAccessToken: 1, instagramAccountId: 1, instagramPageId: 1, instagramUsername: 1 } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0090-integracao-ifood — mesmo molde de `saveMercadoPagoTokens` (credenciais digitadas
  // pelo operador, não OAuth).
  async saveIFoodCredentials(
    id: string,
    data: { ifoodMerchantId: string; ifoodClientId?: string; ifoodClientSecret?: string },
  ): Promise<IRestaurant> {
    // specs/0236 REQ-2 — sem credenciais próprias, apaga as antigas (passa a usar o app da plataforma).
    const ownCredentials = data.ifoodClientId && data.ifoodClientSecret;
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      ownCredentials
        // specs/0349 REQ-2 — vínculo novo volta a "verificando" (apaga a situação anterior).
        ? { $set: { ...data, ifoodConnectedAt: new Date().toISOString() }, $unset: { ifoodSyncStatus: 1, ifoodSyncStatusAt: 1, ifoodSyncError: 1 } }
        : {
            $set: { ifoodMerchantId: data.ifoodMerchantId, ifoodConnectedAt: new Date().toISOString() },
            $unset: { ifoodClientId: 1, ifoodClientSecret: 1, ifoodSyncStatus: 1, ifoodSyncStatusAt: 1, ifoodSyncError: 1 },
          },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0349 REQ-1 — só a situação; não devolve o restaurante (chamado pelo polling).
  async updateIFoodSyncStatus(id: string, status: IFoodSyncStatus, error?: string): Promise<void> {
    await RestaurantModel.updateOne(
      { _id: id },
      error
        ? { $set: { ifoodSyncStatus: status, ifoodSyncStatusAt: new Date().toISOString(), ifoodSyncError: error } }
        : { $set: { ifoodSyncStatus: status, ifoodSyncStatusAt: new Date().toISOString() }, $unset: { ifoodSyncError: 1 } },
    );
  }

  // specs/0350 REQ-2 — situação da autorização de uma integração (verificador periódico).
  async updateIntegrationHealth(id: string, key: IntegrationHealthKey, health: IIntegrationHealth): Promise<void> {
    await RestaurantModel.updateOne({ _id: id }, { $set: { [`integrationHealth.${key}`]: health } });
  }

  async disconnectIFood(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $unset: { ifoodMerchantId: 1, ifoodClientId: 1, ifoodClientSecret: 1, ifoodConnectedAt: 1, ifoodSyncStatus: 1, ifoodSyncStatusAt: 1, ifoodSyncError: 1 } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0122-integracao-99food — mesmo molde de `disconnectIFood`/`saveIFoodCredentials`
  // acima, ver docstrings na interface.
  async markNinetyNineFoodAuthorizationPending(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { ninetyNineFoodAuthorizationPendingAt: new Date().toISOString() } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async saveNinetyNineFoodBinding(
    id: string,
    data: { appShopId: string; authToken: string; tokenExpiresAt: string },
  ): Promise<IRestaurant> {
    const existing = await RestaurantModel.findById(id).lean<RestaurantLeanDocument>();
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $set: {
          ninetyNineFoodAppShopId: data.appShopId,
          ninetyNineFoodAuthToken: data.authToken,
          ninetyNineFoodTokenExpiresAt: data.tokenExpiresAt,
          ninetyNineFoodConnectedAt: existing?.ninetyNineFoodConnectedAt ?? new Date().toISOString(),
        },
        $unset: { 'integrationHealth.ninetyNineFood': 1, ninetyNineFoodAuthorizationPendingAt: 1 },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async disconnectNinetyNineFood(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $unset: {
          'integrationHealth.ninetyNineFood': 1,
          ninetyNineFoodAppShopId: 1,
          ninetyNineFoodAuthToken: 1,
          ninetyNineFoodTokenExpiresAt: 1,
          ninetyNineFoodConnectedAt: 1,
          ninetyNineFoodAuthorizationPendingAt: 1,
          // specs/0130 T016 — sem a loja vinculada o 99 Entrega não funciona; ao revincular, ativa de novo.
          ninetyNineFoodEntregaActivatedAt: 1,
        },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findOldestPendingNinetyNineFoodAuthorization(): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ ninetyNineFoodAuthorizationPendingAt: { $exists: true } })
      .sort({ ninetyNineFoodAuthorizationPendingAt: 1 })
      .lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findByNinetyNineFoodAppShopId(appShopId: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ ninetyNineFoodAppShopId: appShopId }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0130-integracao-99-entrega.
  async deactivateNinetyNineFoodEntrega(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(id, { $unset: { ninetyNineFoodEntregaActivatedAt: 1 } }, { new: true }).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async activateNinetyNineFoodEntrega(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { ninetyNineFoodEntregaActivatedAt: new Date().toISOString() } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  // specs/0212-integracao-keeta — mesmo molde de `markNinetyNineFoodAuthorizationPending`/
  // `saveNinetyNineFoodBinding`/`disconnectNinetyNineFood` acima, ver docstrings na interface.
  async markKeetaAuthorizationPending(id: string, state: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { keetaAuthorizationState: state } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async saveKeetaBinding(
    id: string,
    data: { shopId: string; brandId?: string; accessToken: string; refreshToken: string; tokenExpiresAt: string },
  ): Promise<IRestaurant> {
    const existing = await RestaurantModel.findById(id).lean<RestaurantLeanDocument>();
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $set: {
          keetaShopId: data.shopId,
          ...(data.brandId ? { keetaBrandId: data.brandId } : {}),
          keetaAccessToken: data.accessToken,
          keetaRefreshToken: data.refreshToken,
          keetaTokenExpiresAt: data.tokenExpiresAt,
          keetaConnectedAt: existing?.keetaConnectedAt ?? new Date().toISOString(),
        },
        $unset: { 'integrationHealth.keeta': 1, keetaAuthorizationState: 1 },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async disconnectKeeta(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $unset: {
          'integrationHealth.keeta': 1,
          keetaShopId: 1,
          keetaBrandId: 1,
          keetaAccessToken: 1,
          keetaRefreshToken: 1,
          keetaTokenExpiresAt: 1,
          keetaConnectedAt: 1,
          keetaAuthorizationState: 1,
        },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findByKeetaAuthorizationState(state: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ keetaAuthorizationState: state }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findByKeetaShopId(shopId: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ keetaShopId: shopId }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async disconnectAllByKeetaBrandId(brandId: string): Promise<void> {
    await RestaurantModel.updateMany(
      { keetaBrandId: brandId },
      {
        $unset: {
          'integrationHealth.keeta': 1,
          keetaShopId: 1,
          keetaBrandId: 1,
          keetaAccessToken: 1,
          keetaRefreshToken: 1,
          keetaTokenExpiresAt: 1,
          keetaConnectedAt: 1,
          keetaAuthorizationState: 1,
        },
      },
    );
  }

  // specs/0308-integracao-rappi REQ-2 — vínculo por Store ID, ver docstrings na interface.
  async saveRappiBinding(id: string, data: { storeId: string; storeName?: string }): Promise<IRestaurant> {
    const existing = await RestaurantModel.findById(id).lean<RestaurantLeanDocument>();
    const sameStore = existing?.rappiStoreId === data.storeId;
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      {
        $set: {
          rappiStoreId: data.storeId,
          rappiConnectedAt: sameStore && existing?.rappiConnectedAt ? existing.rappiConnectedAt : new Date().toISOString(),
          ...(data.storeName ? { rappiStoreName: data.storeName } : {}),
        },
        // specs/0350 REQ-3 — vínculo novo volta a "verificando".
        $unset: { 'integrationHealth.rappi': 1, ...(data.storeName ? {} : { rappiStoreName: 1 }) },
      },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async disconnectRappi(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $unset: { 'integrationHealth.rappi': 1, rappiStoreId: 1, rappiStoreName: 1, rappiConnectedAt: 1 } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }

  async findByRappiStoreId(storeId: string): Promise<IRestaurant | null> {
    const doc = await RestaurantModel.findOne({ rappiStoreId: storeId }).lean<RestaurantLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async listRappiConnected(): Promise<IRestaurant[]> {
    const docs = await RestaurantModel.find({ rappiStoreId: { $exists: true, $ne: null } }).lean<RestaurantLeanDocument[]>();
    return docs.map(toEntity);
  }

  async markAsaasCheckoutWebhookRegistered(id: string): Promise<IRestaurant> {
    const doc = await RestaurantModel.findByIdAndUpdate(
      id,
      { $set: { asaasCheckoutWebhookRegistered: true } },
      { new: true },
    ).lean<RestaurantLeanDocument>();
    return toEntity(doc as RestaurantLeanDocument);
  }
}
