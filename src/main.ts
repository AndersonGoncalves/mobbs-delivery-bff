import * as Sentry from '@sentry/node';

// Achado de auditoria pré-produção (01/11/2026) — "sem crash-reporting remoto no BFF/web".
// Mesmo padrão já usado no app Flutter (`bootstrap.dart`): opt-in só por variável de ambiente —
// `SENTRY_DSN` vazio/ausente (padrão) mantém o comportamento de sempre, sem nenhuma chamada de
// rede nova. Precisa rodar ANTES de qualquer outro import que possa lançar em tempo de módulo.
if (process.env.SENTRY_DSN) {
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.NODE_ENV ?? 'production' });
}

import { FirebaseAdminAccountService } from './shared/auth/firebase-account.service';
import { CreateAccessController } from './modules/restaurant-operators/presentation/create-access.controller';
import { Server } from './shared/http/server';
import { SupportController } from './modules/support/presentation/support.controller';
import { SupportSettingsMongooseRepository } from './modules/support/infra/support-settings.mongoose.repository';
import { LandingContentController } from './modules/landing-content/presentation/landing-content.controller';
import {
  LandingContentMongooseRepository,
  LandingTestimonialMongooseRepository,
} from './modules/landing-content/infra/landing-content.mongoose.repository';
import { PlatformConfigController } from './modules/platform-config/presentation/platform-config.controller';
import { PlatformConfigMongooseRepository } from './modules/platform-config/infra/platform-config.mongoose.repository';
import { SuggestionRepository } from './modules/suggestions/infra/suggestion.repository';
import { SuggestionsController } from './modules/suggestions/presentation/suggestions.controller';
import { HelpArticleMongooseRepository } from './modules/help/infra/help-article.mongoose.repository';
import { HelpArticleController } from './modules/help/presentation/help-article.controller';
import { buildRestaurantOperatorMiddleware } from './shared/http/restaurant-operator.middleware';
import { parseSupportEmails } from './shared/http/support-access';
import { SupportAccessController } from './modules/support-access/presentation/support-access.controller';
import { RestaurantMongooseRepository } from './modules/restaurants/infra/repositories/restaurant.mongoose.repository';
import { RestaurantsController } from './modules/restaurants/presentation/restaurants.controller';
import { RestaurantSignupController } from './modules/restaurants/presentation/restaurant-signup.controller';
import { SignupAbuseGuard } from './modules/restaurants/domain/services/signup-abuse-guard';
import { PlatformSimilarSignupsController } from './modules/platform/presentation/platform-similar-signups.controller';
import { PlatformWhatsAppSignupWelcomeNotifier } from './modules/restaurants/infra/services/platform-whatsapp-signup-welcome.notifier';
import { OnboardingChecklistController } from './modules/restaurants/presentation/onboarding-checklist.controller';
import { RestaurantOperatorMongooseRepository } from './modules/restaurant-operators/infra/repositories/restaurant-operator.mongoose.repository';
import { migrateOperatorRolesToDono } from './modules/restaurant-operators/infra/migrations/migrate-operator-roles-to-dono';
import { deactivateDuplicateActiveOperators } from './modules/restaurant-operators/infra/migrations/deactivate-duplicate-active-operators';
import { backfillManualBestSellers } from './modules/catalog/infra/migrations/backfill-manual-best-sellers';
import { backfillStockTracking } from './modules/catalog/infra/migrations/backfill-stock-tracking';
import { backfillStandaloneCustomerCreator } from './modules/customers/infra/migrations/backfill-standalone-customer-creator';
import { ReferralMongooseRepository } from './modules/referrals/infra/repositories/referral.mongoose.repository';
import { ReferralCodeMongooseRepository } from './modules/referrals/infra/repositories/referral-code.mongoose.repository';
import { CustomerPixKeyMongooseRepository } from './modules/referrals/infra/repositories/customer-pix-key.mongoose.repository';
import { CustomerReferralsController } from './modules/referrals/presentation/customer-referrals.controller';
import { PlatformReferralsController } from './modules/referrals/presentation/platform-referrals.controller';
import { ResellerMongooseRepository } from './modules/resellers/infra/repositories/reseller.mongoose.repository';
import { ResellerProspectMongooseRepository } from './modules/resellers/infra/repositories/reseller-prospect.mongoose.repository';
import { ResellerClientMongooseRepository } from './modules/resellers/infra/repositories/reseller-client.mongoose.repository';
import { ResellerCommissionMongooseRepository } from './modules/resellers/infra/repositories/reseller-commission.mongoose.repository';
import { ResellerCommissionService } from './modules/resellers/domain/services/reseller-commission.service';
import { ResellerCommissionObligationObserver } from './modules/resellers/infra/services/reseller-commission-obligation-observer';
import { ResellerController } from './modules/resellers/presentation/reseller.controller';
// specs/0361 REQ-17/REQ-23 — indicação aguardando e convite de vínculo do revendedor.
import { ResellerInviteController } from './modules/resellers/presentation/reseller-invite.controller';
import { ResellerLinkInviteMongooseRepository } from './modules/resellers/infra/repositories/reseller-link-invite.mongoose.repository';
import { ReferralQualificationService } from './modules/referrals/domain/services/referral-qualification.service';
import { ReferredRestaurantActivitySource } from './modules/referrals/infra/services/referred-restaurant-activity.source';
import { migrateLegacyPendingReferrals } from './modules/referrals/infra/migrations/migrate-legacy-pending-referrals';
import { ResellerSupportAgreementMongooseRepository } from './modules/resellers/infra/repositories/reseller-support-agreement.mongoose.repository';
import { ResellerProgramSettingsMongooseRepository } from './modules/resellers/infra/repositories/reseller-program-settings.mongoose.repository';
import { ResellerAuditEventMongooseRepository } from './modules/resellers/infra/repositories/reseller-audit-event.mongoose.repository';
import { ResellerSupportService } from './modules/resellers/domain/services/reseller-support.service';
import { ResellerSupportProviderResolver } from './modules/resellers/infra/services/reseller-support-provider-resolver';
import { ResellerSupportAccessResolver } from './modules/resellers/infra/services/reseller-support-access';
import { IFoodOnboardingController } from './modules/ifood-integration/presentation/ifood-onboarding.controller';
import { IFoodAuthService } from './modules/ifood-integration/infra/ifood-auth.service';
import { IFoodClient } from './modules/ifood-integration/infra/ifood-client';
import { IFoodPollingWorker } from './modules/ifood-integration/domain/ifood-polling-worker';
import { NinetyNineFoodClient } from './modules/ninety-nine-food-integration/infra/ninety-nine-food-client';
import { NinetyNineFoodEntregaActivationService } from './modules/ninety-nine-food-integration/domain/services/ninety-nine-food-entrega-activation.service';
import { NinetyNineFoodAuthService } from './modules/ninety-nine-food-integration/infra/ninety-nine-food-auth.service';
import { NinetyNineFoodOnboardingController } from './modules/ninety-nine-food-integration/presentation/ninety-nine-food-onboarding.controller';
import { NinetyNineFoodWebhookController } from './modules/ninety-nine-food-integration/presentation/ninety-nine-food-webhook.controller';
import { NinetyNineFoodEntregaController } from './modules/ninety-nine-food-integration/presentation/ninety-nine-food-entrega.controller';
import { NinetyNineFoodEntregaDispatchService } from './modules/ninety-nine-food-integration/domain/services/ninety-nine-food-entrega-dispatch.service';
import { KeetaClient } from './modules/keeta-integration/infra/keeta-client';
import { KeetaAuthService } from './modules/keeta-integration/infra/keeta-auth.service';
import { KeetaOnboardingController } from './modules/keeta-integration/presentation/keeta-onboarding.controller';
import { KeetaOAuthCallbackController } from './modules/keeta-integration/presentation/keeta-oauth-callback.controller';
import { KeetaWebhookController } from './modules/keeta-integration/presentation/keeta-webhook.controller';
import { FiscalConfigMongooseRepository } from './modules/fiscal-integration/infra/repositories/fiscal-config.mongoose.repository';
import { FiscalEmissionService } from './modules/fiscal-integration/domain/services/fiscal-emission.service';
import { FiscalConfigController } from './modules/fiscal-integration/presentation/fiscal-config.controller';
import { FiscalWebhookController } from './modules/fiscal-integration/presentation/fiscal-webhook.controller';
import { FiscalOrderActionsController } from './modules/fiscal-integration/presentation/fiscal-order-actions.controller';
import { UberDeliveryConfigMongooseRepository } from './modules/uber-direct-integration/infra/repositories/uber-delivery-config.mongoose.repository';
import { UberDirectAuthService } from './modules/uber-direct-integration/infra/uber-direct-auth.service';
import { UberDirectClient } from './modules/uber-direct-integration/infra/uber-direct-client';
import { UberDeliveryDispatchService } from './modules/uber-direct-integration/domain/services/uber-delivery-dispatch.service';
import { UberDeliveryConfigController } from './modules/uber-direct-integration/presentation/uber-delivery-config.controller';
import { UberDeliveryWebhookController } from './modules/uber-direct-integration/presentation/uber-delivery-webhook.controller';
import { UberDeliveryOrderActionsController } from './modules/uber-direct-integration/presentation/uber-delivery-order-actions.controller';
import { LalamoveConfigMongooseRepository } from './modules/lalamove-integration/infra/repositories/lalamove-config.mongoose.repository';
import { LalamoveClient } from './modules/lalamove-integration/infra/lalamove-client';
import { GoogleGeocodingService } from './modules/lalamove-integration/infra/geocoding.service';
import { LalamoveDispatchService } from './modules/lalamove-integration/domain/services/lalamove-dispatch.service';
import { LalamoveConfigController } from './modules/lalamove-integration/presentation/lalamove-config.controller';
import { LalamoveOrderActionsController } from './modules/lalamove-integration/presentation/lalamove-order-actions.controller';
import { LalamoveWebhookController } from './modules/lalamove-integration/presentation/lalamove-webhook.controller';
import { RappiClient } from './modules/rappi-integration/infra/rappi-client';
import { RappiAuthService } from './modules/rappi-integration/infra/rappi-auth.service';
import { RappiOrderIngestService } from './modules/rappi-integration/domain/rappi-order-ingest.service';
import { RappiPollingWorker } from './modules/rappi-integration/domain/rappi-polling-worker';
import { IntegrationHealthWorker } from './modules/integration-health/domain/integration-health-worker';
import { RappiStoreBindingService } from './modules/rappi-integration/domain/rappi-store-binding.service';
import { RappiOnboardingController } from './modules/rappi-integration/presentation/rappi-onboarding.controller';
import { RappiWebhookController } from './modules/rappi-integration/presentation/rappi-webhook.controller';
import { PlatformResellersController } from './modules/resellers/presentation/platform-resellers.controller';
import { buildResellerMiddleware } from './shared/http/reseller.middleware';
import { RestaurantOperatorsController } from './modules/restaurant-operators/presentation/restaurant-operators.controller';
import { MenuCategoryMongooseRepository } from './modules/catalog/infra/repositories/menu-category.mongoose.repository';
import { ProductMongooseRepository } from './modules/catalog/infra/repositories/product.mongoose.repository';
import { S3ProductImageStorage } from './modules/catalog/infra/storage/s3-product-image-storage';
import { CatalogController } from './modules/catalog/presentation/catalog.controller';
import { environment } from './shared/config/environment';
import { s3Client } from './shared/storage/s3-client';
import { OrderMongooseRepository } from './modules/orders/infra/repositories/order.mongoose.repository';
import { StockReservationService } from './modules/orders/domain/services/stock-reservation.service';
import { PaymentMongooseRepository } from './modules/orders/infra/repositories/payment.mongoose.repository';
import { OrderPixChargeService } from './modules/orders/domain/services/order-pix-charge.service';
import type { IOrder } from './modules/orders/domain/entities/order.entity';
import { PendingMercadoPagoPixCanceller } from './modules/orders/domain/services/pending-mercado-pago-pix-canceller';
import { TableOrderService } from './modules/table-service/domain/services/table-order.service';
import { OrdersController } from './modules/orders/presentation/orders.controller';
import { PaymentWebhookController } from './modules/orders/presentation/payment-webhook.controller';
import { AsaasOnboardingController } from './modules/payments-asaas/presentation/asaas-onboarding.controller';
import { AsaasWebhookController } from './modules/payments-asaas/presentation/asaas-webhook.controller';
import { MercadoPagoClient } from './modules/payments-mercadopago/infra/mercado-pago-client';
import { MercadoPagoOAuthController } from './modules/payments-mercadopago/presentation/mercado-pago-oauth.controller';
import { MercadoPagoWebhookController } from './modules/payments-mercadopago/presentation/mercado-pago-webhook.controller';
import { InstagramAutomationController } from './modules/instagram-automation/presentation/instagram-automation.controller';
import { InstagramPostMongooseRepository } from './modules/instagram-automation/infra/repositories/instagram-post.mongoose.repository';
import { FacebookGraphClient } from './modules/instagram-automation/infra/facebook-graph-client';
import { PublishDueInstagramPostsService } from './modules/instagram-automation/domain/publish-due-instagram-posts';
import { CouponMongooseRepository } from './modules/coupons/infra/repositories/coupon.mongoose.repository';
import { CouponsController } from './modules/coupons/presentation/coupons.controller';
import { PromotionMongooseRepository } from './modules/promotions/infra/repositories/promotion.mongoose.repository';
import { PromotionsController } from './modules/promotions/presentation/promotions.controller';
import { RawMaterialMongooseRepository } from './modules/raw-materials/infra/repositories/raw-material.mongoose.repository';
import { StockMovementMongooseRepository } from './modules/raw-materials/infra/repositories/stock-movement.mongoose.repository';
import { RawMaterialsController } from './modules/raw-materials/presentation/raw-materials.controller';
import { SupplierMongooseRepository } from './modules/suppliers/infra/repositories/supplier.mongoose.repository';
import { SuppliersController } from './modules/suppliers/presentation/suppliers.controller';
import { MotoboyMongooseRepository } from './modules/motoboys/infra/repositories/motoboy.mongoose.repository';
import { MotoboysController } from './modules/motoboys/presentation/motoboys.controller';
import { TableServiceController } from './modules/table-service/presentation/table-service.controller';
import { RestaurantTableMongooseRepository } from './modules/table-service/infra/repositories/restaurant-table.mongoose.repository';
import { TableWaiterMongooseRepository } from './modules/table-service/infra/repositories/table-waiter.mongoose.repository';
import { TableMapLayoutMongooseRepository } from './modules/table-service/infra/repositories/table-map-layout.mongoose.repository';
import { PurchaseOrderMongooseRepository } from './modules/purchase-orders/infra/repositories/purchase-order.mongoose.repository';
import { ReceivePurchaseOrderService } from './modules/purchase-orders/infra/services/receive-purchase-order.service';
import { PurchaseOrdersController } from './modules/purchase-orders/presentation/purchase-orders.controller';
import { AccountPayableMongooseRepository } from './modules/financeiro/infra/repositories/account-payable.mongoose.repository';
import { AccountReceivableMongooseRepository } from './modules/financeiro/infra/repositories/account-receivable.mongoose.repository';
import { CashRegisterMongooseRepository } from './modules/financeiro/infra/repositories/cash-register.mongoose.repository';
import { CashRegisterService } from './modules/financeiro/infra/services/cash-register.service';
import { CashRegisterAutoCloseWorker } from './modules/financeiro/infra/cash-register-auto-close-worker';
import { AccountsPayableController } from './modules/financeiro/presentation/accounts-payable.controller';
import { AccountsReceivableController } from './modules/financeiro/presentation/accounts-receivable.controller';
import { CashRegisterController } from './modules/financeiro/presentation/cash-register.controller';
import { AddressMongooseRepository } from './modules/customers/infra/repositories/address.mongoose.repository';
import { CustomerMongooseRepository } from './modules/customers/infra/repositories/customer.mongoose.repository';
import { BlockedCustomerMongooseRepository } from './modules/customer-blocking/infra/repositories/blocked-customer.mongoose.repository';
import { CustomerBlockingController } from './modules/customer-blocking/presentation/customer-blocking.controller';
import { AutoPrintController } from './modules/auto-print/presentation/auto-print.controller';
import { AuditLogController } from './modules/audit-log/presentation/audit-log.controller';
import { AuditEventMongooseRepository } from './modules/audit-log/infra/repositories/audit-event.mongoose.repository';
import { configureAuditRecorder } from './modules/audit-log/domain/audit-recorder';
import { buildPrintApiKeyMiddleware } from './shared/http/print-api-key.middleware';
import { TotemController } from './modules/totem/presentation/totem.controller';
import { OperatorDraftsController } from './modules/operator-drafts/presentation/operator-drafts.controller';
import { EncomendaMongooseRepository } from './modules/encomendas/infra/repositories/encomenda.mongoose.repository';
import { EncomendasController } from './modules/encomendas/presentation/encomendas.controller';
import { OperatorDraftMongooseRepository } from './modules/operator-drafts/infra/repositories/operator-draft.mongoose.repository';
import { buildTotemApiKeyMiddleware } from './shared/http/totem-api-key.middleware';
import { buildPaymentWebhookApiKeyMiddleware } from './shared/http/payment-webhook-api-key.middleware';
import { FavoriteMongooseRepository } from './modules/customers/infra/repositories/favorite.mongoose.repository';
import { CustomersController } from './modules/customers/presentation/customers.controller';
import { CustomerSummaryMongooseRepository } from './modules/customers-admin/infra/repositories/customer-summary.mongoose.repository';
import { CustomersSummaryController } from './modules/customers-admin/presentation/customers-summary.controller';
import { CustomerBalanceService } from './modules/customer-balance/domain/services/customer-balance.service';
import { CustomerBalanceMongooseRepository } from './modules/customer-balance/infra/repositories/customer-balance.mongoose.repository';
import { CustomerBalanceController } from './modules/customer-balance/presentation/customer-balance.controller';
import { CustomerPaymentMethodsController } from './modules/customers-admin/presentation/customer-payment-methods.controller';
import { WhatsAppNotificationService } from './modules/notifications/infra/whatsapp-notification.service';
import { AdditionalGroupTemplateMongooseRepository } from './modules/additional-group-templates/infra/repositories/additional-group-template.mongoose.repository';
import { AdditionalGroupTemplatesController } from './modules/additional-group-templates/presentation/additional-group-templates.controller';
import { WhatsAppConnectionService } from './modules/whatsapp-connection/infra/whatsapp-connection.service';
import { WhatsAppConnectionController } from './modules/whatsapp-connection/presentation/whatsapp-connection.controller';
import { NodemailerEmailService } from './shared/email/nodemailer-email.service';
import { RatingMongooseRepository } from './modules/ratings/infra/repositories/rating.mongoose.repository';
import { RatingsController } from './modules/ratings/presentation/ratings.controller';
import { PresenceMongooseRepository } from './modules/presence/infra/repositories/presence.mongoose.repository';
import { PresenceController } from './modules/presence/presentation/presence.controller';
import { UploadsController } from './modules/uploads/presentation/uploads.controller';
import { CampaignMongooseRepository } from './modules/campaigns/infra/repositories/campaign.mongoose.repository';
import { CampaignOptOutMongooseRepository } from './modules/campaigns/infra/repositories/campaign-opt-out.mongoose.repository';
import { CampaignDispatchService } from './modules/campaigns/infra/services/campaign-dispatch.service';
import { CampaignsController } from './modules/campaigns/presentation/campaigns.controller';
import { RecomputeRestaurantBillingUseCase } from './modules/billing/domain/recompute-restaurant-billing.use-case';
import { BillingNotifier } from './modules/billing/infra/billing-notifier.service';
import { BillingSettingsMongooseRepository } from './modules/billing/infra/repositories/billing-settings.mongoose.repository';
import { BillingController } from './modules/billing/presentation/billing.controller';
import { BillingSettingsController } from './modules/billing/presentation/billing-settings.controller';
import { PlatformController } from './modules/platform/presentation/platform.controller';
import { PlatformRestaurantIntegrationsController } from './modules/platform/presentation/platform-restaurant-integrations.controller';
import { PlatformRestaurantActionsController } from './modules/platform/presentation/platform-restaurant-actions.controller';
import { PlatformRestaurantOperatorsController } from './modules/platform/presentation/platform-restaurant-operators.controller';
import { PlatformRestaurantProductsController } from './modules/platform/presentation/platform-restaurant-products.controller';
import { PlatformRestaurantRawMaterialsController } from './modules/platform/presentation/platform-restaurant-raw-materials.controller';
import { PlatformRestaurantAdditionalGroupTemplatesController } from './modules/platform/presentation/platform-restaurant-additional-group-templates.controller';
import { buildPlatformAdminMiddleware, parsePlatformAdminEmails } from './shared/http/platform-admin.middleware';
import { startPeriodicWorker } from './shared/utils/periodic-worker';
import { ProspectsController } from './modules/prospects/presentation/prospects.controller';
import { ProspectMongooseRepository } from './modules/prospects/infra/repositories/prospect.mongoose.repository';
import { GooglePlacesService } from './modules/prospects/infra/services/google-places.service';
import { PlacesUsageMongooseRepository } from './modules/prospects/infra/repositories/places-usage.mongoose.repository';
import { ProspectSearchCacheMongooseRepository } from './modules/prospects/infra/repositories/prospect-search-cache.mongoose.repository';
import { ProspectSearchService } from './modules/prospects/domain/services/prospect-search.service';
import { ProspectOutreachService } from './modules/prospects/infra/services/prospect-outreach.service';
import { PlatformWhatsAppConnectionService } from './modules/whatsapp-connection/infra/platform-whatsapp-connection.service';
import { PlatformWhatsAppConnectionController } from './modules/whatsapp-connection/presentation/platform-whatsapp-connection.controller';
import { AsaasClient } from './modules/payments-asaas/infra/asaas-client';
// specs/0175-cobranca-assinatura-asaas.
import { BillingPayerMongooseRepository } from './modules/platform-billing/infra/repositories/billing-payer.mongoose.repository';
import { BillingSettingsVersionMongooseRepository } from './modules/platform-billing/infra/repositories/billing-settings-version.mongoose.repository';
import { SubscriptionObligationMongooseRepository } from './modules/platform-billing/infra/repositories/subscription-obligation.mongoose.repository';
import { SubscriptionEventMongooseRepository } from './modules/platform-billing/infra/repositories/subscription-event.mongoose.repository';
import { AnnualSubscriptionMongooseRepository } from './modules/platform-billing/infra/repositories/annual-subscription.mongoose.repository';
import { PixAvailabilityExceptionMongooseRepository } from './modules/platform-billing/infra/repositories/pix-availability-exception.mongoose.repository';
import { PlatformBillingActivationMongooseRepository } from './modules/platform-billing/infra/repositories/platform-billing-activation.mongoose.repository';
import { activatePlatformBilling } from './modules/platform-billing/infra/migrations/activate-platform-billing';
import { CloseMonthlyBillingService } from './modules/platform-billing/domain/services/close-monthly-billing.service';
import { AnnualSubscriptionService } from './modules/platform-billing/domain/services/annual-subscription.service';
import { ObligationIssuanceService } from './modules/platform-billing/domain/services/obligation-issuance.service';
import { ReconciliationService } from './modules/platform-billing/domain/services/reconciliation.service';
import { BillingPayerService } from './modules/platform-billing/domain/services/billing-payer.service';
import { PlatformBillingCycleService } from './modules/platform-billing/domain/services/platform-billing-cycle.service';
import { PlatformBillingController } from './modules/platform-billing/presentation/platform-billing.controller';
import { PlatformBillingWebhookController } from './modules/platform-billing/presentation/platform-billing-webhook.controller';

// Achado de auditoria (2026-10-31, crítico) — sem isto, o comportamento padrão do Node pra uma
// exceção não tratada/promise rejeitada sem `.catch()` é derrubar o processo de forma abrupta e
// silenciosa (sem contexto claro no log) — e como é um único processo multi-tenant, qualquer bug
// (próprio ou de dependência, ex. a biblioteca do WhatsApp) tira TODOS os restaurantes do ar de
// uma vez, não só quem causou o erro. `docker-compose.yml` já tem `restart: always` no serviço
// `api` — a rede de segurança real é deixar o processo morrer de forma CONTROLADA (nunca tentar
// continuar rodando depois de `uncaughtException`: o estado pode estar corrompido, é a própria
// recomendação do Node) e deixar o Docker reiniciar, só que agora com um log claro do motivo.
// `Sentry.close` espera o evento ser enviado antes do `process.exit` derrubar o processo —
// sem isso, o crash mais importante de todos (o que derruba o servidor) nunca chegaria no Sentry.
function reportFatalAndExit(error: unknown): void {
  Sentry.captureException(error);
  void Sentry.close(2000).finally(() => process.exit(1));
}
process.on('unhandledRejection', (reason) => {
  // eslint-disable-next-line no-console
  console.error('[fatal] Promise rejeitada sem tratamento — reiniciando (docker-compose restart: always):', reason);
  reportFatalAndExit(reason);
});
process.on('uncaughtException', (error) => {
  // eslint-disable-next-line no-console
  console.error('[fatal] Exceção não tratada — reiniciando (docker-compose restart: always):', error);
  reportFatalAndExit(error);
});

const server = new Server();

const restaurantOperatorRepository = new RestaurantOperatorMongooseRepository();
const restaurantRepository = new RestaurantMongooseRepository();
// specs/0254 — e-mails de suporte entram em qualquer restaurante (escolhido pelo cabeçalho X-Restaurant-Id).
const supportEmails = parseSupportEmails(process.env.SUPPORT_EMAILS);
const supportAccess = { emails: supportEmails, restaurantRepository };
// specs/0189-painel-revenda — instâncias únicas, compartilhadas por `RestaurantSignupController`
// (vínculo automático via `?revenda=`), `ResellerController` e `PlatformResellersController`.
const resellerRepository = new ResellerMongooseRepository();
const resellerProspectRepository = new ResellerProspectMongooseRepository();
const resellerClientRepository = new ResellerClientMongooseRepository();
const resellerMiddleware = buildResellerMiddleware(resellerRepository);
// specs/0309 REQ-21 — vínculos de suporte do revendedor; o revendedor entra como Gerente nos clientes que atende.
const resellerSupportAgreementRepository = new ResellerSupportAgreementMongooseRepository();
const resellerSupportAccess = new ResellerSupportAccessResolver(resellerRepository, resellerSupportAgreementRepository);
const restaurantOperatorMiddleware = buildRestaurantOperatorMiddleware(restaurantOperatorRepository, restaurantRepository, supportAccess, resellerSupportAccess);
// specs/0205-comissao-revendedor — observer injetado no webhook/reconciliação de
// `platform-billing` (ver abaixo), sem que aquele módulo importe nada de `resellers`.
const resellerCommissionRepository = new ResellerCommissionMongooseRepository();
// specs/0309 — suporte pelo revendedor (percentual da plataforma, auditoria).
const resellerProgramSettingsRepository = new ResellerProgramSettingsMongooseRepository();
const resellerAuditEventRepository = new ResellerAuditEventMongooseRepository();
const resellerSupportService = new ResellerSupportService({
  resellerRepository,
  resellerClientRepository,
  supportAgreementRepository: resellerSupportAgreementRepository,
  programSettingsRepository: resellerProgramSettingsRepository,
  auditRepository: resellerAuditEventRepository,
});
const resellerCommissionService = new ResellerCommissionService({
  commissionRepository: resellerCommissionRepository,
  resellerClientRepository,
  resellerRepository,
  supportAgreementRepository: resellerSupportAgreementRepository,
});
const resellerCommissionObligationObserver = new ResellerCommissionObligationObserver(resellerCommissionService);
// specs/0044-promocoes-produtos — instância única, compartilhada por ProductMongooseRepository
// (preço/percentual promocional + desconto em opção vinculada) e MenuCategoryMongooseRepository
// (versão leve do cardápio por categoria), além do PromotionsController (CRUD da retaguarda).
const promotionRepository = new PromotionMongooseRepository();
const productRepository = new ProductMongooseRepository(promotionRepository);
// specs/0365 — pedido e horários do agendamento conferem os dias da categoria.
const menuCategoryRepository = new MenuCategoryMongooseRepository(promotionRepository);
const customerRepository = new CustomerMongooseRepository();
const blockedCustomerRepository = new BlockedCustomerMongooseRepository();
// specs/0112 — chave Pix do cliente, compartilhada entre o cliente, o painel e a exclusão de conta.
const customerPixKeyRepository = new CustomerPixKeyMongooseRepository();

// specs/0013-notificacoes-whatsapp — uma única instância de `WhatsAppConnectionService`
// compartilhada entre `OrdersController` (envia mensagens) e `WhatsAppConnectionController`
// (pareamento/status), já que ela guarda os sockets ativos em memória por restaurante.
const whatsAppConnectionService = new WhatsAppConnectionService(restaurantRepository);
// specs/0226 REQ-B7 — o repositório de pagamento entra pra mensagem usar o código Pix do provedor
// (Mercado Pago), não o da chave manual.
const whatsAppNotificationService = new WhatsAppNotificationService(
  whatsAppConnectionService,
  customerRepository,
  restaurantRepository,
  new PaymentMongooseRepository(),
);

// specs/0014-financeiro — uma única instância de repositório de caixa compartilhada entre
// `CashRegisterController` (rotas de caixa da retaguarda) e `CashRegisterService` (lançamento
// automático chamado por `OrdersController` ao marcar um pedido Pix como entregue).
// specs/0118-controle-caixa-automatico-redes-sociais — `CashRegisterService` ganhou
// `ensureAutomaticSchedule`/`getClosingSummary`, por isso agora também recebe `restaurantRepository`
// (ler `cashRegisterMode`/`businessHours`) e `orderRepository` (somar vendas por forma de
// pagamento) — a instância só é montada depois de `orderRepository` existir, por isso o bloco
// desceu pra depois dele (ver abaixo).
const cashRegisterRepository = new CashRegisterMongooseRepository();

// specs/0015-estoque-compras — `RawMaterialMongooseRepository`/`StockMovementMongooseRepository`
// compartilhados entre `RawMaterialsController` (ajuste manual/histórico, REQ-5/REQ-6) e
// `ReceivePurchaseOrderService` (recebimento de compra, REQ-3), sem duplicar instância.
const rawMaterialRepository = new RawMaterialMongooseRepository();
const stockMovementRepository = new StockMovementMongooseRepository();
const purchaseOrderRepository = new PurchaseOrderMongooseRepository();
const accountPayableRepository = new AccountPayableMongooseRepository();
const receivePurchaseOrderService = new ReceivePurchaseOrderService(
  purchaseOrderRepository,
  rawMaterialRepository,
  stockMovementRepository,
  productRepository,
);

// specs/0016-clientes-retaguarda — mesma instância de `OrderMongooseRepository` compartilhada
// entre `OrdersController` e `CustomersSummaryController` (REQ-3, histórico de pedidos do
// cliente escopado ao restaurante), sem duplicar instância.
const orderRepository = new OrderMongooseRepository();

// specs/0118-controle-caixa-automatico-redes-sociais — ver comentário acima de
// `cashRegisterRepository`: só pode ser montado aqui, depois de `orderRepository` existir.
const cashRegisterService = new CashRegisterService(cashRegisterRepository, restaurantRepository, orderRepository);
// specs/0216-fechamento-automatico-caixa — worker periódico, registrado junto com os outros 3
// mais abaixo (billing/Instagram/iFood).
const cashRegisterAutoCloseWorker = new CashRegisterAutoCloseWorker(cashRegisterService);

// specs/0131-cashback-app + specs/0132-programa-fidelidade-app — mesma instância compartilhada
// entre `OrdersController` (resgate/devolução/crédito), `CustomerBalanceController` (leitura do
// cliente) e `CustomersSummaryController` (leitura da retaguarda), sem duplicar instância.
const customerBalanceService = new CustomerBalanceService(new CustomerBalanceMongooseRepository());

// specs/0113-parametrizacao-faixas-cobranca — documento único de limites/mensalidades, compartilhado
// entre o recálculo por pedido entregue, o card de faturamento do restaurante, o painel da
// plataforma e a rota pública consumida pela landing.
const billingSettingsRepository = new BillingSettingsMongooseRepository();

// specs/0020-pix-no-app — primeiro consumidor real de `Payment` (coleção já existia, sem
// repository próprio até aqui); mesma instância usada pra ler status e confirmar recebimento.
const paymentRepository = new PaymentMongooseRepository();

// specs/0023-portabilidade-dados — primeira capacidade de envio de e-mail do BFF; sem
// `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM` configurados, `send()` falha em runtime, mas o
// fluxo de exportação (`CustomersController`) trata isso como fire-and-forget (REQ-5), nunca
// trava o cliente.
const emailService = new NodemailerEmailService();

// specs/0022-cupons-desconto — mesma instância compartilhada entre `CouponsController` (gestão
// na retaguarda + validação de UX pelo cliente) e `OrdersController` (revalidação server-side +
// `incrementUsageIfWithinLimit` na criação do pedido, REQ-4), sem duplicar instância.
const couponRepository = new CouponMongooseRepository();
// specs/0250-encomendas — a conversão grava no rascunho do PDV e a finalização marca a encomenda:
// os dois controllers compartilham os mesmos repositórios.
const operatorDraftRepository = new OperatorDraftMongooseRepository();
const encomendaRepository = new EncomendaMongooseRepository();

// specs/0092-campanha-whatsapp-clientes — `CampaignDispatchService` roda fora do ciclo
// request/response (fire-and-forget, chamado por `CampaignsController.POST .../campaigns`), por
// isso é montado aqui fora, com as mesmas instâncias compartilhadas de `restaurantRepository`/
// `whatsAppConnectionService` do resto do BFF.
const campaignRepository = new CampaignMongooseRepository();
const campaignOptOutRepository = new CampaignOptOutMongooseRepository();
const campaignDispatchService = new CampaignDispatchService(
  campaignRepository,
  new CustomerSummaryMongooseRepository(),
  campaignOptOutRepository,
  restaurantRepository,
  whatsAppConnectionService,
);

// specs/0124-campanha-whatsapp-prospects — sessão de WhatsApp independente da plataforma (não
// vinculada a nenhum restaurante), reaberta no boot só se já tiver sido pareada antes. Mesma
// instância de `ProspectMongooseRepository` compartilhada entre `ProspectsController` (busca/
// salvar/listar) e `ProspectOutreachService` (envio), sem duplicar.
const prospectRepository = new ProspectMongooseRepository();
const platformWhatsAppConnectionService = new PlatformWhatsAppConnectionService();
const prospectOutreachService = new ProspectOutreachService(prospectRepository, platformWhatsAppConnectionService);

// specs/0175-cobranca-assinatura-asaas — cobrança da assinatura da plataforma (lojista paga a
// plataforma), separada de `payments-asaas`/`payments-mercadopago` (pagamento de PEDIDO).
// `restaurantOperatorMiddlewareWithoutBillingGuard` (sem `restaurantRepository`, ao contrário de
// `restaurantOperatorMiddleware` acima) nunca lança `BillingBlockedError` — REQ-26 exige que o
// lojista BLOQUEADO continue acessando a própria página de regularização.
const restaurantOperatorMiddlewareWithoutBillingGuard = buildRestaurantOperatorMiddleware(restaurantOperatorRepository, undefined, supportAccess, resellerSupportAccess);
const billingPayerRepository = new BillingPayerMongooseRepository();
const billingSettingsVersionRepository = new BillingSettingsVersionMongooseRepository();
const obligationRepository = new SubscriptionObligationMongooseRepository();
// specs/0361 REQ-17 — situação da loja indicada (mensalidade, pedidos entregues) e conferência periódica.
const referredRestaurantActivitySource = new ReferredRestaurantActivitySource(restaurantRepository, obligationRepository, restaurantOperatorRepository);
const referralQualificationService = new ReferralQualificationService(new ReferralMongooseRepository(), referredRestaurantActivitySource);
const subscriptionEventRepository = new SubscriptionEventMongooseRepository();
const annualSubscriptionRepository = new AnnualSubscriptionMongooseRepository();
const pixAvailabilityExceptionRepository = new PixAvailabilityExceptionMongooseRepository();
const platformBillingActivationRepository = new PlatformBillingActivationMongooseRepository();
// Mesma credencial da conta MÃE já usada em `AsaasOnboardingController` pra criar subcontas
// (specs/0101) — aqui é um USO NOVO da mesma conta (cliente/cobrança própria), nunca uma
// subconta de restaurante.
const platformAsaasClient = new AsaasClient(environment.asaas.apiKey ?? '', environment.asaas.baseUrl);
const closeMonthlyBillingService = new CloseMonthlyBillingService({
  orderRepository,
  obligationRepository,
  settingsVersionRepository: billingSettingsVersionRepository,
});
const annualSubscriptionService = new AnnualSubscriptionService({
  annualSubscriptionRepository,
  obligationRepository,
  closeMonthlyBillingService,
  asaasClient: platformAsaasClient,
});
const obligationIssuanceService = new ObligationIssuanceService({
  obligationRepository,
  billingPayerRepository,
  pixAvailabilityExceptionRepository,
  asaasClient: platformAsaasClient,
});
const reconciliationService = new ReconciliationService({
  obligationRepository,
  subscriptionEventRepository,
  asaasClient: platformAsaasClient,
  observers: [resellerCommissionObligationObserver],
});
const billingPayerService = new BillingPayerService({ billingPayerRepository, asaasClient: platformAsaasClient });
// Pedido explícito do usuário (follow-up) — automação de postagens no Instagram.
const instagramPostRepository = new InstagramPostMongooseRepository();
const instagramGraphClient = new FacebookGraphClient(
  environment.facebook.appId ?? '',
  environment.facebook.appSecret ?? '',
  environment.facebook.graphBaseUrl,
);
const publishDueInstagramPostsService = new PublishDueInstagramPostsService(
  instagramPostRepository,
  restaurantRepository,
  instagramGraphClient,
);
// specs/0090-integracao-ifood — mesmo raciocínio de `whatsAppConnectionService`/
// `publishDueInstagramPostsService`: instância única compartilhada entre o worker de polling
// (abaixo) e o controller de credenciais (só este último precisa do repositório de restaurante,
// mas ambos moram aqui pra ficar perto de onde o scheduler é montado).
const ifoodAuthService = new IFoodAuthService(environment.ifood.baseUrl);
const ifoodClient = new IFoodClient(environment.ifood.baseUrl);
const ifoodPollingWorker = new IFoodPollingWorker(
  restaurantRepository,
  customerRepository,
  orderRepository,
  ifoodAuthService,
  ifoodClient,
  // specs/0235 REQ-5 — sincroniza status vindos do iFood (sem chamar o iFood de volta). `ordersController`
  // é declarado mais abaixo; a função só roda depois do boot, quando o worker começa.
  { applyMarketplaceStatus: (orderId, target, reason) => ordersController.applyMarketplaceStatus(orderId, target, reason) },
);
// specs/0122-integracao-99food — diferente do iFood acima: modelo é webhook (não polling), por
// isso não há worker aqui, só o cliente/serviço de auth compartilhados entre os 2 controllers
// (`NinetyNineFoodOnboardingController` gera o link; `NinetyNineFoodWebhookController` recebe o
// `shopBindStatus`/`orderNew`). `OrdersController` instancia seu próprio par internamente (mesmo
// padrão do `ifoodAuthService`/`ifoodClient` dele) pra confirmar/cancelar.
const ninetyNineFoodClient = new NinetyNineFoodClient(environment.ninetyNineFood.baseUrl);
const ninetyNineFoodAuthService = new NinetyNineFoodAuthService(
  ninetyNineFoodClient,
  environment.ninetyNineFood.appId ?? '',
  environment.ninetyNineFood.appSecret ?? '',
);
// specs/0130-integracao-99-entrega — mesmo `ninetyNineFoodClient` acima, sem credencial nova.
const ninetyNineFoodEntregaDispatchService = new NinetyNineFoodEntregaDispatchService(
  orderRepository,
  customerRepository,
  ninetyNineFoodClient,
);
// specs/0212-integracao-keeta — mesmo raciocínio do 99Food acima: webhook (não polling), por
// isso sem worker aqui, só o cliente/serviço de auth compartilhados entre os 3 controllers
// (`KeetaOnboardingController` gera o link; `KeetaOAuthCallbackController` recebe o
// `code`/`state`; `KeetaWebhookController` recebe o evento `1001`). `OrdersController`
// instancia seu próprio par internamente (mesmo padrão do `ninetyNineFoodClient` dele) pra
// confirmar/cancelar/marcar pronto pra retirada.
const keetaClient = new KeetaClient(environment.keeta.baseUrl, environment.keeta.appSecret ?? '');
const keetaAuthService = new KeetaAuthService(
  keetaClient,
  environment.keeta.appId ?? '',
  environment.keeta.merchantAuthorizeUrl,
  environment.keeta.redirectUri ?? '',
);
// specs/0091-integracao-fiscal-focusnfe — diferente de `ifood`/`asaas`/`mercadoPago` acima: sem
// nenhuma variável de ambiente nova (`FiscalEmissionService` resolve a URL base a partir de
// `FiscalConfig.environment`, não de `process.env` — as duas URLs da FocusNFe são fixas por
// ambiente, documentadas direto no cliente HTTP, `focus-nfe-client.ts`).
const fiscalConfigRepository = new FiscalConfigMongooseRepository();
const fiscalEmissionService = new FiscalEmissionService(fiscalConfigRepository, orderRepository, productRepository, {
  homologacao: 'https://homologacao.focusnfe.com.br',
  producao: 'https://api.focusnfe.com.br',
});

// specs/0337 — Pix do Mercado Pago no balcão do PDV: cancelar/fechar à mão cancela a cobrança pendente (REQ-4/REQ-5) e
// o aviso de Pix pago fecha a venda (REQ-3), com o mesmo fechamento de balcão do PDV.
const pendingPixCanceller = new PendingMercadoPagoPixCanceller(paymentRepository, restaurantRepository);
const counterPixTableOrderService = new TableOrderService(
  orderRepository, new RestaurantTableMongooseRepository(), new TableWaiterMongooseRepository(), new TableMapLayoutMongooseRepository(),
  productRepository, customerRepository, restaurantRepository,
  new StockReservationService(productRepository, rawMaterialRepository, stockMovementRepository),
  restaurantOperatorRepository, cashRegisterService, fiscalEmissionService, pendingPixCanceller,
);
// specs/0378 — cria a conta de e-mail e senha no Firebase pelo Admin SDK (cadastro de loja e de revendedor).
const firebaseAccountService = new FirebaseAdminAccountService();
const closeCounterOrderPaidByPix = (order: IOrder) => {
  const paid = (order.tablePayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);
  return counterPixTableOrderService.closeOrder(
    order.restaurantId, order.id, [{ method: 'pix', amount: Math.round((order.total - paid) * 100) / 100 }],
    order.operatorId ?? 'mercadopago', `mercadopago-pix:${order.id}`,
  );
};
// specs/0201-controle-integracoes-cnpj-plataforma — switch global (Asaas subconta/Mercado
// Pago/Cartão de Crédito Online), lido por 3 controllers abaixo além do endpoint público.
const platformConfigRepository = new PlatformConfigMongooseRepository();
// specs/0308-integracao-rappi — credencial única da plataforma (token em memória), webhook como canal
// principal e polling de contingência (≥ 45 s). Tudo atrás do switch `rappiIntegrationEnabled`,
// inclusive webhook e polling (plan.md ADR-3). `OrdersController` instancia seu próprio par para
// aceitar/recusar/avisar pronto.
const rappiClient = new RappiClient(environment.rappi.legacyBaseUrl, environment.rappi.apiBaseUrl);
const rappiAuthService = new RappiAuthService(rappiClient, environment.rappi.clientId, environment.rappi.clientSecret);
const rappiOrderIngestService = new RappiOrderIngestService(restaurantRepository, customerRepository, orderRepository, platformConfigRepository);
const rappiStoreBindingService = new RappiStoreBindingService(restaurantRepository, rappiAuthService, rappiClient);
const rappiPollingWorker = new RappiPollingWorker(
  restaurantRepository,
  orderRepository,
  platformConfigRepository,
  rappiAuthService,
  rappiClient,
  rappiOrderIngestService,
  // `ordersController` é declarado mais abaixo; só roda depois do boot.
  { applyMarketplaceStatus: (orderId, target, reason) => ordersController.applyMarketplaceStatus(orderId, target, reason) },
);
// specs/0350 — verificador da autorização de Mercado Pago, 99Food, Keeta e Rappi (só as configuradas na plataforma).
const integrationHealthWorker = new IntegrationHealthWorker(restaurantRepository, {
  mercadoPago: environment.mercadoPago.clientId && environment.mercadoPago.clientSecret
    ? new MercadoPagoClient(environment.mercadoPago.clientId, environment.mercadoPago.clientSecret, environment.mercadoPago.baseUrl)
    : undefined,
  ninetyNineFood: environment.ninetyNineFood.appId && environment.ninetyNineFood.appSecret ? ninetyNineFoodAuthService : undefined,
  keeta: environment.keeta.appId && environment.keeta.appSecret ? keetaAuthService : undefined,
  rappi: rappiAuthService.isConfigured()
    ? {
      isEnabled: () => platformConfigRepository.isRappiIntegrationEnabled(),
      listStores: () => rappiAuthService.withToken((token) => rappiClient.listStores(token)),
    }
    : undefined,
});
const platformBillingCycleService = new PlatformBillingCycleService({
  restaurantRepository,
  obligationRepository,
  annualSubscriptionRepository,
  pixAvailabilityExceptionRepository,
  platformBillingActivationRepository,
  closeMonthlyBillingService,
  annualSubscriptionService,
  obligationIssuanceService,
  reconciliationService,
});
// specs/0121-integracao-uber-entregas — credenciais são por restaurante (mesmo padrão do
// iFood/fiscal acima); `UberDirectAuthService`/`UberDirectClient` são instâncias únicas
// compartilhadas (mesmo raciocínio de `ifoodAuthService`/`ifoodClient`). `UberDirectClient`
// recebe `environment.uberDirect.testMode` (10/11/2026) pra ativar o Robo Courier da Uber só
// quando o ambiente está mesmo configurado pra sandbox — ver comentário no construtor do client.
const uberDeliveryConfigRepository = new UberDeliveryConfigMongooseRepository();
const uberDeliveryDispatchService = new UberDeliveryDispatchService(
  orderRepository,
  restaurantRepository,
  customerRepository,
  new UberDirectAuthService(),
  new UberDirectClient(environment.uberDirect.testMode),
);

// specs/0307-integracao-lalamove — credenciais por restaurante (secret cifrado); cliente e
// geocodificação são instâncias únicas compartilhadas, como os da Uber acima.
const lalamoveConfigRepository = new LalamoveConfigMongooseRepository();
const lalamoveClient = new LalamoveClient();
const lalamoveGeocodingService = new GoogleGeocodingService(environment.googleMaps.placesApiKey);
const lalamoveDispatchService = new LalamoveDispatchService(
  orderRepository,
  restaurantRepository,
  customerRepository,
  lalamoveGeocodingService,
  lalamoveClient,
);

// specs/0042 — usado pelo `OrdersController` (entrega/confirmação) e pelos webhooks de pagamento
// (confirmação automática de Pix/cartão online, que conta no faturamento já na confirmação).
const recomputeRestaurantBilling = new RecomputeRestaurantBillingUseCase({
  restaurantRepository,
  orderRepository,
  notifier: new BillingNotifier(whatsAppConnectionService),
  billingSettingsRepository,
  annualSubscriptionRepository,
});

// specs/0121-integracao-uber-entregas REQ-6 — `UberDeliveryWebhookController` precisa chamar
// `ordersController.markDeliveredViaExternalCourier` (reusa os mesmos efeitos colaterais do PATCH
// /status), por isso a instância é guardada numa constante em vez de criada só dentro do array
// de `bootstrap([...])` como os outros controllers abaixo.
const ordersController = new OrdersController(
  orderRepository,
  restaurantRepository,
  restaurantOperatorMiddleware,
  whatsAppNotificationService,
  cashRegisterService,
  paymentRepository,
  couponRepository,
  productRepository,
  stockMovementRepository,
  customerRepository,
  // specs/0137-papeis-garcom-motoboy REQ-6 — atribuição de motoboy ao pedido agora valida
  // contra `RestaurantOperator` (papel `motoboy`), não mais contra `IMotoboyRepository`.
  restaurantOperatorRepository,
  // specs/0042 — faixa de faturamento recalculada a cada pedido entregue (e na confirmação de pedido já pago).
  recomputeRestaurantBilling,
  new RestaurantTableMongooseRepository(),
  rawMaterialRepository,
  blockedCustomerRepository,
  customerBalanceService,
  fiscalEmissionService,
  platformConfigRepository,
  fiscalConfigRepository,
  menuCategoryRepository,
);

// specs/0241 — registro de atividades (quem fez o quê), gravado pelas rotas via `recordAudit`.
const auditEventRepository = new AuditEventMongooseRepository();
configureAuditRecorder(auditEventRepository);

server
  .bootstrap([
    // specs/0254 REQ-2 — escolha do restaurante pelo suporte.
    new SupportAccessController(restaurantRepository, supportEmails, resellerSupportAccess),
    new SupportController(
      new SupportSettingsMongooseRepository(),
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      // specs/0309 REQ-18 — `GET /support/mine`.
      new ResellerSupportProviderResolver(resellerSupportAgreementRepository, resellerRepository),
      restaurantOperatorMiddlewareWithoutBillingGuard,
    ),
    // specs/0183-conteudo-pagina-inicial — conteúdo da home pública e depoimentos.
    new LandingContentController(
      new LandingContentMongooseRepository(),
      new LandingTestimonialMongooseRepository(),
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // specs/0201-controle-integracoes-cnpj-plataforma — endpoint público, app/web leem daqui.
    new PlatformConfigController(platformConfigRepository),
    new SuggestionsController(
      new SuggestionRepository(),
      restaurantRepository,
      restaurantOperatorMiddleware,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // specs/0105-modulo-ajuda-retaguarda — manual de ajuda da retaguarda.
    new HelpArticleController(new HelpArticleMongooseRepository(), restaurantOperatorMiddleware),
    new RestaurantsController(restaurantRepository, restaurantOperatorMiddleware, productRepository, menuCategoryRepository),
    // specs/0241 REQ-7 — relatório "Atividades" (só o dono).
    new AuditLogController(auditEventRepository, restaurantOperatorMiddleware),
    new RestaurantSignupController(
      restaurantRepository,
      restaurantOperatorRepository,
      new MenuCategoryMongooseRepository(promotionRepository),
      productRepository,
      new AdditionalGroupTemplateMongooseRepository(),
      new ReferralMongooseRepository(),
      new ReferralCodeMongooseRepository(),
      new RawMaterialMongooseRepository(),
      resellerRepository,
      resellerClientRepository,
      new PlatformWhatsAppSignupWelcomeNotifier(platformWhatsAppConnectionService),
      // specs/0361 REQ-6/REQ-7 — limite por IP, um WhatsApp por loja e "o número tem WhatsApp?".
      new SignupAbuseGuard(restaurantRepository, platformWhatsAppConnectionService),
      // specs/0378 — a conta do Firebase é criada aqui, só com o cadastro aprovado.
      firebaseAccountService,
    ),
    new OnboardingChecklistController(
      restaurantRepository,
      new MenuCategoryMongooseRepository(promotionRepository),
      productRepository,
      orderRepository,
      restaurantOperatorMiddleware,
    ),
    new RestaurantOperatorsController(restaurantOperatorRepository, restaurantOperatorMiddleware, emailService),
    new CatalogController(
      new MenuCategoryMongooseRepository(promotionRepository),
      productRepository,
      restaurantOperatorMiddleware,
      orderRepository,
      new AdditionalGroupTemplateMongooseRepository(),
      new S3ProductImageStorage(s3Client, environment.s3.bucket, environment.s3.region),
      stockMovementRepository,
      restaurantRepository,
    ),
    ordersController,
    new BillingController(restaurantRepository, orderRepository, restaurantOperatorMiddleware, billingSettingsRepository),
    // Pedido explícito do usuário — página "Bloquear cliente".
    new CustomerBlockingController(blockedCustomerRepository, customerRepository, orderRepository, restaurantOperatorMiddleware),
    // Pedido explícito do usuário — impressão automática (specs/0139).
    new AutoPrintController(
      orderRepository,
      restaurantRepository,
      customerRepository,
      buildPrintApiKeyMiddleware(restaurantRepository),
      restaurantOperatorMiddleware,
      paymentRepository,
    ),
    // specs/0155-app-totem-autoatendimento — pareamento/cardápio/criação de pedido do totem
    // físico, escopado pela própria chave (mesmo molde de `AutoPrintController` acima).
    new TotemController(
      new MenuCategoryMongooseRepository(promotionRepository),
      productRepository,
      orderRepository,
      restaurantRepository,
      customerRepository,
      buildTotemApiKeyMiddleware(restaurantRepository),
      restaurantOperatorMiddleware,
      stockMovementRepository,
      rawMaterialRepository,
    ),
    // specs/0174-pdv-extensao-chrome-lateral — dois rascunhos de pedido sincronizados entre a
    // extensão Chrome e o PDV web, restritos a Dono/Gerente/Caixa (REQ-5), e finalização
    // idempotente/concorrente segura reaproveitando o motor de preço/estoque de `POST /orders`.
    new OperatorDraftsController(
      operatorDraftRepository,
      orderRepository,
      restaurantRepository,
      customerRepository,
      new AddressMongooseRepository(),
      blockedCustomerRepository,
      couponRepository,
      restaurantOperatorMiddleware,
      stockMovementRepository,
      rawMaterialRepository,
      productRepository,
      // Pedido explícito do usuário (16/11/2026) — balcão fecha sozinho no próprio PDV (ver
      // `OperatorDraftsController.handleFinalize`), mesma composição de dependências de
      // `TableOrderService` usada por `TableServiceController` logo abaixo.
      new RestaurantTableMongooseRepository(),
      new TableWaiterMongooseRepository(),
      new TableMapLayoutMongooseRepository(),
      restaurantOperatorRepository,
      cashRegisterService,
      fiscalEmissionService,
      encomendaRepository,
      // specs/0271 REQ-1 — Pix do Mercado Pago no PDV (delivery/retirada).
      new OrderPixChargeService(customerRepository, paymentRepository),
      platformConfigRepository,
      pendingPixCanceller,
    ),
    // specs/0250-encomendas REQ-1/REQ-7 — Dono/Gerente/Caixa; conversão leva ao rascunho do PDV.
    new EncomendasController(encomendaRepository, operatorDraftRepository, restaurantOperatorMiddleware),
    // specs/0140-confirmacao-automatica-pix REQ-1b — webhook gateway-agnóstico de confirmação de Pix.
    new PaymentWebhookController(
      orderRepository,
      paymentRepository,
      restaurantRepository,
      whatsAppNotificationService,
      buildPaymentWebhookApiKeyMiddleware(restaurantRepository),
      restaurantOperatorMiddleware,
      recomputeRestaurantBilling,
      cashRegisterService,
    ),
    // specs/0101-integracao-asaas (fase 1) — cobrança de Pix via gateway real.
    new AsaasOnboardingController(restaurantRepository, restaurantOperatorMiddleware, platformConfigRepository),
    new AsaasWebhookController(orderRepository, paymentRepository, restaurantRepository, whatsAppNotificationService, recomputeRestaurantBilling, cashRegisterService),
    // specs/0170-integracao-mercado-pago — cobrança de cartão de crédito via Checkout Pro.
    new MercadoPagoOAuthController(restaurantRepository, restaurantOperatorMiddleware, paymentRepository, platformConfigRepository),
    new InstagramAutomationController(restaurantRepository, instagramPostRepository, restaurantOperatorMiddleware),
    new MercadoPagoWebhookController(orderRepository, paymentRepository, restaurantRepository, whatsAppNotificationService, recomputeRestaurantBilling, cashRegisterService, closeCounterOrderPaidByPix),
    // specs/0106 — painel da plataforma, restrito à lista PLATFORM_ADMIN_EMAILS.
    new PlatformController(
      restaurantRepository,
      orderRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      billingSettingsRepository,
      obligationRepository,
      annualSubscriptionRepository,
      billingPayerRepository,
      subscriptionEventRepository,
      pixAvailabilityExceptionRepository,
      platformBillingCycleService,
      obligationIssuanceService,
      reconciliationService,
    ),
    // Pedido explícito do usuário (18/11/2026) — tela de suporte da plataforma: edita, de
    // qualquer restaurante, as mesmas credenciais de integração que hoje só o dono edita
    // (reaproveita os mesmos repositórios de `IFoodOnboardingController`/`FiscalConfigController`/
    // `UberDeliveryConfigController`/etc., ver docstring do controller).
    // specs/0361 REQ-9 — aviso "Cadastros parecidos" (lojas das últimas 24 h com IP, WhatsApp, domínio ou navegador iguais).
    new PlatformSimilarSignupsController(
      restaurantRepository,
      restaurantOperatorRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    new PlatformRestaurantIntegrationsController(
      restaurantRepository,
      fiscalConfigRepository,
      uberDeliveryConfigRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      // specs/0237 — "Desconectar" do Mercado Pago (trava de pagamento pendente) e ativar/desativar o 99 Entrega.
      paymentRepository,
      new NinetyNineFoodEntregaActivationService(restaurantRepository, ninetyNineFoodClient, ninetyNineFoodAuthService),
      rappiStoreBindingService,
    ),
    // Pedido explícito do usuário (18/11/2026, 2ª leva) — mais 4 ações de suporte pontuais
    // (reabrir caixa, abrir/fechar, resetar WhatsApp, editar slug), ver docstring do controller.
    new PlatformRestaurantActionsController(
      restaurantRepository,
      cashRegisterRepository,
      whatsAppConnectionService,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // Pedido explícito do usuário (18/11/2026, 2ª leva) — gestão de operadores de qualquer
    // restaurante pela tela de suporte, ver docstring do controller.
    new PlatformRestaurantOperatorsController(
      restaurantOperatorRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // Pedido explícito do usuário (18/11/2026, 3ª leva) — "Produtos" no menu "⋮" de
    // PlatformRestaurantsPage, ver docstring do controller.
    new PlatformRestaurantProductsController(
      new MenuCategoryMongooseRepository(promotionRepository),
      productRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // Pedido explícito do usuário (18/11/2026, 4ª leva) — "Matéria-prima"/"Grupo de Adicionais"
    // no menu "⋮" de PlatformRestaurantsPage, ver docstring de cada controller.
    new PlatformRestaurantRawMaterialsController(
      rawMaterialRepository,
      productRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    new PlatformRestaurantAdditionalGroupTemplatesController(
      new AdditionalGroupTemplateMongooseRepository(),
      productRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // specs/0175-cobranca-assinatura-asaas — API do lojista (planos, pagador, Pix, anual) e
    // webhook da assinatura (credencial/endpoint próprios, nunca os de pedido).
    new PlatformBillingController({
      restaurantOperatorMiddlewareWithoutBillingGuard,
      billingSettingsRepository,
      billingPayerRepository,
      obligationRepository,
      annualSubscriptionRepository,
      pixAvailabilityExceptionRepository,
      billingPayerService,
      annualSubscriptionService,
      reconciliationService,
      orderRepository,
      obligationIssuanceService,
      restaurantRepository,
      platformBillingCycleService,
    }),
    new PlatformBillingWebhookController({
      obligationRepository,
      subscriptionEventRepository,
      platformBillingCycleService,
      webhookToken: environment.platformBilling.webhookToken ?? '',
      // specs/0361 REQ-16 — confere o pagamento no Asaas antes de marcar paga/estornada.
      asaasClient: platformAsaasClient,
      observers: [resellerCommissionObligationObserver],
      reconciliationService,
    }),
    // specs/0113-parametrizacao-faixas-cobranca.
    new BillingSettingsController(
      billingSettingsRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    // specs/0123-prospeccao-restaurantes-google-maps / specs/0124-campanha-whatsapp-prospects —
    // painel da plataforma, mesmo acesso de PlatformController.
    new ProspectsController(
      // specs/0395 — resultado guardado, quadrantes sob pedido e limite próprio do dia/mês.
      new ProspectSearchService(
        new GooglePlacesService(environment.googleMaps.placesApiKey),
        new ProspectSearchCacheMongooseRepository(),
        new PlacesUsageMongooseRepository(),
        { daily: environment.googleMaps.placesDailyLimit, monthly: environment.googleMaps.placesMonthlyLimit },
      ),
      prospectRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      prospectOutreachService,
    ),
    // specs/0124-campanha-whatsapp-prospects REQ-2 — pareamento da sessão de WhatsApp da plataforma.
    new PlatformWhatsAppConnectionController(
      platformWhatsAppConnectionService,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
    ),
    new RawMaterialsController(rawMaterialRepository, productRepository, restaurantOperatorMiddleware, stockMovementRepository),
    new AdditionalGroupTemplatesController(
      new AdditionalGroupTemplateMongooseRepository(),
      productRepository,
      restaurantOperatorMiddleware,
    ),
    new CustomersController(
      customerRepository,
      new AddressMongooseRepository(),
      new FavoriteMongooseRepository(),
      orderRepository,
      emailService,
      customerPixKeyRepository,
    ),
    new CustomersSummaryController(
      new CustomerSummaryMongooseRepository(),
      orderRepository,
      restaurantOperatorMiddleware,
      new AddressMongooseRepository(),
      customerBalanceService,
      customerRepository,
    ),
    new CustomerBalanceController(customerBalanceService, restaurantRepository, productRepository, new MenuCategoryMongooseRepository(promotionRepository)),
    new CustomerPaymentMethodsController(customerRepository, restaurantRepository, orderRepository, restaurantOperatorMiddleware),
    new WhatsAppConnectionController(whatsAppConnectionService, restaurantOperatorMiddleware),
    new AccountsPayableController(accountPayableRepository, cashRegisterRepository, restaurantOperatorMiddleware, new SupplierMongooseRepository()),
    new AccountsReceivableController(new AccountReceivableMongooseRepository(), cashRegisterRepository, restaurantOperatorMiddleware, customerRepository),
    new CashRegisterController(cashRegisterRepository, orderRepository, cashRegisterService, restaurantOperatorMiddleware, restaurantOperatorRepository, encomendaRepository),
    new TableServiceController(
      new RestaurantTableMongooseRepository(),
      new TableWaiterMongooseRepository(),
      new TableMapLayoutMongooseRepository(),
      orderRepository,
      customerRepository,
      productRepository,
      restaurantRepository,
      new StockReservationService(productRepository, rawMaterialRepository, stockMovementRepository),
      restaurantOperatorMiddleware,
      restaurantOperatorRepository,
      cashRegisterService,
      // specs/0202-emissao-fiscal-pedidos-mesa.
      fiscalEmissionService,
      pendingPixCanceller,
    ),
    // specs/0242 — exclusão só sem pedido de compra nem conta a pagar ligados.
    new SuppliersController(new SupplierMongooseRepository(), restaurantOperatorMiddleware, [purchaseOrderRepository, accountPayableRepository]),
    new MotoboysController(new MotoboyMongooseRepository(), restaurantOperatorMiddleware),
    new PurchaseOrdersController(purchaseOrderRepository, receivePurchaseOrderService, restaurantOperatorMiddleware, rawMaterialRepository, productRepository, new SupplierMongooseRepository()),
    new CouponsController(couponRepository, orderRepository, restaurantOperatorMiddleware),
    new CampaignsController(campaignRepository, campaignOptOutRepository, campaignDispatchService, restaurantOperatorMiddleware),
    new PromotionsController(promotionRepository, restaurantOperatorMiddleware, productRepository),
    new RatingsController(new RatingMongooseRepository(), orderRepository, restaurantRepository, restaurantOperatorMiddleware, customerRepository),
    new PresenceController(new PresenceMongooseRepository(), restaurantRepository, restaurantOperatorMiddleware),
    new UploadsController(restaurantOperatorMiddleware),
    new CustomerReferralsController(new ReferralCodeMongooseRepository(), new ReferralMongooseRepository(), restaurantRepository, customerPixKeyRepository),
    new PlatformReferralsController(
      new ReferralMongooseRepository(),
      customerRepository,
      restaurantRepository,
      customerPixKeyRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      referredRestaurantActivitySource,
    ),
    // specs/0090-integracao-ifood REQ-9 — cadastro das credenciais da integração.
    new IFoodOnboardingController(restaurantRepository, restaurantOperatorMiddleware),
    // specs/0122-integracao-99food REQ-1/REQ-2/REQ-4.
    new NinetyNineFoodOnboardingController(
      restaurantRepository,
      ninetyNineFoodAuthService,
      restaurantOperatorMiddleware,
      Boolean(environment.ninetyNineFood.appId && environment.ninetyNineFood.appSecret),
    ),
    new NinetyNineFoodWebhookController(
      restaurantRepository,
      customerRepository,
      orderRepository,
      ninetyNineFoodAuthService,
      environment.ninetyNineFood.appSecret ?? '',
      ordersController,
    ),
    // specs/0130-integracao-99-entrega REQ-1/REQ-2/REQ-8/REQ-9.
    new NinetyNineFoodEntregaController(
      orderRepository,
      restaurantRepository,
      ninetyNineFoodEntregaDispatchService,
      ninetyNineFoodClient,
      restaurantOperatorMiddleware,
      // specs/0130 T019 — renova o auth_token da loja antes das chamadas do 99 Entrega.
      ninetyNineFoodAuthService,
    ),
    // specs/0212-integracao-keeta REQ-1/REQ-2.
    new KeetaOnboardingController(
      restaurantRepository,
      keetaAuthService,
      restaurantOperatorMiddleware,
      Boolean(environment.keeta.appId && environment.keeta.appSecret && environment.keeta.redirectUri),
    ),
    new KeetaOAuthCallbackController(restaurantRepository, keetaAuthService, environment.publicApp.baseUrl),
    new KeetaWebhookController(
      restaurantRepository,
      customerRepository,
      orderRepository,
      environment.keeta.appSecret ?? '',
      `${environment.server.publicBaseUrl}/webhooks/keeta`,
    ),
    // specs/0091-integracao-fiscal-focusnfe REQ-1/REQ-3/REQ-4/REQ-6.
    new FiscalConfigController(fiscalConfigRepository, restaurantOperatorMiddleware),
    new FiscalWebhookController(fiscalConfigRepository, orderRepository, fiscalEmissionService),
    new FiscalOrderActionsController(orderRepository, fiscalConfigRepository, fiscalEmissionService, restaurantOperatorMiddleware),
    // specs/0121-integracao-uber-entregas REQ-1/REQ-2/REQ-3/REQ-4/REQ-5/REQ-6.
    new UberDeliveryConfigController(uberDeliveryConfigRepository, restaurantOperatorMiddleware),
    new UberDeliveryWebhookController(uberDeliveryConfigRepository, orderRepository, ordersController),
    new UberDeliveryOrderActionsController(orderRepository, uberDeliveryConfigRepository, uberDeliveryDispatchService, restaurantOperatorMiddleware),
    // specs/0307-integracao-lalamove REQ-1 a REQ-14.
    new LalamoveConfigController(lalamoveConfigRepository, restaurantRepository, platformConfigRepository, lalamoveGeocodingService, lalamoveClient, restaurantOperatorMiddleware),
    new LalamoveOrderActionsController(orderRepository, lalamoveConfigRepository, platformConfigRepository, lalamoveDispatchService, restaurantOperatorMiddleware),
    new LalamoveWebhookController(lalamoveConfigRepository, orderRepository, ordersController, lalamoveClient),
    // specs/0308-integracao-rappi REQ-2 a REQ-10.
    new RappiOnboardingController(rappiStoreBindingService, platformConfigRepository, restaurantOperatorMiddleware),
    new RappiWebhookController(
      environment.rappi.webhookSecret ?? '',
      rappiOrderIngestService,
      orderRepository,
      restaurantRepository,
      platformConfigRepository,
      { applyMarketplaceStatus: (orderId, target, reason) => ordersController.applyMarketplaceStatus(orderId, target, reason) },
    ),
    // specs/0378 REQ-10 — "Criar seu acesso": conta só para e-mail já convidado.
    new CreateAccessController(restaurantOperatorRepository, resellerRepository, firebaseAccountService),
    // specs/0189-painel-revenda.
    new ResellerController(
      resellerRepository,
      resellerProspectRepository,
      resellerClientRepository,
      restaurantRepository,
      resellerCommissionRepository,
      resellerMiddleware,
      resellerSupportAgreementRepository,
      resellerSupportService,
      firebaseAccountService,
    ),
    // specs/0361 REQ-23 — convite de vínculo loja ↔ revendedor (aceite só do Dono).
    new ResellerInviteController(
      resellerRepository,
      resellerProspectRepository,
      resellerClientRepository,
      new ResellerLinkInviteMongooseRepository(),
      resellerMiddleware,
      restaurantOperatorMiddleware,
    ),
    new PlatformResellersController(
      resellerRepository,
      resellerProspectRepository,
      resellerClientRepository,
      restaurantRepository,
      resellerCommissionRepository,
      buildPlatformAdminMiddleware(parsePlatformAdminEmails(process.env.PLATFORM_ADMIN_EMAILS)),
      resellerSupportAgreementRepository,
      resellerSupportService,
      resellerProgramSettingsRepository,
      resellerAuditEventRepository,
    ),
  ], [
    deactivateDuplicateActiveOperators,
    migrateOperatorRolesToDono,
    backfillManualBestSellers,
    backfillStockTracking,
    // specs/0361 REQ-13 — avulsos antigos (totem/PDV/marketplace) ganham a loja do 1º pedido como dona.
    async () => {
      const count = await backfillStandaloneCustomerCreator();
      // eslint-disable-next-line no-console
      if (count > 0) console.log(`[customers] ${count} cliente(s) avulso(s) ligado(s) à loja do 1º pedido (spec 0361)`);
    },
    // specs/0361 REQ-17 — indicações `pendente` antigas voltam a `aguardando` e passam pela regra nova.
    async () => {
      const count = await migrateLegacyPendingReferrals();
      // eslint-disable-next-line no-console
      if (count > 0) console.log(`[referrals] ${count} indicação(ões) pendente(s) voltaram a aguardando (spec 0361)`);
    },
    // specs/0175-cobranca-assinatura-asaas REQ-34.
    () => activatePlatformBilling({ activationRepository: platformBillingActivationRepository, settingsVersionRepository: billingSettingsVersionRepository, billingSettingsRepository }),
  ])
  // specs/0066 REQ-1 — sessões do Baileys vivem em memória; sem isto todo restart do container
  // derruba o envio de WhatsApp em silêncio. specs/0124 — mesma lógica pra sessão da plataforma.
  .then(() =>
    Promise.all([whatsAppConnectionService.restoreConnectedSessions(), platformWhatsAppConnectionService.restoreConnectedSession()]),
  )
  // specs/0175-cobranca-assinatura-asaas REQ-9 — sweep disparado uma vez no boot (fire-and-forget:
  // nunca atrasa nem derruba a inicialização do servidor; erro só logado, nunca propagado). A
  // migração acima já rodou antes deste `.then()` (está dentro de `bootstrap`), garantindo que
  // `PlatformBillingActivation`/a versão 1 das configurações já existem quando o ciclo rodar.
  // specs/0362 T003 — bloqueios manuais antigos (gravados em `billing.status`) viram `manualBlock` ANTES do primeiro
  // recálculo, senão ele os apagaria. Erro só logado: nunca impede o ciclo nem o boot.
  .then(() =>
    platformBillingCycleService
      .migrateLegacyManualBlocks(new Date())
      .then((ids) => {
        // eslint-disable-next-line no-console
        if (ids.length > 0) console.log(`[platform-billing] bloqueio manual migrado (spec 0362): ${ids.join(', ')}`);
      })
      .catch((error) => {
        // eslint-disable-next-line no-console
        console.error('[platform-billing] erro ao migrar bloqueios manuais (spec 0362):', error);
      }),
  )
  .then(() =>
    platformBillingCycleService.runCycle(new Date()).catch((error) => {
      // eslint-disable-next-line no-console
      console.error('[platform-billing] erro inesperado no ciclo disparado no boot:', error);
    }),
  )
  // Pedido explícito do usuário (achado real, 2026-10-29) — contratação anual só emitia o Pix
  // se o processo tivesse acabado de subir: sem temporizador nenhum, uma obligation criada
  // depois do sweep do boot ficava `awaiting_issue` pra sempre, só desbloqueada reiniciando o
  // BFF ou chamando manualmente o endpoint administrativo de reprocessamento
  // (`docs/CHECKLIST-ATIVACAO-COBRANCA-ASSINATURA.md` §5, "configurar um cron EXTERNO... até uma
  // automação própria existir" — essa automação). Seguro adicionar: `runCycle`/`issuePending` já
  // são idempotentes por design (REQ-9/REQ-11 — nunca dependem de rodar num horário exato nem
  // duplicam emissão em execuções concorrentes), então este `setInterval` só adianta o que o
  // próximo boot faria de qualquer jeito. 5 minutos: rápido o bastante pra o Pix aparecer pouco
  // depois de "Contratar Anual"/fechamento mensal, sem bater na API do Asaas sem necessidade.
  //
  // Achado de auditoria pré-produção (31/10/2026) — "workers periódicos sem guarda contra
  // execução concorrente": mitigado em parte pelo timeout de HTTP já mesclado, mas uma chamada
  // externa ainda lenta podia deixar ticks se empilharem sem limite — `startPeriodicWorker`
  // (ver `shared/utils/periodic-worker.ts`) ignora qualquer tick que chegue enquanto o anterior
  // do MESMO worker ainda não terminou, nos três `setInterval` abaixo (billing/Instagram/iFood).
  .then(() => {
    startPeriodicWorker('platform-billing', 5 * 60_000, () => platformBillingCycleService.runCycle(new Date()));
  })
  // specs/0361 REQ-17 — indicação `aguardando` vira "a pagar" quando a loja cumpre a regra. Mesmo ritmo do ciclo de
  // cobrança (5 min), worker próprio e leve; a primeira conferência logo depois do boot (e da migração acima).
  .then(() => {
    referralQualificationService.run().catch((error) => console.error('[referral-qualification] erro inesperado:', error));
    startPeriodicWorker('referral-qualification', 5 * 60_000, async () => {
      await referralQualificationService.run();
    });
  })
  // Pedido explícito do usuário (follow-up) — automação de postagens no Instagram precisa de
  // execução autônoma de verdade pra cumprir o que promete ("agendadas"): diferente do ciclo de
  // cobrança acima (que agora também tem seu próprio `setInterval`, ver comentário lá), uma
  // postagem agendada sem ninguém rodando o publicador simplesmente nunca sai. Por isso, primeiro
  // `setInterval` em processo deste BFF (histórico — hoje já não é mais o único). 60s: intervalo
  // curto o bastante pra o horário agendado "bater" com precisão aceitável pro caso de uso
  // (postagem de rede social, não cobrança financeira), sem sobrecarregar a Graph API com
  // polling agressivo.
  .then(() => {
    startPeriodicWorker('instagram-automation', 60_000, () => publishDueInstagramPostsService.run());
  })
  // specs/0090-integracao-ifood REQ-2 — mesmo desvio deliberado do publicador de Instagram acima
  // (ver comentário lá): polling de eventos do iFood não tem webhook, precisa mesmo de um "tick"
  // em processo. ~30s (plan.md) — rápido o bastante pro pedido aparecer na retaguarda sem
  // demora perceptível, sem sobrecarregar a API do iFood com polling agressivo.
  .then(() => {
    startPeriodicWorker('ifood-integration', 30_000, () => ifoodPollingWorker.run());
  })
  // specs/0308-integracao-rappi REQ-4 — contingência do webhook; o worker não faz nada sem credencial,
  // sem o switch ligado ou sem loja vinculada.
  .then(() => {
    startPeriodicWorker('rappi-integration', environment.rappi.pollingIntervalMs, () => rappiPollingWorker.run());
  })
  // specs/0350 REQ-1 — autorização das integrações a cada 15 minutos; a primeira 1 minuto depois de subir.
  .then(() => {
    setTimeout(() => {
      integrationHealthWorker.run().catch((error) => console.error('[integration-health] erro inesperado:', error));
    }, 60_000);
    startPeriodicWorker('integration-health', 15 * 60_000, () => integrationHealthWorker.run());
  })
  // specs/0216-fechamento-automatico-caixa REQ-3 — fechamento é tipicamente de madrugada
  // (default 04:00), horário em que ninguém costuma acessar o caixa pra disparar a checagem
  // reativa que a ABERTURA automática usa (`ensureAutomaticSchedule`); por isso precisa de um
  // "tick" em processo, mesmo raciocínio dos 3 workers acima. 5 minutos: preciso o bastante sem
  // sobrecarregar o banco varrendo todos os restaurantes com fechamento automático ligado.
  .then(() => {
    startPeriodicWorker('cash-register-auto-close', 5 * 60_000, () => cashRegisterAutoCloseWorker.run());
  })
  .catch((error) => {
    // eslint-disable-next-line no-console
    console.error('Falha ao iniciar o servidor:', error);
    process.exit(1);
  });
