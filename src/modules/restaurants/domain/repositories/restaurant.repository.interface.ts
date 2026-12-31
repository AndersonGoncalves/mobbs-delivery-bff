import { DeliveryFeeMode, IBusinessHours, IFoodSyncStatus, IIntegrationHealth, IntegrationHealthKey, IRestaurant, IRestaurantBilling, IRestaurantManualBlock, IRestaurantOpeningConfirmation, IRestaurantSignupInfo } from '../entities/restaurant.entity';

/** specs/0249 S12 — passos de abertura de uma loja do autocadastro. */
export type OpeningConfirmationStep = 'address' | 'businessHours';

export type RestaurantProfileUpdate = Partial<
  Pick<
    IRestaurant,
    | 'name'
    | 'logoUrl'
    | 'primaryColor'
    | 'onPrimaryColor'
    | 'defaultProductImageUrl'
    | 'deliveryFeeCents'
    | 'address'
    | 'phone'
    | 'document'
    | 'minimumOrderValue'
    | 'stockControlEnabled'
    | 'shareMessage'
    | 'pixKey'
    | 'pixKeyType'
    | 'pixBeneficiaryName'
    | 'productImageOnRight'
    | 'useWhiteBackground'
    | 'showBestSellers'
    | 'showHighlights'
    | 'showBanners'
    | 'showReorderTag'
    | 'showMostPurchasedTag'
    | 'banners'
    | 'allowCustomerCancelOrder'
    | 'deliveryFeeMode'
    | 'deliveryFeeZones'
    | 'deliveryFeeOtherNeighborhoodsCents'
    | 'servedCities'
    | 'instagramUrl'
    | 'deliveryTimeMinMinutes'
    | 'deliveryTimeMaxMinutes'
    | 'pickupTimeMinMinutes'
    | 'pickupTimeMaxMinutes'
    | 'showHighlightsInMultipleRows'
    | 'showBestSellersInMultipleRows'
    | 'showCartSuggestions'
    | 'acceptedPaymentMethods'
    | 'autoConfirmPaymentMethods'
    | 'orderTypes'
    | 'scheduledOrders'
    | 'welcomeMessage'
    | 'welcomeCardColor'
    | 'notifyRestaurantOnNewOrder'
    | 'newOrderRestaurantWhatsAppTemplate'
    | 'notifyCustomerOnOrderConfirmed'
    | 'orderConfirmedWhatsAppTemplate'
    | 'notifyCustomerOnPixConfirmed'
    | 'pixConfirmedWhatsAppTemplate'
    | 'notifyCustomerOnPixProofRequest'
    | 'pixProofRequestWhatsAppTemplate'
    | 'notifyCustomerOnOrderCreated'
    | 'orderReceiptWhatsAppTemplate'
    | 'notifyCustomerOnOrderOutForDelivery'
    | 'notifyCustomerOnOrderReadyForPickup'
    | 'orderOutForDeliveryWhatsAppTemplate'
    | 'orderReadyForPickupWhatsAppTemplate'
    | 'notifyCustomerOnOrderPreparing'
    | 'orderPreparingWhatsAppTemplate'
    | 'notifyCustomerOnOrderCancelled'
    | 'orderCancelledWhatsAppTemplate'
    | 'facebookUrl'
    | 'cashRegisterMode'
    | 'cashRegisterDefaultOpeningBalance'
    | 'cashRegisterBlockOpenTables'
    | 'customerBlockingEnabled'
    | 'driveThruEnabled'
    | 'kanbanShowClosedColumns'
    | 'kanbanAutoCollapseAwaiting'
    | 'selfServicePaymentFlow'
    | 'selfServiceTableMode'
    | 'tableServicePanelSide'
    | 'scaleType'
    | 'scaleLabelContent'
    | 'scaleLabelProductCodeDigits'
    | 'selfServiceComandaMin'
    | 'selfServiceComandaMax'
    | 'selfServiceComandaSpendingLimit'
    | 'autoPrintEnabled'
    | 'autoPrintIntervalSeconds'
    | 'autoPrintMaxAgeMinutes'
    | 'totemEnabled'
    | 'totemPaymentMethods'
    | 'asaasTransferPixKey'
    | 'asaasTransferPixKeyType'
  >
> & {
  // specs/0031-imagem-padrao-disponibilidade-checkout-ajustes — `null` explícito (distinto de
  // campo omitido) é o único jeito de o form "remover a imagem padrão" sem mandar o perfil
  // inteiro de novo: `undefined` é descartado pelo JSON.stringify antes de chegar aqui.
  defaultProductImageUrl?: string | null;
  // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-17 — mesmo raciocínio acima,
  // aplicado a `logoUrl` (bug real 11/11/2026: "remover logo" nunca persistia).
  logoUrl?: string | null;
};

export interface IRestaurantRepository {
  /** specs/0038-autocadastro-restaurante REQ-2 — os demais campos nascem com o default já
   * declarado no schema do Mongoose (mesmo raciocínio de todo `Restaurant` hoje), exceto os
   * opcionais abaixo (specs/0039-onboarding-primeiro-acesso REQ-1/REQ-2/REQ-8) — usados só pelo
   * autocadastro, pra não mudar o default do schema em si (outros caminhos de criação, como os
   * scripts de seed, continuam pegando o default antigo se não passarem esses campos). */
  create(input: {
    name: string;
    slug: string;
    phone?: string;
    businessHours?: IBusinessHours[];
    showHighlights?: boolean;
    showBanners?: boolean;
    showReorderTag?: boolean;
    showMostPurchasedTag?: boolean;
    allowCustomerCancelOrder?: boolean;
    productImageOnRight?: boolean;
    category?: string;
    /** Pedido explícito do usuário (11/11/2026) — autocadastro nasce com a identidade visual
     * padrão da plataforma (cor da marca), em vez de `primaryColor`/`onPrimaryColor` ausentes
     * (sem default no schema) até o dono configurar de verdade na retaguarda. */
    primaryColor?: string;
    onPrimaryColor?: string;
    /** Pedido explícito do usuário (11/11/2026) — mesmo racional de `primaryColor` acima: nasce
     * com "Fundo branco", em vez do default `false`/"Fundo colorido" do schema (mantido pros
     * demais caminhos de criação). */
    useWhiteBackground?: boolean;
    /** specs/0062-confirmar-pedido-whatsapp-restaurante REQ-3 — grava de verdade no autocadastro
     * (não só serve como fallback em memória no builder). */
    newOrderRestaurantWhatsAppTemplate?: string;
    /** specs/0039-onboarding-primeiro-acesso — autocadastro nasce com taxa de entrega grátis
     * (o dono configura de verdade depois na retaguarda), em vez do default `fixed`/`R$ 0` do
     * schema (mantido pros demais caminhos de criação). */
    deliveryFeeMode?: DeliveryFeeMode;
    deliveryFeeCents?: number;
    /** specs/0094-mensagem-boas-vindas-home REQ-2 — texto padrão gerado a partir do tipo de negócio. */
    welcomeMessage?: string;
    referralCode?: string;
    /** specs/0249 S12 — autocadastro nasce fechado, com os passos de abertura pendentes. */
    isActive?: boolean;
    openingConfirmation?: IRestaurantOpeningConfirmation;
    /** specs/0361 REQ-7/REQ-9 — só o autocadastro grava. */
    signupIp?: string;
    signupUserAgent?: string;
    signupViaReseller?: boolean;
  }): Promise<IRestaurant>;
  /** specs/0361 REQ-7 — lojas do autocadastro criadas por este IP desde `since`, fora as do link de revendedor. */
  countSignupsByIpSince(ip: string, since: Date): Promise<number>;
  /** specs/0361 REQ-7 — lojas cujo `phone` é exatamente um dos números informados (quem chama gera as variantes). */
  findByPhones(phones: string[]): Promise<IRestaurant[]>;
  /** specs/0361 REQ-9 — lojas criadas desde `since`, com os dados do autocadastro, para "Cadastros parecidos". */
  listSignupsSince(since: Date): Promise<IRestaurantSignupInfo[]>;
  findBySlug(slug: string): Promise<IRestaurant | null>;
  /** specs/0226 REQ-A4 — restaurantes vinculados a esta conta Mercado Pago (`user_id` do webhook).
   * specs/0233 REQ-1 — lista: o dono pode vincular mais de uma loja à mesma conta. */
  findAllByMercadoPagoUserId(mercadoPagoUserId: string): Promise<IRestaurant[]>;
  /** specs/0106 REQ-2 — todos os restaurantes (painel da plataforma). */
  listAll(): Promise<IRestaurant[]>;
  /**
   * Achado de auditoria pré-produção (31/10/2026) — "'Restaurantes da plataforma' não pagina
   * nem filtra": método NOVO, separado de `listAll` de propósito (que continua intacto) — só o
   * painel da plataforma usa este aqui. `search` filtra por nome OU slug, parcial, case-insensitive.
   */
  listAllPage(
    pagination: { skip: number; limit: number },
    search?: string,
    location?: IRestaurantLocationFilter,
  ): Promise<{ items: IRestaurant[]; total: number }>;
  /**
   * specs/0301 REQ-3 — pares estado/cidade (como gravados em `address`) que têm restaurante, pras opções do filtro
   * de região/estado/cidade do painel da plataforma. Sem endereço, o restaurante não aparece aqui.
   */
  listAddressLocations(): Promise<IRestaurantLocation[]>;
  /** specs/0043-programa-indicacao REQ-3 — resolve o restaurante indicador pelo código do link `?ref=`. */
  findByReferralCode(code: string): Promise<IRestaurant | null>;
  findById(id: string): Promise<IRestaurant | null>;
  updateProfile(id: string, patch: RestaurantProfileUpdate): Promise<IRestaurant>;
  updateBusinessHours(id: string, businessHours: IBusinessHours[]): Promise<IRestaurant>;
  /** specs/0185 — marca um item opcional do checklist de onboarding como visitado (idempotente). */
  markOnboardingItemVisited(id: string, key: string): Promise<void>;
  /** specs/0249 S12 — marca um passo de abertura (endereço/horário) como confirmado; só tem efeito
   * nas lojas que têm `openingConfirmation` (autocadastro), e só na primeira vez. */
  confirmOpeningStep(id: string, step: OpeningConfirmationStep): Promise<void>;
  setActive(id: string, isActive: boolean): Promise<IRestaurant>;
  /** specs/0042 — grava o estado de cobrança inteiro do restaurante (faixa, avisos, status, ciclo). */
  updateBilling(id: string, billing: IRestaurantBilling): Promise<IRestaurant>;
  /** specs/0362 REQ-3 — grava (`manualBlock`) ou apaga (`null`) o bloqueio manual da plataforma. */
  setManualBlock(id: string, manualBlock: IRestaurantManualBlock | null): Promise<IRestaurant | null>;
  updateSlug(id: string, slug: string): Promise<IRestaurant>;

  /** specs/0013-notificacoes-whatsapp REQ-11/REQ-12 — atualizado pelo `WhatsAppConnectionService`
   * a cada mudança de estado da conexão (conectado/desconectado), não pelo operador direto. */
  setWhatsappConnected(id: string, connected: boolean): Promise<IRestaurant>;

  /** specs/0066 REQ-1 — ids dos restaurantes com `whatsappConnected: true`, pra reabrir as
   * sessões do Baileys quando o BFF sobe. */
  findWhatsappConnectedIds(): Promise<string[]>;

  /** specs/0032-ajustes-diversos-rating-taxa-entrega REQ-6 — atualizado pelo `RatingsController`
   * a cada `POST /restaurants/:id/ratings`, nunca pelo operador direto (por isso fora de
   * `RestaurantProfileUpdate`, mesmo raciocínio de `setWhatsappConnected`). */
  updateRatingStats(id: string, rating: number, ratingCount: number): Promise<IRestaurant>;

  /** specs/0139-impressao-automatica-bridge REQ-6/REQ-7 — gera e grava uma chave nova (string
   * aleatória), devolvendo o restaurante atualizado; fora de `RestaurantProfileUpdate` de
   * propósito (nunca setável por um PUT de perfil comum, só por este método dedicado — mesmo
   * raciocínio de `setWhatsappConnected`). */
  regenerateAutoPrintApiKey(id: string): Promise<IRestaurant>;

  /** specs/0139-impressao-automatica-bridge — resolve o restaurante dono da chave de API do
   * bridge (`X-Print-Api-Key`); usado pelo middleware de autenticação do bridge, não por operador
   * logado. */
  findByAutoPrintApiKey(apiKey: string): Promise<IRestaurant | null>;
  /** specs/0239 REQ-1 — grava a hora da última consulta do bridge à fila de impressão. */
  touchAutoPrintPoll(id: string, polledAt: string): Promise<void>;

  /** specs/0140-confirmacao-automatica-pix REQ-1b — mesmo raciocínio de
   * `regenerateAutoPrintApiKey`: gera e grava uma chave nova, fora de `RestaurantProfileUpdate`
   * de propósito (só por este método dedicado). */
  regeneratePaymentWebhookApiKey(id: string): Promise<IRestaurant>;

  /** specs/0140-confirmacao-automatica-pix REQ-1b — resolve o restaurante dono da chave de API
   * do webhook de pagamento (`X-Payment-Webhook-Api-Key`); usado pelo middleware de autenticação
   * do webhook, não por operador logado. */
  findByPaymentWebhookApiKey(apiKey: string): Promise<IRestaurant | null>;

  /** specs/0155-app-totem-autoatendimento REQ-1/REQ-22 — mesmo raciocínio de
   * `regenerateAutoPrintApiKey`: gera e grava uma chave nova, fora de `RestaurantProfileUpdate`
   * de propósito (só por este método dedicado). */
  regenerateTotemApiKey(id: string): Promise<IRestaurant>;

  /** specs/0155-app-totem-autoatendimento REQ-16 — resolve o restaurante dono da chave de
   * pareamento do totem (`X-Totem-Api-Key`); usado pelo `totemApiKeyMiddleware`, sem Firebase
   * nem operador logado (mesmo raciocínio de `findByAutoPrintApiKey`). */
  findByTotemApiKey(apiKey: string): Promise<IRestaurant | null>;

  /** specs/0101-integracao-asaas (fase 1) — persiste os dados da subconta criada no Asaas
   * (`AsaasOnboardingController`); fora de `RestaurantProfileUpdate` de propósito — o `apiKey`
   * da subconta nunca deve ser setável por um PUT de perfil comum, só por este método dedicado. */
  saveAsaasSubaccount(
    id: string,
    data: {
      asaasAccountId: string;
      asaasWalletId: string;
      asaasApiKey: string;
      asaasWebhookToken: string;
      subaccountData: IRestaurant['asaasSubaccountData'];
    },
  ): Promise<IRestaurant>;

  /** Pedido explícito do usuário (18/11/2026) — suporte da plataforma (`PlatformRestaurant
   * IntegrationsController`) sobrescrevendo manualmente as credenciais técnicas de uma subconta
   * Asaas já existente (ex. chave rotacionada direto no painel do Asaas), sem os dados
   * comerciais de `saveAsaasSubaccount` (nome/CPF/endereço etc. — suporte não tem, nem precisa
   * alterar, só o técnico). */
  adminOverrideAsaasCredentials(
    id: string,
    data: { asaasAccountId: string; asaasWalletId: string; asaasApiKey: string; asaasWebhookToken: string },
  ): Promise<IRestaurant>;

  /** Achado real (pedido explícito do usuário) — "desvincular" só pausa
   * (`onlinePaymentsEnabled: false`), NUNCA apaga `asaasAccountId`/`asaasApiKey`/etc. — a
   * subconta continua existindo no Asaas, e apagar essas credenciais impediria reconectar sem
   * recriar (e recriar com o mesmo CPF/e-mail falha, "já está em uso"). */
  disconnectAsaasSubaccount(id: string): Promise<IRestaurant>;

  /** Achado real (pedido explícito do usuário) — reconecta uma subconta já existente sem
   * chamar o Asaas de novo (ver `disconnectAsaasSubaccount`). `subaccountData` é salvo também
   * aqui — necessário pra restaurantes vinculados antes desse campo existir. */
  reactivateAsaasSubaccount(id: string, subaccountData: IRestaurant['asaasSubaccountData']): Promise<IRestaurant>;

  /** Pedido explícito do usuário (follow-up) — diferente de `disconnectAsaasSubaccount`
   * (pausa, mantém tudo pra reconectar a MESMA subconta): "esquece" a subconta ATIVA — deixa o
   * formulário em branco pra vincular uma conta Asaas DIFERENTE. A subconta antiga não é apagada
   * no Asaas (sem chamada à API deles), e também não é mais descartada por aqui: `asaasAccountId`/
   * `asaasWalletId`/`asaasApiKey`/`asaasWebhookToken`/`asaasSubaccountData` são ARQUIVADOS em
   * `previousAsaasSubaccounts` (não um `$unset` simples) — a chave de API só vem uma vez na
   * criação, então descartá-la de vez tornava essa subconta irrecuperável pela nossa própria UI,
   * mesmo continuando ativa no Asaas. `reconnectPreviousAsaasSubaccount` restaura uma entrada
   * arquivada de volta pros campos ativos. */
  forgetAsaasSubaccount(id: string): Promise<IRestaurant>;

  /** Pedido explícito do usuário (follow-up) — restaura uma subconta arquivada por
   * `forgetAsaasSubaccount` de volta aos campos ativos (`asaasAccountId`/.../`asaasSubaccountData`),
   * sem chamar o Asaas de novo (mesmo espírito de `reactivateAsaasSubaccount`); remove a entrada
   * de `previousAsaasSubaccounts` ao restaurar (nunca fica repetida em ativo + arquivo).
   * `asaasAccountId` identifica qual entrada do histórico restaurar. */
  reconnectPreviousAsaasSubaccount(id: string, asaasAccountId: string): Promise<IRestaurant>;

  /** specs/0170-integracao-mercado-pago — persiste o resultado da troca OAuth do restaurante
   * com o Mercado Pago (`MercadoPagoOAuthController`); fora de `RestaurantProfileUpdate` de
   * propósito, mesmo raciocínio de `saveAsaasSubaccount`. */
  saveMercadoPagoTokens(
    id: string,
    data: { mercadoPagoAccessToken: string; mercadoPagoRefreshToken: string; mercadoPagoUserId: string; mercadoPagoTokenExpiresAt: string },
  ): Promise<IRestaurant>;

  /** specs/0226 REQ-A15 — desvincula o Mercado Pago: apaga tokens, user_id e validade (mesmo molde
   * de `disconnectIFood`). Quem decide se pode (sem pagamento pendente) é o controller. */
  disconnectMercadoPago(id: string): Promise<IRestaurant>;

  /** Pedido explícito do usuário (follow-up) — automação de postagens no Instagram, mesmo
   * raciocínio de `saveMercadoPagoTokens`. */
  saveInstagramTokens(
    id: string,
    data: { instagramAccessToken: string; instagramAccountId: string; instagramPageId: string; instagramUsername?: string },
  ): Promise<IRestaurant>;

  clearInstagramConnection(id: string): Promise<IRestaurant>;

  /** specs/0101-integracao-asaas (fase 2) — marca que o webhook adicional de eventos de checkout
   * (cartão) já foi registrado pra este restaurante, evitando registrar de novo a cada pedido
   * (`OrdersController.tryCreateAsaasCheckout`). */
  markAsaasCheckoutWebhookRegistered(id: string): Promise<IRestaurant>;

  /** specs/0090-integracao-ifood — persiste as credenciais digitadas pelo operador
   * (`IFoodOnboardingController`); fora de `RestaurantProfileUpdate` de propósito, mesmo
   * raciocínio de `saveMercadoPagoTokens` (`ifoodClientSecret` nunca deve ser setável por um PUT
   * de perfil comum). Marca `ifoodConnectedAt` com a hora atual. */
  saveIFoodCredentials(id: string, data: { ifoodMerchantId: string; ifoodClientId?: string; ifoodClientSecret?: string }): Promise<IRestaurant>;

  /** specs/0090-integracao-ifood — desvincula a integração (apaga as credenciais, diferente de
   * `disconnectAsaasSubaccount`: não há "reconectar sem redigitar" aqui, o operador digita de
   * novo se quiser reconectar — são só 3 campos, sem KYC/subconta por trás). */
  disconnectIFood(id: string): Promise<IRestaurant>;

  /** specs/0349 REQ-1 — grava a situação da conexão com o iFood (polling); `error` só para `erro`. */
  updateIFoodSyncStatus(id: string, status: IFoodSyncStatus, error?: string): Promise<void>;

  /** specs/0350 REQ-2 — grava a situação da autorização de uma integração (verificador periódico). */
  updateIntegrationHealth(id: string, key: IntegrationHealthKey, health: IIntegrationHealth): Promise<void>;

  /** specs/0122-integracao-99food — marca "link de autorização gerado, aguardando o dono
   * confirmar no site da 99Food" (`NinetyNineFoodOnboardingController`). Limpo por
   * `saveNinetyNineFoodBinding`/`disconnectNinetyNineFood`. */
  markNinetyNineFoodAuthorizationPending(id: string): Promise<IRestaurant>;

  /** specs/0122-integracao-99food — persiste o resultado da autorização (webhook
   * `shopBindStatus` + `Get Authtoken`, `NinetyNineFoodWebhookController`), ou uma renovação de
   * token (`NinetyNineFoodAuthService.ensureFreshAuthToken`). Marca `ninetyNineFoodConnectedAt`
   * só na primeira vez (preserva a data original numa renovação) e sempre limpa
   * `ninetyNineFoodAuthorizationPendingAt`. */
  saveNinetyNineFoodBinding(
    id: string,
    data: { appShopId: string; authToken: string; tokenExpiresAt: string },
  ): Promise<IRestaurant>;

  /** specs/0122-integracao-99food — desvincula a integração (apaga os campos locais; não chama
   * "Unbind Store" na API — mesma simplicidade de `disconnectIFood`). */
  disconnectNinetyNineFood(id: string): Promise<IRestaurant>;

  /** specs/0122-integracao-99food — casa um webhook `shopBindStatus` recebido com o restaurante
   * que gerou o link de autorização mais antigo ainda pendente (FIFO — limitação de design
   * documentada em `plan.md`: a API não deixa escolher o restaurante no momento de gerar o
   * link). `null` se não houver nenhum pendente. */
  findOldestPendingNinetyNineFoodAuthorization(): Promise<IRestaurant | null>;

  /** specs/0122-integracao-99food — resolve o restaurante de um webhook `orderNew` a partir do
   * `app_shop_id` recebido. `null` se a loja foi desvinculada nesse meio tempo. */
  findByNinetyNineFoodAppShopId(appShopId: string): Promise<IRestaurant | null>;

  /** specs/0130-integracao-99-entrega REQ-1 — marca `ninetyNineFoodEntregaActivatedAt` após
   * `Activate Entrega Service` responder com sucesso. */
  activateNinetyNineFoodEntrega(id: string): Promise<IRestaurant>;

  /** specs/0130 T016 — limpa `ninetyNineFoodEntregaActivatedAt` depois de `Deactivate Entrega Service`
   * responder com sucesso. */
  deactivateNinetyNineFoodEntrega(id: string): Promise<IRestaurant>;

  /** specs/0212-integracao-keeta — marca "link de autorização gerado, aguardando o dono
   * autorizar no site da Keeta" (`KeetaOnboardingController`). `state` é o nonce assinado
   * embutido na URL de autorização, usado por `findByKeetaAuthorizationState` pra casar o
   * callback OAuth2 de forma determinística (diferente do FIFO do 99Food). Limpo por
   * `saveKeetaBinding`/`disconnectKeeta`. */
  markKeetaAuthorizationPending(id: string, state: string): Promise<IRestaurant>;

  /** specs/0212-integracao-keeta — persiste o resultado da autorização OAuth2
   * (`KeetaOAuthCallbackController`), ou uma renovação de token
   * (`KeetaAuthService.ensureFreshAccessToken`). Marca `keetaConnectedAt` só na primeira vez
   * (preserva a data original numa renovação) e sempre limpa `keetaAuthorizationState`. */
  saveKeetaBinding(
    id: string,
    data: { shopId: string; brandId?: string; accessToken: string; refreshToken: string; tokenExpiresAt: string },
  ): Promise<IRestaurant>;

  /** specs/0212-integracao-keeta — desvincula a integração (apaga os campos locais; não chama
   * nenhum endpoint de revogação na API — mesma simplicidade de `disconnectNinetyNineFood`). */
  disconnectKeeta(id: string): Promise<IRestaurant>;

  /** specs/0212-integracao-keeta — casa o callback OAuth2 (`code`/`state`) recebido com o
   * restaurante que gerou o link de autorização. `null` se o `state` não corresponder a nenhuma
   * autorização pendente (expirada, já usada, ou forjada). */
  findByKeetaAuthorizationState(state: string): Promise<IRestaurant | null>;

  /** specs/0212-integracao-keeta — resolve o restaurante de um webhook `1001` a partir do
   * `shopId` recebido. `null` se a loja foi desvinculada nesse meio tempo. */
  findByKeetaShopId(shopId: string): Promise<IRestaurant | null>;

  /** specs/0212-integracao-keeta — webhook `1303` (revogação total da marca pelo lojista):
   * desconecta todos os restaurantes vinculados a este `brandId`. */
  disconnectAllByKeetaBrandId(brandId: string): Promise<void>;

  /** specs/0308-integracao-rappi REQ-2 — grava o vínculo com a loja Rappi (Store ID já validado
   * contra a lista de lojas da integração). `rappiConnectedAt` é preservado se o Store ID não mudou. */
  saveRappiBinding(id: string, data: { storeId: string; storeName?: string }): Promise<IRestaurant>;

  /** specs/0308-integracao-rappi REQ-2 — apaga o vínculo local (a saída da loja do webhook fica
   * com quem chama). */
  disconnectRappi(id: string): Promise<IRestaurant>;

  /** specs/0308-integracao-rappi REQ-4 — resolve o restaurante de um pedido/evento da Rappi. */
  findByRappiStoreId(storeId: string): Promise<IRestaurant | null>;

  /** specs/0308-integracao-rappi REQ-4 — restaurantes vinculados (o polling só roda se houver algum). */
  listRappiConnected(): Promise<IRestaurant[]>;
}

/** specs/0301 — um par estado/cidade do endereço do restaurante, exatamente como gravado. */
export interface IRestaurantLocation {
  state: string;
  city: string;
}

/**
 * specs/0301 REQ-2 — filtro do painel da plataforma: valores de `address.state`/`address.city` exatamente como
 * gravados (a retaguarda já traduz região/UF/cidade escolhidas pras grafias existentes, vindas de
 * `listAddressLocations`). Lista vazia/omitida = sem filtro.
 */
export interface IRestaurantLocationFilter {
  states?: string[];
  cities?: string[];
}
