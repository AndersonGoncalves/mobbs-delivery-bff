import { IScheduledOrdersSettings } from '../../restaurants/domain/entities/restaurant.entity';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { getRestaurantLocalTime } from '../../restaurants/domain/is-restaurant-open-now';
import type { Request, Response, Server } from 'restify';

import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { ICouponRepository } from '../../coupons/domain/repositories/coupon.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { ICashRegisterService } from '../../financeiro/domain/services/i-cash-register.service';
import { IWhatsAppNotificationService } from '../../notifications/domain/services/i-whatsapp-notification.service';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IOrderRepository } from '../domain/repositories/order.repository.interface';
import type { OrderStatus } from '../domain/entities/order.entity';
import { getSuccessLogMark } from '../../../shared/http/request-log';
import { IPaymentRepository } from '../domain/repositories/payment.repository.interface';
import { IRestaurantTableRepository } from '../../table-service/domain/repositories/table.repository.interface';
import { IBlockedCustomerRepository } from '../../customer-blocking/domain/repositories/blocked-customer.repository.interface';
import { AsaasClient } from '../../payments-asaas/infra/asaas-client';
import { MercadoPagoClient } from '../../payments-mercadopago/infra/mercado-pago-client';
import { IFoodAuthService } from '../../ifood-integration/infra/ifood-auth.service';
import { IFoodClient } from '../../ifood-integration/infra/ifood-client';
import { NinetyNineFoodAuthService } from '../../ninety-nine-food-integration/infra/ninety-nine-food-auth.service';
import { NinetyNineFoodClient } from '../../ninety-nine-food-integration/infra/ninety-nine-food-client';
import { KeetaAuthService } from '../../keeta-integration/infra/keeta-auth.service';
import { KeetaClient } from '../../keeta-integration/infra/keeta-client';
import { RappiAuthService } from '../../rappi-integration/infra/rappi-auth.service';
import { RappiClient, RappiInvalidTransitionError } from '../../rappi-integration/infra/rappi-client';
import { CustomerBalanceService } from '../../customer-balance/domain/services/customer-balance.service';
import { ICustomerBalanceRepository } from '../../customer-balance/domain/repositories/customer-balance.repository.interface';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { IFiscalConfigRepository } from '../../fiscal-integration/domain/repositories/fiscal-config.repository.interface';
import { OrdersController, describeOrderItemsForMercadoPago } from './orders.controller';
import { environment } from '../../../shared/config/environment';
import { configureAuditRecorder } from '../../audit-log/domain/audit-recorder';

// specs/0101-integracao-asaas (fase 1) — `tryChargeOrderPixViaAsaas`/`tryRefundOrderPixViaAsaas`
// instanciam `AsaasClient` direto (não injetado via construtor, diferente dos repositórios),
// então o jeito de controlar o comportamento nos testes é mockar a classe inteira.
jest.mock('../../payments-asaas/infra/asaas-client');
// specs/0170-integracao-mercado-pago — mesmo raciocínio acima, pra `tryCreateMercadoPagoPreference`/
// `tryRefundOrderCardOnlineViaMercadoPago`.
jest.mock('../../payments-mercadopago/infra/mercado-pago-client');
// specs/0090-integracao-ifood — mesmo raciocínio acima, pra `tryConfirmOrderViaIFood`/
// `tryCancelOrderViaIFood` (`ifoodAuthService`/`ifoodClient` são campos da classe, não injetados
// via construtor).
jest.mock('../../ifood-integration/infra/ifood-auth.service');
jest.mock('../../ifood-integration/infra/ifood-client');
// specs/0122-integracao-99food — mesmo raciocínio acima, pra `tryConfirmOrderVia99Food`/
// `tryCancelOrderVia99Food`.
jest.mock('../../ninety-nine-food-integration/infra/ninety-nine-food-auth.service');
jest.mock('../../ninety-nine-food-integration/infra/ninety-nine-food-client');
// specs/0212-integracao-keeta — mesmo raciocínio acima, pra `tryConfirmOrderViaKeeta`/
// `tryCancelOrderViaKeeta`/`tryMarkReadyViaKeeta`.
jest.mock('../../keeta-integration/infra/keeta-auth.service');
jest.mock('../../keeta-integration/infra/keeta-client');
// specs/0308-integracao-rappi — mesmo raciocínio, pra `tryConfirmOrderViaRappi`/`tryRejectOrderViaRappi`/
// `tryMarkReadyViaRappi`.
jest.mock('../../rappi-integration/infra/rappi-auth.service');
jest.mock('../../rappi-integration/infra/rappi-client', () => {
  const actual = jest.requireActual('../../rappi-integration/infra/rappi-client');
  return { ...actual, RappiClient: jest.fn() };
});

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & {
  user?: { uid: string; email?: string };
  restaurantId?: string;
  operatorRole?: string;
  operatorName?: string;
  operatorId?: string;
};
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    post: (path: string, ...handlers: RouteHandler[]) => {
      routes[`POST ${path}`] = handlers;
    },
    get: (path: string, ...handlers: RouteHandler[]) => {
      routes[`GET ${path}`] = handlers;
    },
    patch: (path: string, ...handlers: RouteHandler[]) => {
      routes[`PATCH ${path}`] = handlers;
    },
  };
  return { application: application as unknown as Server, routes };
}

// Pula firebaseAuthMiddleware (primeiro da chain) — tem spec própria — e injeta `req.user`
// manualmente, como o middleware real faria.
async function runAuthenticatedChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(1)) {
    await handler(req, res);
  }
}

// GET /orders/track/:token não tem firebaseAuthMiddleware (rota pública, REQ-8) — roda todos os
// handlers, sem pular o primeiro.
async function runPublicChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers) {
    await handler(req, res);
  }
}

// Rotas /restaurants/me/... (specs/0008-acompanhamento-vendas) passam por
// firebaseAuthMiddleware + restaurantOperatorMiddleware — pula os dois (cada um tem spec
// própria) e injeta `req.restaurantId` manualmente, como o middleware real faria.
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) {
    await handler(req, res);
  }
}

function buildRestaurant(
  overrides: Partial<{
    isActive: boolean;
    scheduledOrders: IScheduledOrdersSettings;
    stockControlEnabled: boolean;
    orderTypes: ('delivery' | 'pickup')[];
    deliveryFeeCents: number;
    deliveryFeeMode: string;
    deliveryFeeZones: { id: string; neighborhood: string; feeCents: number }[];
    deliveryFeeOtherNeighborhoodsCents: number;
    billing: { referenceMonth: string; currentTier: 'free' | 'pro' | 'premium'; notified75Percent: boolean; notifiedTierUpgrade: boolean; status: 'ok' | 'blocked'; cycle: 'monthly' | 'annual' };
    pixKey: string;
    pixKeyType: string;
    pixBeneficiaryName: string;
    address: { city: string };
    phone: string;
    notifyRestaurantOnNewOrder: boolean;
    newOrderRestaurantWhatsAppTemplate: string;
    customerBlockingEnabled: boolean;
    // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-1.
    autoConfirmPaymentMethods: ('creditCard' | 'debitCard' | 'pix' | 'cash')[];
    // specs/0101-integracao-asaas (fase 1).
    onlinePaymentsEnabled: boolean;
    asaasApiKey: string;
    // specs/0101-integracao-asaas (fase 2).
    asaasWebhookToken: string;
    asaasCheckoutWebhookRegistered: boolean;
    // specs/0170-integracao-mercado-pago.
    mercadoPagoAccessToken: string;
    // specs/0131-cashback-app / specs/0132-programa-fidelidade-app.
    cashbackPercent: number;
    loyaltyGoalOrders: number;
    loyaltyRewardValue: number;
    // specs/0192-ajustes-banner-fidelidade-pix-asaas.
    loyaltyMinOrderValue: number;
    // specs/0290-cashback-fidelidade-por-produto-categoria.
    cashbackProductIds: string[];
    cashbackCategoryIds: string[];
    loyaltyProductIds: string[];
    loyaltyCategoryIds: string[];
    // specs/0090-integracao-ifood.
    ifoodMerchantId: string;
    ifoodClientId: string;
    ifoodClientSecret: string;
    // specs/0122-integracao-99food.
    ninetyNineFoodAppShopId: string;
    ninetyNineFoodAuthToken: string;
    ninetyNineFoodTokenExpiresAt: string;
    // specs/0212-integracao-keeta.
    keetaShopId: string;
    keetaAccessToken: string;
    keetaRefreshToken: string;
    keetaTokenExpiresAt: string;
  }> = {},
) {
  return {
    id: 'r-1',
    name: 'Prime Pizza',
    slug: 'primepizza',
    isActive: true,
    phone: '11912345678',
    orderTypes: ['delivery', 'pickup'],
    notifyRestaurantOnNewOrder: true,
    // specs/0055-checkout-revalida-restaurante-aberto — aberto o dia inteiro, todo dia, por
    // padrão (não é o foco da maioria dos testes deste arquivo); os testes específicos de
    // "restaurante fechado" (abaixo) sobrescrevem isso.
    businessHours: (['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const).map((dayOfWeek) => ({
      dayOfWeek,
      isClosed: false,
      openTime: '00:00',
      closeTime: '23:59',
    })),
    minimumOrderValue: 0,
    deliveryFeeCents: 5,
    deliveryFeeMode: 'fixed',
    deliveryFeeZones: [],
    ...overrides,
  };
}

function buildPayment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pay-1',
    orderId: 'o-1',
    method: 'pix',
    status: 'pendente',
    amount: 30,
    ...overrides,
  };
}

function buildItem(overrides: Partial<{ unitPrice: number; quantity: number; selections: unknown[] }> = {}) {
  return {
    id: 'i-1',
    productId: 'p-1',
    productName: 'Pizza',
    quantity: 1,
    unitPrice: 25,
    selections: [],
    ...overrides,
  };
}

function buildValidBody(overrides: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r-1',
    items: [buildItem()],
    orderType: 'delivery',
    deliveryAddress: 'Rua A, 123',
    paymentMethod: 'cash',
    ...overrides,
  };
}

function buildOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o-1',
    orderNumber: 1,
    trackingToken: 'token-1',
    customerId: 'customer-1',
    restaurantId: 'r-1',
    items: [buildItem()],
    orderType: 'delivery',
    deliveryAddress: 'Rua A, 123',
    status: 'aguardandoConfirmacao',
    statusHistory: [{ status: 'aguardandoConfirmacao', changedAt: new Date().toISOString() }],
    subtotal: 25,
    deliveryFee: 5,
    discount: 0,
    total: 30,
    paymentMethod: 'cash',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function buildFiscalConfig(overrides: Record<string, unknown> = {}) {
  return {
    restaurantId: 'r-1',
    focusNfeToken: 'token-1',
    environment: 'homologacao',
    documentType: 'nfce',
    productionEnabled: false,
    autoEmitEnabled: true,
    webhookToken: 'webhook-token-1',
    cnpj: '11222333000181',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function buildCoupon(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c-1',
    restaurantId: 'r-1',
    code: 'PROMO10',
    discountType: 'percentual' as const,
    discountValue: 10,
    validFrom: '2026-01-01T00:00:00.000Z',
    usageCount: 0,
    isActive: true,
    ...overrides,
  };
}

/** Fake em memória com o mesmo comportamento atômico do Mongoose real (specs/0131/specs/0132). */
function buildFakeCustomerBalanceRepository(initial: { balance?: number; loyaltyStampCount?: number } = {}): ICustomerBalanceRepository {
  let balance = initial.balance ?? 0;
  let loyaltyStampCount = initial.loyaltyStampCount ?? 0;
  const snapshot = () => ({ id: 'cb-1', customerId: 'customer-1', restaurantId: 'r-1', balance, loyaltyStampCount, updatedAt: '' });
  return {
    getOrCreate: jest.fn().mockImplementation(async () => snapshot()),
    incrementBalance: jest.fn().mockImplementation(async (_c: string, _r: string, amount: number) => {
      balance += amount;
      return snapshot();
    }),
    tryDebit: jest.fn().mockImplementation(async (_c: string, _r: string, amount: number) => {
      if (balance < amount) return null;
      balance -= amount;
      return snapshot();
    }),
    incrementLoyaltyStamp: jest.fn().mockImplementation(async () => {
      loyaltyStampCount += 1;
      return snapshot();
    }),
    resetLoyaltyStamp: jest.fn().mockImplementation(async () => {
      loyaltyStampCount = 0;
      return snapshot();
    }),
    addTransaction: jest.fn().mockImplementation(async (input) => ({ id: 't-1', createdAt: new Date().toISOString(), ...input })),
    getHistory: jest.fn().mockResolvedValue([]),
  };
}

describe('OrdersController', () => {
  function setup(
    overrides: {
      orderRepository?: Partial<IOrderRepository>;
      restaurantRepository?: Partial<IRestaurantRepository>;
      paymentRepository?: Partial<IPaymentRepository>;
      couponRepository?: Partial<ICouponRepository>;
      productRepository?: Partial<IProductRepository>;
      stockMovementRepository?: Partial<IStockMovementRepository>;
      customerRepository?: Partial<ICustomerRepository>;
      restaurantOperatorRepository?: Partial<IRestaurantOperatorRepository>;
      tableRepository?: Partial<IRestaurantTableRepository>;
      rawMaterialRepository?: Partial<IRawMaterialRepository>;
      blockedCustomerRepository?: Partial<IBlockedCustomerRepository>;
      customerBalanceRepository?: ICustomerBalanceRepository;
      fiscalEmissionService?: { emitForOrder: jest.Mock; cancelDocument?: jest.Mock };
      platformConfigRepository?: IPlatformConfigRepository;
      fiscalConfigRepository?: Partial<IFiscalConfigRepository>;
      recomputeRestaurantBilling?: { call: jest.Mock };
      menuCategoryRepository?: Partial<IMenuCategoryRepository>;
    } = {},
  ) {
    const orderRepository: Partial<IOrderRepository> = {
      create: jest.fn().mockImplementation(async (input) => ({
        ...input,
        id: 'o-1',
        orderNumber: 1,
        trackingToken: 'token-1',
        // specs/0151-confirmacao-automatica-por-forma-pagamento — mesmo fallback do repositório
        // mongoose de verdade (`status: input.initialStatus ?? 'aguardandoConfirmacao'`), pra
        // testes poderem conferir o status da resposta quando `initialStatus` é passado.
        status: input.initialStatus ?? 'aguardandoConfirmacao',
        statusHistory: [],
        createdAt: new Date().toISOString(),
      })),
      findManyByCustomer: jest.fn().mockResolvedValue([buildOrder()]),
      findById: jest.fn().mockResolvedValue(buildOrder()),
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findByTrackingToken: jest.fn().mockResolvedValue(buildOrder()),
      findActiveByRestaurant: jest.fn().mockResolvedValue([buildOrder()]),
      findActiveByRestaurantAndMotoboy: jest.fn().mockResolvedValue([buildOrder()]),
      findByRestaurantBetween: jest.fn().mockResolvedValue([]),
      assignDeliveryMotoboy: jest.fn().mockImplementation(async (_id, deliveryMotoboy) => ({ ...buildOrder(), deliveryMotoboy })),
      updateIFoodDispute: jest.fn().mockImplementation(async (_id, ifoodDispute) => ({ ...buildOrder({ source: 'ifood' }), ifoodDispute })),
      transitionStatus: jest.fn().mockImplementation(async (id, _from, status, changedBy, reason) => ({
        ...buildOrder(),
        status,
        statusHistory: [
          ...buildOrder().statusHistory,
          { status, changedAt: new Date().toISOString(), changedBy, reason },
        ],
      })),
      getSalesSummary: jest.fn().mockResolvedValue({
        restaurantId: 'r-1',
        periodStart: '2026-09-01T00:00:00.000Z',
        periodEnd: '2026-09-30T23:59:59.999Z',
        totalOrders: 10,
        totalRevenue: 300,
        tableRevenue: 90,
        cancelledOrders: 1,
      }),
      countByCustomerAndCoupon: jest.fn().mockResolvedValue(0),
      findDistinctMotoboyIdsByStatus: jest.fn().mockResolvedValue([]),
      ...overrides.orderRepository,
    };
    const restaurantRepository: Partial<IRestaurantRepository> = {
      findById: jest.fn().mockResolvedValue(buildRestaurant()),
      ...overrides.restaurantRepository,
    };
    const restaurantOperatorMiddleware = jest.fn();
    const whatsAppNotificationService: IWhatsAppNotificationService = {
      sendOrderReceipt: jest.fn().mockResolvedValue(undefined),
      sendOrderStatusUpdate: jest.fn().mockResolvedValue(undefined),
      sendPaymentConfirmedMessage: jest.fn().mockResolvedValue(undefined),
    };
    const cashRegisterService: ICashRegisterService = {
      addAutomaticEntry: jest.fn().mockResolvedValue(undefined),
      addAutomaticReversalEntry: jest.fn().mockResolvedValue(undefined),
      addPartialRefundEntry: jest.fn().mockResolvedValue(undefined),
      syncOpenSession: jest.fn().mockResolvedValue(undefined),
      ensureAutomaticSchedule: jest.fn().mockResolvedValue(undefined),
      closeDueAutomaticSessions: jest.fn().mockResolvedValue(undefined),
      getBalanceByPaymentMethod: jest.fn().mockResolvedValue({}),
      getClosingSummary: jest.fn(),
      getCloseBlockers: jest.fn(),
    };
    const paymentRepository: Partial<IPaymentRepository> = {
      findByOrderId: jest.fn().mockResolvedValue(null),
      findManyByOrderIds: jest.fn().mockResolvedValue([]),
      markAsApproved: jest.fn().mockImplementation(async (orderId) => ({ ...buildPayment({ orderId }), status: 'aprovado' })),
      // specs/0101-integracao-asaas (fase 1).
      setAsaasPixDetails: jest.fn().mockImplementation(async (orderId, data) => ({ ...buildPayment({ orderId }), ...data })),
      // specs/0170-integracao-mercado-pago.
      setMercadoPagoCheckoutDetails: jest.fn().mockImplementation(async (orderId, data) => ({ ...buildPayment({ orderId }), ...data })),
      // specs/0226 REQ-B1.
      setMercadoPagoPixDetails: jest.fn().mockImplementation(async (orderId, data) => ({ ...buildPayment({ orderId }), ...data })),
      setMercadoPagoPixReference: jest.fn().mockResolvedValue(undefined),
      clearMercadoPagoPixReference: jest.fn().mockResolvedValue(undefined),
      // specs/0101-integracao-asaas (fase 2).
      setAsaasCheckoutDetails: jest.fn().mockImplementation(async (orderId, data) => ({ ...buildPayment({ orderId }), ...data })),
      markAsRefunded: jest.fn().mockImplementation(async (orderId) => ({ ...buildPayment({ orderId }), status: 'estornado' })),
      // specs/0226 REQ-B13.
      markAsCancelledIfPending: jest.fn().mockResolvedValue(null),
      ...overrides.paymentRepository,
    };
    const couponRepository: Partial<ICouponRepository> = {
      findByCode: jest.fn().mockResolvedValue(null),
      incrementUsageIfWithinLimit: jest.fn().mockImplementation(async (id) => ({ ...buildCoupon({ id }), usageCount: 1 })),
      ...overrides.couponRepository,
    };
    // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16. Preço (25) bate com o
    // `unitPrice` default de `buildItem()` — achado de auditoria 2026-10-31, `resolveItemsLinkedProducts`
    // agora rejeita o pedido quando `unitPrice` não bate com o preço real do produto buscado aqui;
    // testes que mandam um `unitPrice`/produto diferente sobrescrevem este mock.
    const productRepository: Partial<IProductRepository> = {
      findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', name: 'Pizza', price: 25, additionalGroups: [] }),
      // Achado crítico de auditoria (2026-10-31) — "N+1 sequencial por item/adicional":
      // `StockReservationService.reserveOrderItems` agora busca produtos em lote
      // (`findManyByIds`), não mais um `findById` por item/adicional; mesmo produto default do
      // `findById` acima, pra não quebrar os testes que não se importam com estoque.
      findManyByIds: jest.fn().mockResolvedValue([{ id: 'p-1', restaurantId: 'r-1', name: 'Pizza', price: 25, additionalGroups: [] }]),
      decrementStock: jest.fn().mockResolvedValue(false),
      decrementStockIfAvailable: jest.fn().mockResolvedValue(false),
      restoreStock: jest.fn().mockResolvedValue(true),
      // specs/0187-kds-cozinha REQ-8/REQ-9 — usado por `GET /restaurants/me/kitchen/orders` e
      // `.../kitchen/stations`; default vazio, sobrescrito pelos testes que precisam de produtos.
      listByRestaurant: jest.fn().mockResolvedValue([]),
      ...overrides.productRepository,
    };
    const stockMovementRepository: Partial<IStockMovementRepository> = {
      findByOperationId: jest.fn().mockResolvedValue(null),
      findManyByOperationIds: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      updateReasonByOperationIds: jest.fn().mockResolvedValue(undefined),
      ...overrides.stockMovementRepository,
    };
    const customerRepository: Partial<ICustomerRepository> = {
      findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Ana', email: 'ana@exemplo.com', phone: '85984224877' }),
      // Achado de performance da auditoria pré-produção (31/10/2026) — `attachCustomers` agora
      // busca em lote (`$in`), não mais `findById` por id único; mock default alinhado ao
      // `findById` default acima (mesmo customer-1/Ana) pra não quebrar os testes que não se
      // importam com o cliente exibido.
      findManyByIds: jest.fn().mockResolvedValue([{ id: 'customer-1', name: 'Ana', email: 'ana@exemplo.com', phone: '85984224877' }]),
      ...overrides.customerRepository,
    };
    // specs/0137-papeis-garcom-motoboy REQ-6 — `RestaurantOperator` com papel `motoboy` (substitui
    // o antigo mock de `IMotoboyRepository` neste controller).
    const restaurantOperatorRepository: Partial<IRestaurantOperatorRepository> = {
      findById: jest.fn().mockResolvedValue({ id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'motoboy', isActive: true, createdAt: new Date() }),
      // Achado de performance da auditoria pré-produção (31/10/2026) — mesmo motivo do
      // `customerRepository` acima, pro motoboy resolvido em `attachCustomers`.
      findManyByIds: jest.fn().mockResolvedValue([{ id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'motoboy', isActive: true, createdAt: new Date() }]),
      ...overrides.restaurantOperatorRepository,
    };
    const tableRepository: Partial<IRestaurantTableRepository> = {
      releaseFromOrder: jest.fn().mockResolvedValue(true),
      ...overrides.tableRepository,
    };
    const rawMaterialRepository: Partial<IRawMaterialRepository> = {
      findById: jest.fn().mockResolvedValue(null),
      findManyByIds: jest.fn().mockResolvedValue([]),
      decrementStockIfAvailable: jest.fn().mockResolvedValue(false),
      incrementStock: jest.fn().mockResolvedValue({}),
      ...overrides.rawMaterialRepository,
    };
    // Pedido explícito do usuário (módulo `customer-blocking`).
    const blockedCustomerRepository: Partial<IBlockedCustomerRepository> = {
      isBlocked: jest.fn().mockResolvedValue(false),
      ...overrides.blockedCustomerRepository,
    };
    const customerBalanceRepository = overrides.customerBalanceRepository ?? buildFakeCustomerBalanceRepository();
    const customerBalanceService = new CustomerBalanceService(customerBalanceRepository);
    // specs/0091-integracao-fiscal-focusnfe REQ-2 — só o método usado pelo gatilho de "entregue".
    const fiscalEmissionService = overrides.fiscalEmissionService ?? {
      emitForOrder: jest.fn().mockResolvedValue(undefined),
      cancelDocument: jest.fn().mockResolvedValue(undefined),
    };
    // specs/0201-controle-integracoes-cnpj-plataforma — `undefined` por padrão (testes que não
    // tocam no assunto não precisam injetar; produção sempre injeta, ver main.ts).
    const platformConfigRepository = overrides.platformConfigRepository;
    // Pedido explícito do usuário (16/11/2026) — `undefined` por padrão, mesmo raciocínio de
    // `platformConfigRepository` acima (`cancelFiscalDocumentIfEmitted` já no-opa sem isso).
    const fiscalConfigRepository: Partial<IFiscalConfigRepository> | undefined = overrides.fiscalConfigRepository && {
      findByRestaurantId: jest.fn().mockResolvedValue(buildFiscalConfig()),
      ...overrides.fiscalConfigRepository,
    };
    const { application, routes } = buildFakeApplication();
    const controller = new OrdersController(
      orderRepository as IOrderRepository,
      restaurantRepository as IRestaurantRepository,
      restaurantOperatorMiddleware,
      whatsAppNotificationService,
      cashRegisterService,
      paymentRepository as IPaymentRepository,
      couponRepository as ICouponRepository,
      productRepository as IProductRepository,
      stockMovementRepository as IStockMovementRepository,
      customerRepository as ICustomerRepository,
      restaurantOperatorRepository as IRestaurantOperatorRepository,
      overrides.recomputeRestaurantBilling,
      tableRepository as IRestaurantTableRepository,
      rawMaterialRepository as IRawMaterialRepository,
      blockedCustomerRepository as IBlockedCustomerRepository,
      customerBalanceService,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fiscalEmissionService as any,
      platformConfigRepository,
      fiscalConfigRepository as IFiscalConfigRepository | undefined,
      overrides.menuCategoryRepository as IMenuCategoryRepository | undefined,
    );
    controller.initializeRoutes(application);
    return {
      controller,
      orderRepository,
      restaurantRepository,
      whatsAppNotificationService,
      cashRegisterService,
      paymentRepository,
      couponRepository,
      productRepository,
      stockMovementRepository,
      customerRepository,
      restaurantOperatorRepository,
      tableRepository,
      rawMaterialRepository,
      blockedCustomerRepository,
      customerBalanceRepository,
      fiscalEmissionService,
      fiscalConfigRepository,
      routes,
    };
  }

  it('AC-2: POST /orders cria o pedido com subtotal/taxa/total calculados no BFF (não confia no cliente)', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ items: [buildItem({ unitPrice: 25, quantity: 2 })] }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'customer-1', subtotal: 50, deliveryFee: 5, discount: 0, total: 55 }),
    );
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1', orderNumber: 1 }));
  });

  // specs/0249 S09 — o pedido criado pelo app marca a linha de log de sucesso (só ids/número/forma).
  it('S09: POST /orders marca a linha de log "pedido criado" com restaurante e pedido', async () => {
    const { routes } = setup();
    const req = { body: buildValidBody(), user: { uid: 'customer-1' } };

    await runAuthenticatedChain(routes['POST /orders'], req, { json: jest.fn() });

    expect(getSuccessLogMark(req)).toEqual(expect.objectContaining({ event: 'pedido criado', restaurantId: 'r-1', orderId: 'o-1', orderNumber: 1 }));
  });

  it('S09: POST /orders repetido (mesma chave de idempotência) não marca outra linha', async () => {
    const { orderRepository, routes } = setup();
    (orderRepository.findByIdempotencyKey as jest.Mock).mockResolvedValue(buildOrder());
    const req = { body: buildValidBody(), user: { uid: 'customer-1' } };

    await runAuthenticatedChain(routes['POST /orders'], req, { json: jest.fn() });

    expect(getSuccessLogMark(req)).toBeUndefined();
  });

  // Achado crítico da auditoria pré-produção (31/10/2026) — "preço do pedido nunca é revalidado
  // contra o catálogo real".
  describe('achado crítico de auditoria (2026-10-31): revalidação de preço contra o catálogo real', () => {
    it('QA B13: rejeita (409) produto desligado na retaguarda, sem criar o pedido', async () => {
      const { orderRepository, routes } = setup({
        productRepository: {
          findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', name: 'Marmita', price: 25, isAvailable: false, additionalGroups: [] }),
        },
      });

      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409, message: 'Marmita não está mais disponível. Remova do pedido para continuar.' });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('rejeita (400) quando unitPrice enviado não bate com o preço real do produto, sem criar o pedido', async () => {
      const { orderRepository, routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ items: [buildItem({ unitPrice: 1 })] }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('rejeita (400) quando productId não existe mais (produto apagado), sem criar o pedido', async () => {
      const { orderRepository, routes } = setup({ productRepository: { findById: jest.fn().mockResolvedValue(null) } });

      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('rejeita (400) quando productId é de outro restaurante (defesa contra cross-tenant), mesmo com unitPrice "correto"', async () => {
      const { orderRepository, routes } = setup({
        productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'outro-restaurante', price: 25, additionalGroups: [] }) },
      });

      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('soma o priceDelta real do adicional (catálogo) ao preço base — aceita unitPrice que inclui o adicional corretamente', async () => {
      const { orderRepository, routes } = setup({
        productRepository: {
          findById: jest.fn().mockResolvedValue({
            id: 'p-1',
            restaurantId: 'r-1',
            price: 25,
            additionalGroups: [
              {
                id: 'g-1',
                productId: 'p-1',
                name: 'Bebida',
                type: 'adicionar',
                required: true,
                minSelections: 1,
                maxSelections: 1,
                options: [{ id: 'o-1', groupId: 'g-1', name: 'Coca-Cola 1L', priceDelta: 8 }],
              },
            ],
          }),
        },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        {
          body: buildValidBody({
            items: [buildItem({ unitPrice: 33, selections: [{ groupName: 'Bebida', optionName: 'Coca-Cola 1L', priceDelta: 8 }] })],
          }),
          user: { uid: 'customer-1' },
        },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ subtotal: 33 }));
    });

    it('rejeita (400) quando o priceDelta do adicional mandado pelo client não bate com o real do catálogo, mesmo "batendo" com o unitPrice mandado', async () => {
      const { orderRepository, routes } = setup({
        productRepository: {
          findById: jest.fn().mockResolvedValue({
            id: 'p-1',
            restaurantId: 'r-1',
            price: 25,
            additionalGroups: [
              {
                id: 'g-1',
                productId: 'p-1',
                name: 'Bebida',
                type: 'adicionar',
                required: true,
                minSelections: 1,
                maxSelections: 1,
                options: [{ id: 'o-1', groupId: 'g-1', name: 'Coca-Cola 1L', priceDelta: 8 }],
              },
            ],
          }),
        },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          {
            // client manda priceDelta: 0 (de graça) na seleção — real no catálogo é 8; unitPrice
            // "25" bate com a seleção mentida, mas não com o preço real recalculado (33).
            body: buildValidBody({
              items: [buildItem({ unitPrice: 25, selections: [{ groupName: 'Bebida', optionName: 'Coca-Cola 1L', priceDelta: 0 }] })],
            }),
            user: { uid: 'customer-1' },
          },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('specs/0354: nome e adicionais do pedido vêm do catálogo', () => {
    const product = {
      id: 'p-1', restaurantId: 'r-1', name: 'Água 500ml', price: 25,
      additionalGroups: [
        {
          id: 'g-1', productId: 'p-1', name: 'Tamanho', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
          options: [{ id: 'o-1', groupId: 'g-1', name: 'Grande', priceDelta: 20 }],
        },
      ],
    };
    const post = (item: Record<string, unknown>) => {
      const built = setup({ productRepository: { findById: jest.fn().mockResolvedValue(product) } });
      const run = runAuthenticatedChain(
        built.routes['POST /orders'],
        { body: buildValidBody({ items: [buildItem(item)] }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );
      return { run, orderRepository: built.orderRepository };
    };

    it('AC-1/AC-2: ignora o nome e o valor do adicional enviados', async () => {
      const { run, orderRepository } = post({
        productName: 'pizza mais cara da loja', unitPrice: 45, selections: [{ groupName: 'Tamanho', optionName: 'Grande', priceDelta: 0 }],
      });
      await run;
      expect(orderRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [expect.objectContaining({ productName: 'Água 500ml', selections: [expect.objectContaining({ optionName: 'Grande', priceDelta: 20 })] })],
        }),
      );
    });

    it('AC-3: adicional obrigatório omitido é recusado (400), sem criar o pedido', async () => {
      const { run, orderRepository } = post({ unitPrice: 25 });
      await expect(run).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('Água 500ml: Escolha 1 opção em "Tamanho"') });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });
  });

  // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-3/AC-2.
  it('specs/0151 AC-2: forma de pagamento configurada em autoConfirmPaymentMethods faz o pedido nascer confirmado', async () => {
    const { orderRepository, whatsAppNotificationService, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: ['cash'] })) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ paymentMethod: 'cash' }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: 'confirmado' }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'confirmado' }));
    expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'o-1', status: 'confirmado' }));
  });

  it('specs/0151: forma de pagamento fora de autoConfirmPaymentMethods nasce aguardandoConfirmacao, sem mudança', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: ['pix'] })) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ paymentMethod: 'cash' }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: undefined }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'aguardandoConfirmacao' }));
  });

  it('specs/0151 AC-2 (Pix): Pix nunca nasce confirmado, mesmo com "pix" em autoConfirmPaymentMethods', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999', autoConfirmPaymentMethods: ['pix'] })) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: undefined }));
    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ status: 'aguardandoConfirmacao' }));
  });

  it('specs/0108 AC-9: replay da mesma chave devolve o pedido existente sem criar outro', async () => {
    const existing = buildOrder({ idempotencyKey: 'checkout-attempt-1' });
    const { orderRepository, routes } = setup({
      orderRepository: { findByIdempotencyKey: jest.fn().mockResolvedValue(existing) },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ idempotencyKey: 'checkout-attempt-1' }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.findByIdempotencyKey).toHaveBeenCalledWith('r-1', 'customer-1', 'checkout-attempt-1');
    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, existing);
  });

  it('specs/0108 AC-6: cancelar pedido devolve cada reserva congelada', async () => {
    const item = {
      ...buildItem(),
      stockReservations: [{ resourceType: 'product', resourceId: 'p-1', unitsPerItem: 1, quantity: 1, operationId: 'reserve-1' }],
    };
    const { productRepository, stockMovementRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ items: [item] })) },
    });

    await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

    expect(productRepository.restoreStock).toHaveBeenCalledWith('p-1', 1);
    expect(stockMovementRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'o-1', productId: 'p-1', type: 'entrada', quantity: 1, operationId: 'reserve-1:release',
    }));
  });

  it('specs/0108 AC-7: saldo insuficiente bloqueia checkout antes de criar pedido', async () => {
    const { orderRepository, productRepository, stockMovementRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ stockControlEnabled: true })) },
      productRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 1, additionalGroups: [] }),
        findManyByIds: jest.fn().mockResolvedValue([{ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 1, additionalGroups: [] }]),
        decrementStockIfAvailable: jest.fn().mockResolvedValue(false),
      },
    });

    await expect(runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ idempotencyKey: 'checkout-stock-1', items: [buildItem({ quantity: 2 })] }), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(productRepository.decrementStockIfAvailable).toHaveBeenCalledWith('p-1', 2);
    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(stockMovementRepository.create).not.toHaveBeenCalled();
  });

  it('specs/0108 AC-2: checkout reserva saldo e congela snapshot de quantidade no pedido', async () => {
    const { orderRepository, productRepository, stockMovementRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ stockControlEnabled: true })) },
      productRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 8, additionalGroups: [] }),
        findManyByIds: jest.fn().mockResolvedValue([{ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 8, additionalGroups: [] }]),
        decrementStockIfAvailable: jest.fn().mockResolvedValue(true),
      },
    });
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ idempotencyKey: 'checkout-reserve-1', items: [buildItem({ quantity: 2 })] }), user: { uid: 'customer-1' } },
      { json },
    );

    expect(productRepository.decrementStockIfAvailable).toHaveBeenCalledWith('p-1', 2);
    expect(stockMovementRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      orderId: expect.any(String), productId: 'p-1', type: 'saida', quantity: 2, operationId: expect.stringContaining('checkout-reserve-1'),
    }));
    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: 'checkout-reserve-1',
      items: [expect.objectContaining({ stockReservations: [expect.objectContaining({ resourceId: 'p-1', quantity: 2 })] })],
    }));
  });

  // specs/0249 S44 — depois do create (que gera o número), a saída passa a "Venda — Pedido #N".
  it('specs/0249 S44: checkout troca o motivo provisório da reserva por "Venda — Pedido #N"', async () => {
    const { stockMovementRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ stockControlEnabled: true })) },
      productRepository: {
        findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 8, additionalGroups: [] }),
        findManyByIds: jest.fn().mockResolvedValue([{ id: 'p-1', restaurantId: 'r-1', price: 25, tracksStock: true, stockQuantity: 8, additionalGroups: [] }]),
        decrementStockIfAvailable: jest.fn().mockResolvedValue(true),
      },
    });

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ idempotencyKey: 'checkout-label-1', items: [buildItem({ quantity: 2 })] }), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );

    const createdMovement = (stockMovementRepository.create as jest.Mock).mock.calls[0][0];
    expect(createdMovement.reason).toBe(`Reserva — pedido ${createdMovement.orderId}`);
    expect(stockMovementRepository.updateReasonByOperationIds).toHaveBeenCalledWith(
      'r-1',
      [createdMovement.operationId],
      `Reserva — pedido ${createdMovement.orderId}`,
      'Venda — Pedido #1',
    );
  });

  it('specs/0108 AC-6: cancelar pedido com reserva devolve o saldo registrado', async () => {
    const reservedItem = {
      ...buildItem(),
      stockReservations: [{ resourceType: 'product', resourceId: 'p-1', unitsPerItem: 1, quantity: 1, operationId: 'reserve-1' }],
    };
    const { productRepository, stockMovementRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ items: [reservedItem] })) },
    });

    await runAuthenticatedChain(
      routes['PATCH /orders/:id/cancel'],
      { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );

    expect(productRepository.restoreStock).toHaveBeenCalledWith('p-1', 1);
    expect(stockMovementRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      orderId: 'o-1', productId: 'p-1', type: 'entrada', quantity: 1, operationId: 'reserve-1:release',
    }));
  });

  // specs/0042 REQ-7 — restaurante bloqueado por inadimplência não aceita pedido novo, nem pela API direto.
  it('specs/0042: rejeita (403) pedido em restaurante bloqueado por inadimplência', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({
            billing: { referenceMonth: '2026-10', currentTier: 'pro', notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked', cycle: 'monthly' },
          }),
        ),
      },
    });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  // Nome e WhatsApp válido são obrigatórios no pedido (o restaurante precisa do WhatsApp pra confirmar).
  it('rejeita (400) pedido de cliente sem nome', async () => {
    const { orderRepository, routes } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: '  ', email: 'a@x.com', phone: '85984224877' }) },
    });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  it('rejeita (400) pedido de cliente sem WhatsApp válido', async () => {
    const { orderRepository, routes } = setup({
      customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Ana', email: 'a@x.com', phone: '119999' }) },
    });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  // Pedido explícito do usuário (módulo `customer-blocking`).
  it('rejeita (403) pedido de cliente com telefone bloqueado, quando o bloqueio está ligado', async () => {
    const { orderRepository, blockedCustomerRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: true })) },
      blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
    });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.create).not.toHaveBeenCalled();
    expect(blockedCustomerRepository.isBlocked).toHaveBeenCalledWith('r-1', '5585984224877');
  });

  it('permite pedido de cliente bloqueado se o bloqueio estiver desligado no restaurante', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: false })) },
      blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
    });

    await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() });

    expect(orderRepository.create).toHaveBeenCalled();
  });

  it('permite pedido de cliente não bloqueado, com o bloqueio ligado', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: true })) },
      blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(false) },
    });

    await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() });

    expect(orderRepository.create).toHaveBeenCalled();
  });

  // specs/0055-checkout-revalida-restaurante-aberto (reabre 0046/0033-REQ-7) — nunca confia só no
  // client achar que a loja está aberta (a tela de checkout pode ter aberto antes de fechar).
  it('AC-1 (specs/0055): POST /orders rejeita (409) quando o restaurante está fechado manualmente', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ isActive: false })) },
    });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  it('specs/0013 REQ-1: POST /orders dispara o recibo por WhatsApp (fire-and-forget) após criar o pedido', async () => {
    const { whatsAppNotificationService, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody(), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );
    // fire-and-forget: dá um tick pra Promise não aguardada resolver antes de checar a chamada.
    await Promise.resolve();

    expect(whatsAppNotificationService.sendOrderReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'o-1' }),
      undefined,
    );
  });

  it('specs/0013 REQ-4: falha no envio do recibo não impede a resposta 201 de POST /orders', async () => {
    const { whatsAppNotificationService, routes } = setup();
    (whatsAppNotificationService.sendOrderReceipt as jest.Mock).mockRejectedValue(new Error('sessão caiu'));
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody(), user: { uid: 'customer-1' } },
      { json },
    );
    await Promise.resolve();

    expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
  });

  it('Retirada (pickup): taxa de entrega é zero mesmo com Restaurant.deliveryFeeCents > 0', async () => {
    const { orderRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /orders'],
      {
        body: buildValidBody({ orderType: 'pickup', deliveryAddress: undefined }),
        user: { uid: 'customer-1' },
      },
      { json: jest.fn() },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ deliveryFee: 0, total: 25 }));
  });

  // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-1.
  it('deliveryFeeMode "free": taxa de entrega é zero mesmo com Restaurant.deliveryFeeCents > 0', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ deliveryFeeMode: 'free', deliveryFeeCents: 500 })) },
    });

    await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() });

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ deliveryFee: 0, total: 25 }));
  });

  // Taxa por bairro: quem define a taxa é a zona do bairro do endereço escolhido, nunca o valor fixo.
  it('taxa por bairro: cobra a taxa da zona do bairro informado', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({
            deliveryFeeMode: 'byNeighborhood',
            deliveryFeeCents: 5,
            deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Presidente Kennedy', feeCents: 800 }],
          }),
        ),
      },
    });

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ deliveryNeighborhood: 'presidente kennedy' }), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );

    // Zona de 800 centavos = R$ 8,00; subtotal 25 + taxa 8 = 33.
    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ deliveryFee: 8, total: 33 }));
  });

  // specs/0275 AC-1 — bairro fora da tabela cobra a "taxa dos demais bairros".
  it('specs/0275 AC-1: bairro fora da tabela usa a taxa dos demais bairros no pedido', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: {
        findById: jest.fn().mockResolvedValue(
          buildRestaurant({ deliveryFeeMode: 'byNeighborhood', deliveryFeeZones: [{ id: 'z-1', neighborhood: 'Centro', feeCents: 500 }], deliveryFeeOtherNeighborhoodsCents: 1200 }),
        ),
      },
    });

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ deliveryNeighborhood: 'Aldeota' }), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );

    // 1200 centavos = R$ 12,00; subtotal 25 + taxa 12 = 37.
    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ deliveryFee: 12, total: 37 }));
  });

  it('taxa por bairro: bairro sem zona cadastrada não fecha o pedido (400)', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ deliveryFeeMode: 'byNeighborhood', deliveryFeeZones: [] })) },
    });

    await expect(
      runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ deliveryNeighborhood: 'Aldeota' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  // specs/0083-modalidade-entrega-retirada-restaurante REQ-5/AC-4.
  it('specs/0083: rejeita (400) pedido de retirada num restaurante que só aceita entrega', async () => {
    const { orderRepository, routes } = setup({
      restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ orderTypes: ['delivery'] })) },
    });

    await expect(
      runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ orderType: 'pickup', deliveryAddress: undefined }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(orderRepository.create).not.toHaveBeenCalled();
  });

  it('rejeita Delivery sem deliveryAddress', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ deliveryAddress: undefined }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // Cartão é pago na maquina do estabelecimento: a operadora não é mais obrigatória.
  it('aceita Cartão de Crédito sem cardBrand (pagamento na maquina)', async () => {
    const { orderRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /orders'],
      { body: buildValidBody({ paymentMethod: 'creditCard' }), user: { uid: 'customer-1' } },
      { json: jest.fn() },
    );

    expect(orderRepository.create).toHaveBeenCalledTimes(1);
  });

  it('aceita Cartão de Crédito com cardBrand informado', async () => {
    const { orderRepository, routes } = setup();

    await runAuthenticatedChain(
      routes['POST /orders'],
      {
        body: buildValidBody({ paymentMethod: 'creditCard', cardBrand: 'Visa' }),
        user: { uid: 'customer-1' },
      },
      { json: jest.fn() },
    );

    expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ cardBrand: 'Visa' }));
  });

  // specs/0080-troco-pagamento-dinheiro-checkout
  describe('specs/0080-troco-pagamento-dinheiro-checkout', () => {
    it('AC-2: POST /orders com cashChangeFor preenchido repassa o valor pro repositório', async () => {
      const { orderRepository, routes } = setup();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'cash', cashChangeFor: '50' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ cashChangeFor: 50 }));
    });

    it('QA B14: rejeita (400) troco menor que o total, sem criar o pedido', async () => {
      const { orderRepository, routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ orderType: 'pickup', paymentMethod: 'cash', cashChangeFor: 10 }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('O valor para troco deve ser igual ou maior') });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-3: POST /orders sem cashChangeFor não envia o campo (não é obrigatório)', async () => {
      const { orderRepository, routes } = setup();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'cash' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ cashChangeFor: undefined }));
    });
  });

  it('lança 404 quando o restaurante não existe', async () => {
    const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(null) } });

    await expect(
      runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-1: GET /orders lista os pedidos do próprio cliente', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /orders'], { user: { uid: 'customer-1' } }, { json });

    expect(orderRepository.findManyByCustomer).toHaveBeenCalledWith('customer-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'o-1' })]);
  });

  // specs/0292-pedidos-do-cliente-por-restaurante.
  it('specs/0292 AC-1: GET /orders?restaurantId= lista só os pedidos do cliente naquele restaurante', async () => {
    const findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([buildOrder({ id: 'o-pizzaria' })]);
    const { orderRepository, routes } = setup({ orderRepository: { findManyByCustomerAndRestaurant } });
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /orders'], { user: { uid: 'customer-1' }, query: { restaurantId: 'r-1' } }, { json });

    expect(findManyByCustomerAndRestaurant).toHaveBeenCalledWith('customer-1', 'r-1');
    expect(orderRepository.findManyByCustomer).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'o-pizzaria' })]);
  });

  it('specs/0292 AC-2: sem restaurantId (versão antiga do app), lista todos como antes', async () => {
    const findManyByCustomerAndRestaurant = jest.fn();
    const { orderRepository, routes } = setup({ orderRepository: { findManyByCustomerAndRestaurant } });

    await runAuthenticatedChain(routes['GET /orders'], { user: { uid: 'customer-1' }, query: { restaurantId: ' ' } }, { json: jest.fn() });

    expect(orderRepository.findManyByCustomer).toHaveBeenCalledWith('customer-1');
    expect(findManyByCustomerAndRestaurant).not.toHaveBeenCalled();
  });

  it('AC-2: GET /orders/:id retorna o detalhe de um pedido do próprio cliente', async () => {
    const { routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'o-1' }));
  });

  it('GET /orders/:id lança 404 quando o pedido é de outro cliente', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['GET /orders/:id'],
        { params: { id: 'o-1' }, user: { uid: 'outro-customer' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0062-confirmar-pedido-whatsapp-restaurante REQ-5/REQ-6.
  describe('GET /orders/:id/whatsapp-confirmation-message', () => {
    it('AC-4: devolve o texto pronto e o telefone do restaurante', async () => {
      const { routes } = setup();
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['GET /orders/:id/whatsapp-confirmation-message'],
        { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(200, {
        text: expect.stringContaining('Pedido #1') as string,
        restaurantPhone: '11912345678',
      });
    });

    it('lança 404 quando notifyRestaurantOnNewOrder está desligado', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ notifyRestaurantOnNewOrder: false })) } });

      await expect(
        runAuthenticatedChain(
          routes['GET /orders/:id/whatsapp-confirmation-message'],
          { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('lança 404 quando o restaurante não tem telefone cadastrado', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ phone: undefined })) } });

      await expect(
        runAuthenticatedChain(
          routes['GET /orders/:id/whatsapp-confirmation-message'],
          { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('lança 404 quando o pedido é de outro cliente', async () => {
      const { routes } = setup();

      await expect(
        runAuthenticatedChain(
          routes['GET /orders/:id/whatsapp-confirmation-message'],
          { params: { id: 'o-1' }, user: { uid: 'outro-customer' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('usa o template customizado do restaurante quando presente, senão o default', async () => {
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ newOrderRestaurantWhatsAppTemplate: 'Pedido #{numeroPedido} confirmado, {nomeCliente}!' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['GET /orders/:id/whatsapp-confirmation-message'],
        { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(200, { text: 'Pedido #1 confirmado, Ana!', restaurantPhone: '11912345678' });
    });
  });

  it('AC-6: PATCH /orders/:id/cancel cancela um pedido aguardandoConfirmacao', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runAuthenticatedChain(
      routes['PATCH /orders/:id/cancel'],
      { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
      { json },
    );

    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'customer-1');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'cancelado' }));
  });

  it('AC-6: PATCH /orders/:id/cancel rejeita quando o pedido não está mais aguardandoConfirmacao', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado' })) },
    });

    await expect(
      runAuthenticatedChain(
        routes['PATCH /orders/:id/cancel'],
        { params: { id: 'o-1' }, user: { uid: 'customer-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  // specs/0361 REQ-14/REQ-15 — `transitionStatus` atômico: o fake só aceita a mudança se o status ainda é `from`
  // (mesmo filtro do `findOneAndUpdate` real).
  describe('specs/0361 REQ-14 — mudança de status atômica', () => {
    function atomicTransition(initial: ReturnType<typeof buildOrder>) {
      let current = initial;
      return jest.fn().mockImplementation(async (_id: string, from: OrderStatus, to: OrderStatus) => {
        await Promise.resolve();
        if (current.status !== from) return null;
        current = { ...current, status: to };
        return current;
      });
    }

    it('AC-11: 10 cancelamentos simultâneos → 1 sucesso, 9 respondem 409; o cashback volta uma vez', async () => {
      const order = buildOrder({ cashbackUsed: 5, status: 'aguardandoConfirmacao' });
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 0 });
      const { routes, whatsAppNotificationService } = setup({
        customerBalanceRepository,
        orderRepository: { findById: jest.fn().mockResolvedValue(order), transitionStatus: atomicTransition(order) },
      });

      const results = await Promise.allSettled(Array.from({ length: 10 }, () => runAuthenticatedChain(
        routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() },
      )));

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(rejected).toHaveLength(9);
      rejected.forEach((r) => expect(r.reason).toMatchObject({ statusCode: 409 }));
      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 5 });
      expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalledTimes(1);
    });

    it('AC-11: cancelamentos simultâneos pela loja → um vence, o outro 409 sem devolver cashback de novo', async () => {
      const order = buildOrder({ cashbackUsed: 5, status: 'confirmado' });
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 0 });
      const { routes } = setup({
        customerBalanceRepository,
        orderRepository: { findById: jest.fn().mockResolvedValue(order), transitionStatus: atomicTransition(order) },
      });

      const results = await Promise.allSettled([1, 2].map(() => runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'cliente desistiu' } },
        { json: jest.fn() },
      )));

      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 5 });
    });

    it('AC-12: dois "entregue" simultâneos → um lançamento no caixa, o outro 409', async () => {
      const order = buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'cash' });
      const { routes, cashRegisterService } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(order), transitionStatus: atomicTransition(order) },
      });

      const results = await Promise.allSettled([1, 2].map(() => runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json: jest.fn() },
      )));

      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409 });
      expect(cashRegisterService.addAutomaticEntry).toHaveBeenCalledTimes(1);
    });
  });

  it('PATCH /orders/:id/cancel lança 404 quando o pedido é de outro cliente', async () => {
    const { routes } = setup();

    await expect(
      runAuthenticatedChain(
        routes['PATCH /orders/:id/cancel'],
        { params: { id: 'o-1' }, user: { uid: 'outro-customer' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-8: GET /orders/track/:token é público e devolve só o necessário pra tela', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runPublicChain(routes['GET /orders/track/:token'], { params: { token: 'token-1' } }, { json });

    expect(orderRepository.findByTrackingToken).toHaveBeenCalledWith('token-1');
    const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
    expect(payload).toMatchObject({ orderNumber: 1, status: 'aguardandoConfirmacao' });
    expect(payload).not.toHaveProperty('customerId');
    expect(payload).not.toHaveProperty('restaurantId');
    expect(payload).not.toHaveProperty('deliveryAddress');
  });

  // Pedido explícito do usuário (follow-up) — a página pública de acompanhamento passa a mostrar
  // a observação do pedido (não identifica o cliente, diferente de `deliveryAddress`/`customerId`).
  it('GET /orders/track/:token inclui a observação do pedido (notes)', async () => {
    const { routes } = setup({ orderRepository: { findByTrackingToken: jest.fn().mockResolvedValue(buildOrder({ notes: 'Sem cebola' })) } });
    const json = jest.fn();

    await runPublicChain(routes['GET /orders/track/:token'], { params: { token: 'token-1' } }, { json });

    const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
    expect(payload).toMatchObject({ notes: 'Sem cebola' });
  });

  it('GET /orders/track/:token lança 404 quando o token não existe', async () => {
    const { routes } = setup({ orderRepository: { findByTrackingToken: jest.fn().mockResolvedValue(null) } });

    await expect(
      runPublicChain(routes['GET /orders/track/:token'], { params: { token: 'inexistente' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // specs/0175-cobranca-assinatura-asaas REQ-25/REQ-30 — "acompanhamento de pedidos existentes"
  // por link direto nunca expõe dado do pedido pra um restaurante bloqueado por inadimplência.
  it('GET /orders/track/:token: restaurante bloqueado devolve { blocked: true }, nunca o pedido', async () => {
    const billing = { referenceMonth: '2026-10', currentTier: 'pro' as const, notified75Percent: false, notifiedTierUpgrade: false, status: 'blocked' as const, cycle: 'monthly' as const };
    const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ billing })) } });
    const json = jest.fn();

    await runPublicChain(routes['GET /orders/track/:token'], { params: { token: 'token-1' } }, { json });

    expect(json).toHaveBeenCalledWith(200, { blocked: true });
  });

  // specs/0329 REQ-2 — detalhe de um pedido da loja (botão "Detalhes" do Movimento de caixa).
  it('specs/0329 AC-2: GET /restaurants/me/orders/:id devolve o pedido da loja com cliente e pagamento', async () => {
    const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ id: 'o-9', restaurantId: 'r-1', deliveryFee: 18 })) } });
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/orders/:id'], { restaurantId: 'r-1', params: { id: 'o-9' } }, { json });

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'o-9', deliveryFee: 18 }));
  });

  it('specs/0329 AC-2: GET /restaurants/me/orders/:id de outra loja ou inexistente devolve 404', async () => {
    const other = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ id: 'o-x', restaurantId: 'r-outra' })) } });
    await expect(
      runOperatorChain(other.routes['GET /restaurants/me/orders/:id'], { restaurantId: 'r-1', params: { id: 'o-x' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });

    const missing = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(null) } });
    await expect(
      runOperatorChain(missing.routes['GET /restaurants/me/orders/:id'], { restaurantId: 'r-1', params: { id: 'nada' } }, { json: jest.fn() }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-1: GET /restaurants/me/orders lista os pedidos em andamento do restaurante do operador (token, não da rota)', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

    expect(orderRepository.findActiveByRestaurant).toHaveBeenCalledWith('r-1');
    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'o-1' })]);
  });

  // specs/0156-filtro-idade-impressao-automatica REQ-3.
  it('specs/0156 AC-4: GET /restaurants/me/orders inclui autoPrintMissed certo por pedido', async () => {
    const tooOld = new Date(Date.now() - 10 * 60_000).toISOString();
    const confirmedAt = (changedAt: string) => ({ status: 'confirmado', changedAt });
    const orders = [
      buildOrder({ id: 'o-missed', status: 'confirmado', statusHistory: [confirmedAt(tooOld)] }),
      buildOrder({ id: 'o-fresh', status: 'confirmado', statusHistory: [confirmedAt(new Date().toISOString())] }),
      // specs/0164 — pedido velho mas ainda não confirmado não é "perdido": ainda nem era elegível.
      buildOrder({ id: 'o-unconfirmed', createdAt: tooOld }),
      buildOrder({ id: 'o-already-printed', status: 'confirmado', statusHistory: [confirmedAt(tooOld)], autoPrintStatus: 'printed' }),
      buildOrder({ id: 'o-cancelled', status: 'cancelado', statusHistory: [confirmedAt(tooOld)] }),
    ];
    const { routes } = setup({ orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue(orders) } });
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

    expect(json).toHaveBeenCalledWith(200, [
      expect.objectContaining({ id: 'o-missed', autoPrintMissed: true }),
      expect.objectContaining({ id: 'o-fresh', autoPrintMissed: false }),
      expect.objectContaining({ id: 'o-unconfirmed', autoPrintMissed: false }),
      expect.objectContaining({ id: 'o-already-printed', autoPrintMissed: false }),
      expect.objectContaining({ id: 'o-cancelled', autoPrintMissed: false }),
    ]);
  });

  it('specs/0066 AC-4: GET /restaurants/me/orders inclui customer { name, phone } de cada pedido', async () => {
    const { routes } = setup({
      customerRepository: { findManyByIds: jest.fn().mockResolvedValue([{ id: 'customer-1', name: 'Michelle', email: 'm@exemplo.com', phone: '85984224877' }]) },
    });
    const json = jest.fn();

    await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

    expect(json).toHaveBeenCalledWith(200, [
      expect.objectContaining({ id: 'o-1', customer: { name: 'Michelle', phone: '85984224877' } }),
    ]);
  });

  it.each([
    { restaurantId: 'r-1', expectedWhatsapp: '5585999999999' },
    { restaurantId: 'other-restaurant', expectedWhatsapp: undefined },
  ])('0176: contato de motoboy inativo respeita isolamento de restaurante ($restaurantId)', async ({ restaurantId, expectedWhatsapp }) => {
    const order = buildOrder({ deliveryMotoboy: { id: 'm-1', name: 'Carlos' } });
    const { routes } = setup({
      orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([order]) },
      restaurantOperatorRepository: {
        findManyByIds: jest.fn().mockResolvedValue([{ id: 'm-1', restaurantId, isActive: false, whatsapp: '5585999999999' }]),
      },
    });
    const json = jest.fn();
    await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });
    expect(json.mock.calls[0][1][0].deliveryMotoboy.whatsapp).toBe(expectedWhatsapp);
    expect(json.mock.calls[0][1][0].customer.document).toBeUndefined();
  });

  it('0176: cliente e acompanhamento público não recebem contato do motoboy nem documento', async () => {
    const order = buildOrder({ deliveryMotoboy: { id: 'm-1', name: 'Carlos' } });
    const { routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(order), findByTrackingToken: jest.fn().mockResolvedValue(order) },
      customerRepository: { findById: jest.fn().mockResolvedValue({ name: 'Ana', document: '52998224725' }) },
      restaurantOperatorRepository: { findById: jest.fn().mockResolvedValue({ id: 'm-1', restaurantId: 'r-1', whatsapp: '5585999999999' }) },
    });
    const json = jest.fn();
    await runAuthenticatedChain(routes['GET /orders/:id'], { user: { uid: 'customer-1' }, params: { id: 'o-1' } }, { json });
    expect(json.mock.calls[0][1].deliveryMotoboy.whatsapp).toBeUndefined();
    expect(json.mock.calls[0][1].document).toBeUndefined();
    json.mockClear();
    await runPublicChain(routes['GET /orders/track/:token'], { params: { token: 'token-1' } }, { json });
    expect(json.mock.calls[0][1].deliveryMotoboy).toBeUndefined();
    expect(json.mock.calls[0][1].document).toBeUndefined();
  });

  it('specs/0126 AC-1: GET /restaurants/me/orders/map retorna todos os status no intervalo do restaurante', async () => {
    const orders = [buildOrder({ id: 'o-delivered', status: 'entregue' }), buildOrder({ id: 'o-cancelled', status: 'cancelado' })];
    const { orderRepository, routes } = setup({ orderRepository: { findByRestaurantBetween: jest.fn().mockResolvedValue(orders) } });
    const json = jest.fn();
    const from = '2026-10-10T07:00:00.000Z';
    const to = '2026-10-11T07:00:00.000Z';

    await runOperatorChain(
      routes['GET /restaurants/me/orders/map'],
      { restaurantId: 'r-1', query: { from, to } },
      { json },
    );

    expect(orderRepository.findByRestaurantBetween).toHaveBeenCalledWith('r-1', new Date(from), new Date(to));
    expect(json).toHaveBeenCalledWith(200, expect.arrayContaining([
      expect.objectContaining({ id: 'o-delivered', status: 'entregue', autoPrintMissed: false }),
      expect.objectContaining({ id: 'o-cancelled', status: 'cancelado', autoPrintMissed: false }),
    ]));
  });

  // specs/0156-filtro-idade-impressao-automatica REQ-3.
  it('specs/0156 AC-4: GET /restaurants/me/orders/map inclui autoPrintMissed: true num pedido velho e nunca impresso', async () => {
    const tooOld = new Date(Date.now() - 10 * 60_000).toISOString();
    const orders = [buildOrder({ id: 'o-missed', status: 'confirmado', statusHistory: [{ status: 'confirmado', changedAt: tooOld }] })];
    const { routes } = setup({ orderRepository: { findByRestaurantBetween: jest.fn().mockResolvedValue(orders) } });
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/orders/map'],
      { restaurantId: 'r-1', query: { from: '2026-10-10T07:00:00.000Z', to: '2026-10-11T07:00:00.000Z' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ id: 'o-missed', autoPrintMissed: true })]);
  });

  it('specs/0126: GET /restaurants/me/orders/map rejeita intervalo inválido', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(
        routes['GET /restaurants/me/orders/map'],
        { restaurantId: 'r-1', query: { from: 'hoje', to: 'amanhã' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  // specs/0198-rastreamento-motoboy-tempo-real REQ-3/REQ-5.
  describe('GET /restaurants/me/orders/motoboy-locations', () => {
    it('devolve só motoboys com pedido saiuParaEntrega E lastLocation conhecida', async () => {
      const motoboyWithLocation = {
        id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'motoboy' as const, isActive: true, createdAt: new Date(),
        lastLocation: { lat: -23.55, lng: -46.63, updatedAt: new Date('2026-11-04T12:00:00.000Z') },
      };
      const motoboyWithoutLocation = {
        id: 'm-2', restaurantId: 'r-1', email: 'joao@exemplo.com', role: 'motoboy' as const, isActive: true, createdAt: new Date(),
      };
      const { orderRepository, routes } = setup({
        orderRepository: { findDistinctMotoboyIdsByStatus: jest.fn().mockResolvedValue(['m-1', 'm-2']) },
        restaurantOperatorRepository: { findManyByIds: jest.fn().mockResolvedValue([motoboyWithLocation, motoboyWithoutLocation]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders/motoboy-locations'], { restaurantId: 'r-1' }, { json });

      expect(orderRepository.findDistinctMotoboyIdsByStatus).toHaveBeenCalledWith('r-1', 'saiuParaEntrega');
      expect(json).toHaveBeenCalledWith(200, [
        { motoboyId: 'm-1', name: 'carlos@exemplo.com', lat: -23.55, lng: -46.63, updatedAt: motoboyWithLocation.lastLocation.updatedAt },
      ]);
    });

    it('usa o nome cadastrado quando houver, em vez do e-mail', async () => {
      const motoboy = {
        id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', name: 'Carlos', role: 'motoboy' as const, isActive: true, createdAt: new Date(),
        lastLocation: { lat: -23.55, lng: -46.63, updatedAt: new Date() },
      };
      const { routes } = setup({
        orderRepository: { findDistinctMotoboyIdsByStatus: jest.fn().mockResolvedValue(['m-1']) },
        restaurantOperatorRepository: { findManyByIds: jest.fn().mockResolvedValue([motoboy]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders/motoboy-locations'], { restaurantId: 'r-1' }, { json });

      expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ name: 'Carlos' })]);
    });

    it('bloqueia papéis fora de dono/gerente/financeiro (403) — mesma guarda de /orders/map', async () => {
      const { routes } = setup();

      await expect(
        routes['GET /restaurants/me/orders/motoboy-locations'][2]({ operatorRole: 'garcom', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  it('specs/0137 AC-6: atribui snapshot de operador motoboy ativo ao pedido de entrega em preparo (email como nome, sem campo name em RestaurantOperator)', async () => {
    const motoboyOperator = { id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'motoboy' as const, isActive: true, createdAt: new Date() };
    const { orderRepository, restaurantOperatorRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
      restaurantOperatorRepository: { findById: jest.fn().mockResolvedValue(motoboyOperator) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/delivery-motoboy'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { motoboyId: 'm-1' } },
      { json },
    );

    expect(restaurantOperatorRepository.findById).toHaveBeenCalledWith('m-1');
    expect(orderRepository.assignDeliveryMotoboy).toHaveBeenCalledWith('o-1', { id: 'm-1', name: 'carlos@exemplo.com' });
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ deliveryMotoboy: { id: 'm-1', name: 'carlos@exemplo.com' } }));
  });

  it.each([
    ['inativo', { id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'motoboy' as const, isActive: false, createdAt: new Date() }],
    ['de outro restaurante', { id: 'm-1', restaurantId: 'r-2', email: 'carlos@exemplo.com', role: 'motoboy' as const, isActive: true, createdAt: new Date() }],
    ['com papel diferente de motoboy', { id: 'm-1', restaurantId: 'r-1', email: 'carlos@exemplo.com', role: 'gerente' as const, isActive: true, createdAt: new Date() }],
  ])('specs/0137 AC-6: rejeita operador motoboy %s', async (_description, operator) => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
      restaurantOperatorRepository: { findById: jest.fn().mockResolvedValue(operator) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/delivery-motoboy'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { motoboyId: 'm-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(orderRepository.assignDeliveryMotoboy).not.toHaveBeenCalled();
  });

  it('specs/0125 AC-4: limpar a atribuição não exige motoboy nem muda o status', async () => {
    const { orderRepository, restaurantOperatorRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/delivery-motoboy'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { motoboyId: null } },
      { json: jest.fn() },
    );

    expect(restaurantOperatorRepository.findById).not.toHaveBeenCalled();
    expect(orderRepository.assignDeliveryMotoboy).toHaveBeenCalledWith('o-1', undefined);
  });

  it.each([
    ['fora de preparo', { status: 'confirmado' }],
    ['de retirada', { status: 'emPreparo', orderType: 'pickup' }],
  ])('specs/0125: não permite atribuir motoboy a pedido %s', async (_description, orderOverrides) => {
    const { orderRepository, restaurantOperatorRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder(orderOverrides)) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/delivery-motoboy'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { motoboyId: 'm-1' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(restaurantOperatorRepository.findById).not.toHaveBeenCalled();
    expect(orderRepository.assignDeliveryMotoboy).not.toHaveBeenCalled();
  });

  it('specs/0137 AC-3: GET /restaurants/me/orders/my-deliveries filtra pelas entregas do motoboy logado', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/orders/my-deliveries'],
      { restaurantId: 'r-1', operatorRole: 'motoboy', operatorId: 'op-motoboy-1' },
      { json },
    );

    expect(orderRepository.findActiveByRestaurantAndMotoboy).toHaveBeenCalledWith('r-1', 'op-motoboy-1');
    expect(json).toHaveBeenCalledWith(200, expect.any(Array));
  });

  it('specs/0137 AC-3: motoboy marca pedido próprio como entregue via PATCH /status', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', deliveryMotoboy: { id: 'op-motoboy-1', name: 'carlos@exemplo.com' } })) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', operatorRole: 'motoboy', operatorId: 'op-motoboy-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json },
    );

    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'entregue', 'r-1');
    expect(json).toHaveBeenCalledWith(200, expect.anything());
  });

  it('specs/0137 REQ-4: motoboy não pode alterar status de pedido atribuído a outro motoboy (403)', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', deliveryMotoboy: { id: 'outro-motoboy', name: 'outro@exemplo.com' } })) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', operatorRole: 'motoboy', operatorId: 'op-motoboy-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it('specs/0137 REQ-3: motoboy não pode mudar status pra algo diferente de entregue, mesmo no próprio pedido (403)', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', deliveryMotoboy: { id: 'op-motoboy-1', name: 'carlos@exemplo.com' } })) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', operatorRole: 'motoboy', operatorId: 'op-motoboy-1', params: { id: 'o-1' }, body: { status: 'cancelado' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it('AC-2: PATCH /restaurants/me/orders/:id/status avança um passo (aguardandoConfirmacao -> confirmado)', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json },
    );

    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'confirmado', 'r-1');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'confirmado' }));
  });

  describe('specs/0090-integracao-ifood REQ-5/REQ-6 — confirmar/cancelar propaga pra API do iFood', () => {
    const MockedIFoodAuthService = IFoodAuthService as jest.MockedClass<typeof IFoodAuthService>;
    const MockedIFoodClient = IFoodClient as jest.MockedClass<typeof IFoodClient>;

    beforeEach(() => {
      MockedIFoodAuthService.mockClear();
      MockedIFoodClient.mockClear();
      MockedIFoodAuthService.prototype.getAccessToken = jest.fn().mockResolvedValue('token-1');
      MockedIFoodClient.prototype.confirmOrder = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.requestCancellation = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.getCancellationReasons = jest.fn().mockResolvedValue([{ code: '503', description: 'Item indisponível/desatualizado' }]);
    });

    it('AC-3: confirmar um pedido de origem iFood chama IFoodClient.confirmOrder', async () => {
      const { restaurantRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedIFoodAuthService.prototype.getAccessToken).toHaveBeenCalledWith('client-1', 'secret-1');
      expect(MockedIFoodClient.prototype.confirmOrder).toHaveBeenCalledWith('token-1', 'o-1');
      expect(restaurantRepository.findById).toHaveBeenCalled();
    });

    it('specs/0236 AC-1: restaurante só com Merchant ID confirma no iFood com as credenciais da plataforma', async () => {
      const original = { ...environment.ifood };
      Object.assign(environment.ifood, { clientId: 'platform-id', clientSecret: 'platform-secret' });
      try {
        const { routes } = setup({
          orderRepository: {
            findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood' })),
            transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })),
          },
          restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1' })) },
        });

        await runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/status'],
          { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
          { json: jest.fn() },
        );

        expect(MockedIFoodAuthService.prototype.getAccessToken).toHaveBeenCalledWith('platform-id', 'platform-secret');
        expect(MockedIFoodClient.prototype.confirmOrder).toHaveBeenCalledWith('token-1', 'o-1');
      } finally {
        Object.assign(environment.ifood, original);
      }
    });

    it('confirmar um pedido de origem própria (sem source) NÃO chama o iFood', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedIFoodClient.prototype.confirmOrder).not.toHaveBeenCalled();
    });

    it('AC-3: cancelar um pedido de origem iFood chama IFoodClient.requestCancellation com o motivo', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'cancelado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Produto em falta', ifoodCancellationCode: '503' } },
        { json: jest.fn() },
      );

      expect(MockedIFoodClient.prototype.requestCancellation).toHaveBeenCalledWith('token-1', 'o-1', 'Produto em falta', '503');
    });

    // specs/0090 T017 — sem o código do motivo o iFood recusa (400); o cancelamento fica só local.
    it('specs/0090 T017: cancelar pedido do iFood sem código de motivo cancela só local, sem chamar o iFood', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { orderRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'cancelado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Produto em falta' } },
        { json: jest.fn() },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'Produto em falta');
      expect(MockedIFoodClient.prototype.requestCancellation).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('specs/0090 T017: GET .../ifood-cancellation-reasons devolve os motivos do iFood para o pedido', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders/:id/ifood-cancellation-reasons'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json });

      expect(MockedIFoodClient.prototype.getCancellationReasons).toHaveBeenCalledWith('token-1', 'o-1');
      expect(json).toHaveBeenCalledWith(200, { reasons: [{ code: '503', description: 'Item indisponível/desatualizado' }] });
    });

    it('specs/0090 T017: GET .../ifood-cancellation-reasons de pedido que não é do iFood responde 400', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });

      await expect(
        runOperatorChain(routes['GET /restaurants/me/orders/:id/ifood-cancellation-reasons'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toThrow('Pedido não é do iFood');
    });

    it('specs/0090 T017: falha do iFood ao listar motivos responde 503 com mensagem clara', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedIFoodClient.prototype.getCancellationReasons = jest.fn().mockRejectedValue(new Error('iFood fora do ar'));
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });

      await expect(
        runOperatorChain(routes['GET /restaurants/me/orders/:id/ifood-cancellation-reasons'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toThrow('Não foi possível carregar os motivos do iFood');
      errorSpy.mockRestore();
    });

    it('falha ao confirmar no iFood não impede a confirmação local (erro só logado)', async () => {
      MockedIFoodClient.prototype.confirmOrder = jest.fn().mockRejectedValue(new Error('iFood fora do ar'));
      const { orderRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'confirmado' }));
    });
  });

  describe('specs/0122-integracao-99food REQ-5 — confirmar/cancelar propaga pra API do 99Food', () => {
    const MockedNinetyNineFoodAuthService = NinetyNineFoodAuthService as jest.MockedClass<typeof NinetyNineFoodAuthService>;
    const MockedNinetyNineFoodClient = NinetyNineFoodClient as jest.MockedClass<typeof NinetyNineFoodClient>;

    beforeEach(() => {
      MockedNinetyNineFoodAuthService.mockClear();
      MockedNinetyNineFoodClient.mockClear();
      MockedNinetyNineFoodAuthService.prototype.ensureFreshAuthToken = jest.fn().mockResolvedValue({ authToken: 'token-1' });
      MockedNinetyNineFoodClient.prototype.confirmOrder = jest.fn().mockResolvedValue(undefined);
      MockedNinetyNineFoodClient.prototype.cancelOrder = jest.fn().mockResolvedValue(undefined);
    });

    it('confirmar um pedido de origem 99Food chama NinetyNineFoodClient.confirmOrder com ninetyNineFoodOrderId (nunca order.id)', async () => {
      const { restaurantRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAppShopId: 'shop-1', ninetyNineFoodAuthToken: 'token-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedNinetyNineFoodClient.prototype.confirmOrder).toHaveBeenCalledWith('token-1', '5764656197621845665');
      expect(restaurantRepository.findById).toHaveBeenCalled();
    });

    it('confirmar um pedido de origem própria (sem source) NÃO chama o 99Food', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedNinetyNineFoodClient.prototype.confirmOrder).not.toHaveBeenCalled();
    });

    it('cancelar um pedido de origem 99Food chama NinetyNineFoodClient.cancelOrder com reason_id 1080 e o motivo', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665', status: 'cancelado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAppShopId: 'shop-1', ninetyNineFoodAuthToken: 'token-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Produto em falta' } },
        { json: jest.fn() },
      );

      expect(MockedNinetyNineFoodClient.prototype.cancelOrder).toHaveBeenCalledWith('token-1', '5764656197621845665', 1080, 'Produto em falta');
    });

    it('falha ao confirmar no 99Food não impede a confirmação local (erro só logado)', async () => {
      MockedNinetyNineFoodClient.prototype.confirmOrder = jest.fn().mockRejectedValue(new Error('99Food fora do ar'));
      const { orderRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: '99food', ninetyNineFoodOrderId: '5764656197621845665', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ ninetyNineFoodAppShopId: 'shop-1', ninetyNineFoodAuthToken: 'token-0' })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'confirmado' }));
    });
  });

  describe('specs/0308-integracao-rappi REQ-6/REQ-7/REQ-8 — aceitar/recusar/avisar pronto na Rappi', () => {
    const MockedRappiAuthService = RappiAuthService as jest.MockedClass<typeof RappiAuthService>;
    const MockedRappiClient = RappiClient as unknown as jest.Mock;
    let rappiClient: { takeOrder: jest.Mock; rejectOrder: jest.Mock; readyForPickup: jest.Mock };

    beforeEach(() => {
      rappiClient = {
        takeOrder: jest.fn().mockResolvedValue(undefined),
        rejectOrder: jest.fn().mockResolvedValue(undefined),
        readyForPickup: jest.fn().mockResolvedValue(undefined),
      };
      MockedRappiClient.mockImplementation(() => rappiClient);
      MockedRappiAuthService.prototype.isConfigured = jest.fn().mockReturnValue(true);
      MockedRappiAuthService.prototype.withToken = jest.fn((call: (token: string) => Promise<unknown>) => call('tok')) as never;
    });

    const rappiOrder = (overrides: Record<string, unknown> = {}) =>
      buildOrder({ source: 'rappi', rappiOrderId: '392625', rappiStoreId: '900', ...overrides } as never);

    it('AC-5: confirmar um pedido Rappi chama take com o rappiOrderId (nunca order.id)', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(rappiOrder()),
          transitionStatus: jest.fn().mockResolvedValue(rappiOrder({ status: 'confirmado' })),
        },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } }, { json: jest.fn() });

      expect(rappiClient.takeOrder).toHaveBeenCalledWith('tok', '392625');
    });

    it('take com erro passageiro tenta de novo; 400 (transição inválida) não repete', async () => {
      const { routes, controller } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(rappiOrder()),
          transitionStatus: jest.fn().mockResolvedValue(rappiOrder({ status: 'confirmado' })),
        },
      });
      controller.rappiRetryDelayMs = 0;
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      rappiClient.takeOrder.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(undefined);

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } }, { json: jest.fn() });
      expect(rappiClient.takeOrder).toHaveBeenCalledTimes(2);

      rappiClient.takeOrder.mockReset().mockRejectedValue(new RappiInvalidTransitionError(400, 'expirado'));
      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } }, { json: jest.fn() });
      expect(rappiClient.takeOrder).toHaveBeenCalledTimes(1);
    });

    it('AC-6: cancelar pedido Rappi não aceito exige o motivo da Rappi e chama reject com o tipo', async () => {
      const { routes, orderRepository } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(rappiOrder({ status: 'aguardandoConfirmacao' })),
          transitionStatus: jest.fn().mockResolvedValue(rappiOrder({ status: 'cancelado' })),
        },
      });

      await expect(
        runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Sem estoque' } }, { json: jest.fn() }),
      ).rejects.toThrow('Escolha o motivo da recusa aceito pela Rappi.');
      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();

      const json = jest.fn();
      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Sem estoque', rappiCancelType: 'ITEM_OUT_OF_STOCK' } },
        { json },
      );
      expect(rappiClient.rejectOrder).toHaveBeenCalledWith('tok', '392625', 'ITEM_OUT_OF_STOCK', 'Sem estoque');
      expect(json).toHaveBeenCalledWith(200, expect.not.objectContaining({ rappiWarning: expect.anything() }));
    });

    it('AC-6: pedido Rappi já aceito cancela só local e devolve o aviso cancel-after-take', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(rappiOrder({ status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(rappiOrder({ status: 'cancelado' })),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } }, { json });

      expect(rappiClient.rejectOrder).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'cancelado', rappiWarning: 'cancel-after-take' }));
    });

    it('AC-7: marcar pronto chama ready-for-pickup uma vez; com a marca já gravada não chama de novo', async () => {
      const markRappiReadyNotified = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(rappiOrder({ status: 'emPreparo' })),
          transitionStatus: jest.fn().mockResolvedValue(rappiOrder({ status: 'saiuParaEntrega' })),
          markRappiReadyNotified,
        },
      });

      for (let i = 0; i < 2; i++) {
        await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } }, { json: jest.fn() });
      }

      expect(markRappiReadyNotified).toHaveBeenCalledTimes(2);
      expect(rappiClient.readyForPickup).toHaveBeenCalledTimes(1);
      expect(rappiClient.readyForPickup).toHaveBeenCalledWith('tok', '392625');
    });

    it('pedido de outra origem não chama a Rappi', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });
      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } }, { json: jest.fn() });
      expect(rappiClient.takeOrder).not.toHaveBeenCalled();
    });
  });

  describe('specs/0212-integracao-keeta REQ-5/REQ-8 — confirmar/cancelar/marcar pronto propaga pra API da Keeta', () => {
    const MockedKeetaAuthService = KeetaAuthService as jest.MockedClass<typeof KeetaAuthService>;
    const MockedKeetaClient = KeetaClient as jest.MockedClass<typeof KeetaClient>;

    beforeEach(() => {
      MockedKeetaAuthService.mockClear();
      MockedKeetaClient.mockClear();
      MockedKeetaAuthService.prototype.ensureFreshAccessToken = jest.fn().mockResolvedValue({ accessToken: 'tok-1' });
      MockedKeetaClient.prototype.confirmOrder = jest.fn().mockResolvedValue(undefined);
      MockedKeetaClient.prototype.cancelOrder = jest.fn().mockResolvedValue(undefined);
      MockedKeetaClient.prototype.markReadyForPickup = jest.fn().mockResolvedValue(undefined);
    });

    it('confirmar um pedido de origem Keeta chama KeetaClient.confirmOrder com keetaOrderViewId (nunca order.id)', async () => {
      const { restaurantRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ keetaShopId: 'shop-1', keetaAccessToken: 'tok-0', keetaRefreshToken: 'ref-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedKeetaClient.prototype.confirmOrder).toHaveBeenCalledWith('tok-1', 'shop-1', '756823555555859');
      expect(restaurantRepository.findById).toHaveBeenCalled();
    });

    it('confirmar um pedido de origem própria (sem source) NÃO chama a Keeta', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: undefined })) } });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      );

      expect(MockedKeetaClient.prototype.confirmOrder).not.toHaveBeenCalled();
    });

    it('cancelar um pedido de origem Keeta chama KeetaClient.cancelOrder com cancelCode 500000 e o motivo', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', status: 'cancelado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ keetaShopId: 'shop-1', keetaAccessToken: 'tok-0', keetaRefreshToken: 'ref-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Produto em falta' } },
        { json: jest.fn() },
      );

      expect(MockedKeetaClient.prototype.cancelOrder).toHaveBeenCalledWith('tok-1', 'shop-1', '756823555555859', '500000', 'Produto em falta');
    });

    it('AC-6: marcar "saiuParaEntrega" (pronto pra retirada) num pedido pickup de origem Keeta chama KeetaClient.markReadyForPickup', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', orderType: 'pickup', status: 'emPreparo' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', orderType: 'pickup', status: 'saiuParaEntrega' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ keetaShopId: 'shop-1', keetaAccessToken: 'tok-0', keetaRefreshToken: 'ref-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } },
        { json: jest.fn() },
      );

      expect(MockedKeetaClient.prototype.markReadyForPickup).toHaveBeenCalledWith('tok-1', 'shop-1', '756823555555859');
    });

    it('marcar "saiuParaEntrega" num pedido delivery (não pickup) de origem Keeta NÃO chama markReadyForPickup', async () => {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', orderType: 'delivery', status: 'emPreparo' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', orderType: 'delivery', status: 'saiuParaEntrega' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ keetaShopId: 'shop-1', keetaAccessToken: 'tok-0', keetaRefreshToken: 'ref-0' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } },
        { json: jest.fn() },
      );

      expect(MockedKeetaClient.prototype.markReadyForPickup).not.toHaveBeenCalled();
    });

    it('falha ao confirmar na Keeta não impede a confirmação local (erro só logado)', async () => {
      MockedKeetaClient.prototype.confirmOrder = jest.fn().mockRejectedValue(new Error('Keeta fora do ar'));
      const { orderRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'keeta', keetaOrderViewId: '756823555555859', status: 'confirmado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ keetaShopId: 'shop-1', keetaAccessToken: 'tok-0', keetaRefreshToken: 'ref-0' })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'confirmado' }));
    });
  });

  it('specs/0013 REQ-2: PATCH .../status dispara o aviso de mudança de status por WhatsApp', async () => {
    const { whatsAppNotificationService, routes } = setup();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );
    await Promise.resolve();

    expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmado' }),
    );
  });

  it('specs/0014-financeiro REQ-5: PATCH .../status pra "entregue" chama CashRegisterService com os dados do pedido (forma de pagamento diferente de Pix)', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'cash' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', paymentMethod: 'cash' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).toHaveBeenCalledWith({
      restaurantId: 'r-1',
      orderId: 'o-1',
      orderNumber: 1,
      amount: 30,
      paymentMethod: 'cash',
    });
  });

  it('specs/0014-financeiro REQ-5: PATCH .../status pra um status que não é "entregue" nunca chama CashRegisterService (forma não-Pix)', async () => {
    const { cashRegisterService, routes } = setup();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).not.toHaveBeenCalled();
  });

  // specs/0213-caixa-pix-na-confirmacao REQ-1/REQ-2 — AC-1/AC-2: Pix lança no caixa em
  // "confirmado" (o dinheiro já está na conta do restaurante desde a confirmação), não mais em
  // "entregue"; chegar em "entregue" depois não lança de novo.
  it('specs/0213 AC-1: PATCH .../status pra "confirmado" com Pix chama CashRegisterService com os dados do pedido', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod: 'pix' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'pix' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).toHaveBeenCalledWith({
      restaurantId: 'r-1',
      orderId: 'o-1',
      orderNumber: 1,
      amount: 30,
      paymentMethod: 'pix',
    });
  });

  it('specs/0213 AC-2: PATCH .../status pra "entregue" com Pix NÃO chama CashRegisterService de novo (já lançou em "confirmado")', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'pix' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', paymentMethod: 'pix' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).not.toHaveBeenCalled();
  });

  // specs/0042 T024 — pedido já pago (Pix/cartão online do app) conta no faturamento desde a
  // confirmação, então a faixa é recalculada já ali; dinheiro continua só na entrega.
  it.each(['pix', 'creditCardOnline'] as const)('specs/0042 T024: "confirmado" com %s recalcula a faixa de faturamento', async (paymentMethod) => {
    const recomputeRestaurantBilling = { call: jest.fn().mockResolvedValue(undefined) };
    const { routes } = setup({
      recomputeRestaurantBilling,
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );

    expect(recomputeRestaurantBilling.call).toHaveBeenCalledWith('r-1');
  });

  it('specs/0042 T024: "confirmado" com dinheiro NÃO recalcula (só conta na entrega)', async () => {
    const recomputeRestaurantBilling = { call: jest.fn().mockResolvedValue(undefined) };
    const { routes } = setup({
      recomputeRestaurantBilling,
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod: 'cash' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'cash' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );

    expect(recomputeRestaurantBilling.call).not.toHaveBeenCalled();
  });

  it('specs/0042: "entregue" com dinheiro continua recalculando', async () => {
    const recomputeRestaurantBilling = { call: jest.fn().mockResolvedValue(undefined) };
    const { routes } = setup({
      recomputeRestaurantBilling,
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'cash' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', paymentMethod: 'cash' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json: jest.fn() },
    );

    expect(recomputeRestaurantBilling.call).toHaveBeenCalledWith('r-1');
  });

  // specs/0234 — cartão online do app (Mercado Pago, sem `source`) segue a regra do Pix; o dos
  // marketplaces (com `source`) continua na entrega.
  it('specs/0234 AC-1: "confirmado" com cartão online do app lança no caixa', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod: 'creditCardOnline' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'creditCardOnline' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).toHaveBeenCalledWith({
      restaurantId: 'r-1', orderId: 'o-1', orderNumber: 1, amount: 30, paymentMethod: 'creditCardOnline',
    });
  });

  it('specs/0234 AC-2: "entregue" com cartão online do app NÃO lança de novo', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'creditCardOnline' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', paymentMethod: 'creditCardOnline' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticEntry).not.toHaveBeenCalled();
  });

  it('specs/0234 AC-5: cartão online do iFood NÃO lança em "confirmado" e lança em "entregue"', async () => {
    const confirm = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod: 'creditCardOnline', source: 'ifood' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'creditCardOnline', source: 'ifood' })),
      },
    });
    await runOperatorChain(
      confirm.routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
      { json: jest.fn() },
    );
    expect(confirm.cashRegisterService.addAutomaticEntry).not.toHaveBeenCalled();

    const deliver = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'creditCardOnline', source: 'ifood' })),
        transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', paymentMethod: 'creditCardOnline', source: 'ifood' })),
      },
    });
    await runOperatorChain(
      deliver.routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json: jest.fn() },
    );
    expect(deliver.cashRegisterService.addAutomaticEntry).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'creditCardOnline' }));
  });

  it('specs/0234 AC-3: cancelar pedido confirmado com cartão online do app lança o estorno do caixa', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'creditCardOnline' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticReversalEntry).toHaveBeenCalledWith({
      restaurantId: 'r-1', orderId: 'o-1', orderNumber: 1, amount: 30, paymentMethod: 'creditCardOnline',
    });
  });

  it('specs/0014-financeiro REQ-5: falha no lançamento automático de caixa não impede a resposta 200 da mudança de status', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
      },
    });
    (cashRegisterService.addAutomaticEntry as jest.Mock).mockRejectedValue(new Error('sessão de caixa indisponível'));
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'entregue' }));
  });

  // Pedido explícito do usuário (16/11/2026) — gatilho movido de "entregue" pra
  // "saiuParaEntrega"/"pronto para retirada" (ver `handleStatusChangeSideEffects`): é o momento em
  // que ainda dá tempo de imprimir o cupom fiscal e grudar no pacote antes do pedido sair.
  it('specs/0091-integracao-fiscal-focusnfe REQ-2: pedido "saiu para entrega" dispara a emissão fiscal, esperando ela terminar antes de responder', async () => {
    const { fiscalEmissionService, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } },
      { json: jest.fn() },
    );

    expect(fiscalEmissionService.emitForOrder).toHaveBeenCalledWith(expect.objectContaining({ status: 'saiuParaEntrega' }));
  });

  it('specs/0091-integracao-fiscal-focusnfe REQ-4: falha na emissão fiscal não impede a resposta 200 da mudança de status', async () => {
    const { routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
      fiscalEmissionService: { emitForOrder: jest.fn().mockRejectedValue(new Error('FocusNFe indisponível')) },
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/status'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } },
      { json },
    );

    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'saiuParaEntrega' }));
  });

  it('pedido explícito do usuário (16/11/2026) — emissão fiscal lenta não trava a resposta além do teto de 10s (Opção B com fallback)', async () => {
    jest.useFakeTimers();
    try {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
        fiscalEmissionService: { emitForOrder: jest.fn().mockReturnValue(new Promise(() => {})) }, // nunca resolve
      });
      const json = jest.fn();

      const pending = runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } },
        { json },
      );

      await jest.advanceTimersByTimeAsync(10_000);
      await pending;

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'saiuParaEntrega' }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('AC-5: PATCH /restaurants/me/orders/:id/status bloqueia pular de aguardandoConfirmacao direto pra entregue', async () => {
    const { orderRepository, routes } = setup();

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it('PATCH /restaurants/me/orders/:id/status lança 404 quando o pedido é de outro restaurante', async () => {
    const { routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ restaurantId: 'r-OUTRO' })) },
    });

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('AC-3: PATCH /restaurants/me/orders/:id/cancel exige motivo e registra na linha do tempo', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json },
    );

    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'Cliente desistiu');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'cancelado' }));
  });

  it('specs/0120 REQ-2: cancelar pedido de mesa libera a mesa vinculada', async () => {
    const { tableRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ orderType: 'table', tableId: 't-1' })) },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Pedido duplicado' } },
      { json: jest.fn() },
    );

    expect(tableRepository.releaseFromOrder).toHaveBeenCalledWith('t-1', 'r-1', 'o-1');
  });

  it('PATCH /restaurants/me/orders/:id/cancel rejeita corpo sem motivo', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: {} },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('0176: operador cancela saiuParaEntrega com motivo', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })) },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );
    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'Cliente desistiu');
  });

  // specs/0213-caixa-pix-na-confirmacao REQ-3/REQ-4/REQ-5 — AC-3/AC-4/AC-5: estorna o movimento
  // automático de caixa só quando o pedido Pix já tinha passado por "confirmado" (onde já tem um
  // lançamento de entrada); cancelar ainda "aguardandoConfirmacao" ou com outra forma de
  // pagamento nunca estorna, porque nunca existiu lançamento nenhum nesses dois casos.
  it.each(['confirmado', 'emPreparo', 'saiuParaEntrega'] as const)(
    'specs/0213 AC-3: cancelar pedido Pix em "%s" lança o estorno do caixa',
    async (status) => {
      const { cashRegisterService, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status, paymentMethod: 'pix' })),
        },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      );

      expect(cashRegisterService.addAutomaticReversalEntry).toHaveBeenCalledWith({
        restaurantId: 'r-1',
        orderId: 'o-1',
        orderNumber: 1,
        amount: 30,
        paymentMethod: 'pix',
      });
    },
  );

  it('specs/0213 AC-4: cancelar pedido Pix ainda "aguardandoConfirmacao" NÃO lança estorno (nunca existiu lançamento)', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', paymentMethod: 'pix' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticReversalEntry).not.toHaveBeenCalled();
  });

  it('specs/0213 AC-5: cancelar pedido confirmado com forma de pagamento diferente de Pix NÃO lança estorno', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'cash' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticReversalEntry).not.toHaveBeenCalled();
  });

  it('specs/0213 REQ-3: cancelar pedido de mesa com Pix confirmado NÃO lança estorno (mesa lança por pagamento, fora de escopo)', async () => {
    const { cashRegisterService, routes } = setup({
      orderRepository: {
        findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', paymentMethod: 'pix', orderType: 'table' })),
      },
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(cashRegisterService.addAutomaticReversalEntry).not.toHaveBeenCalled();
  });

  it('Pedido explícito do usuário (16/11/2026): cancelar pedido com nota emitida há menos de 30min também cancela a nota fiscal', async () => {
    const emittedAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const order = buildOrder({ status: 'saiuParaEntrega', fiscal: { status: 'emitido', ref: 'o-1', emittedAt } });
    const { fiscalEmissionService, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(order) },
      fiscalConfigRepository: {},
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(fiscalEmissionService.cancelDocument).toHaveBeenCalledWith(
      order,
      expect.objectContaining({ restaurantId: 'r-1', cnpj: '11222333000181' }),
      'Pedido cancelado: Cliente desistiu',
    );
  });

  it('Pedido explícito do usuário (16/11/2026): cancelar pedido com nota emitida há mais de 30min NÃO tenta cancelar a nota (fora da janela da SEFAZ)', async () => {
    const emittedAt = new Date(Date.now() - 31 * 60_000).toISOString();
    const order = buildOrder({ status: 'saiuParaEntrega', fiscal: { status: 'emitido', ref: 'o-1', emittedAt } });
    const { fiscalEmissionService, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(order) },
      fiscalConfigRepository: {},
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(fiscalEmissionService.cancelDocument).not.toHaveBeenCalled();
  });

  it('Pedido explícito do usuário (16/11/2026): cancelar pedido sem nota emitida nunca chama cancelDocument', async () => {
    const order = buildOrder({ status: 'saiuParaEntrega' });
    const { fiscalEmissionService, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(order) },
      fiscalConfigRepository: {},
    });

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json: jest.fn() },
    );

    expect(fiscalEmissionService.cancelDocument).not.toHaveBeenCalled();
  });

  it('Pedido explícito do usuário (16/11/2026): falha ao cancelar a nota fiscal nunca reverte o cancelamento do pedido', async () => {
    const emittedAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const order = buildOrder({ status: 'saiuParaEntrega', fiscal: { status: 'emitido', ref: 'o-1', emittedAt } });
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(order) },
      fiscalEmissionService: {
        emitForOrder: jest.fn().mockResolvedValue(undefined),
        cancelDocument: jest.fn().mockRejectedValue(new Error('FocusNFe indisponível')),
      },
      fiscalConfigRepository: {},
    });
    const json = jest.fn();

    await runOperatorChain(
      routes['PATCH /restaurants/me/orders/:id/cancel'],
      { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
      { json },
    );

    expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'Cliente desistiu');
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'cancelado' }));
  });

  it.each(['entregue', 'cancelado'])('0176: operador não cancela pedido %s', async (status) => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status })) },
    });
    await expect(
      runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it('0176: consumidor não pode cancelar saiuParaEntrega', async () => {
    const { orderRepository, routes } = setup({
      orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })) },
    });
    await expect(runAuthenticatedChain(
      routes['PATCH /orders/:id/cancel'],
      { user: { uid: 'customer-1' }, params: { id: 'o-1' } },
      { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 400 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it.each(['garcom', 'motoboy'])('0176: %s não ganha autorização para cancelamento administrativo', async (operatorRole) => {
    const { orderRepository, routes } = setup();
    await expect(routes['PATCH /restaurants/me/orders/:id/cancel'][2](
      { operatorRole, restaurantId: 'r-1' }, { json: jest.fn() },
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
  });

  it('AC-4: GET /restaurants/me/sales-summary devolve o agregado do período, escopado ao restaurante do operador', async () => {
    const { orderRepository, routes } = setup();
    const json = jest.fn();

    await runOperatorChain(
      routes['GET /restaurants/me/sales-summary'],
      { restaurantId: 'r-1', query: { from: '2026-09-01', to: '2026-09-30' } },
      { json },
    );

    expect(orderRepository.getSalesSummary).toHaveBeenCalledWith('r-1', new Date('2026-09-01'), new Date('2026-09-30'));
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ totalOrders: 10, totalRevenue: 300, tableRevenue: 90, cancelledOrders: 1 }));
  });

  it('GET /restaurants/me/sales-summary rejeita datas inválidas', async () => {
    const { routes } = setup();

    await expect(
      runOperatorChain(
        routes['GET /restaurants/me/sales-summary'],
        { restaurantId: 'r-1', query: { from: 'não-é-uma-data', to: '2026-09-30' } },
        { json: jest.fn() },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  describe('specs/0020-pix-no-app', () => {
    it('AC-2/T003: POST /orders rejeita (400) Pix quando o restaurante não tem chave Pix cadastrada', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant()) } });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('T003: POST /orders aceita Pix quando o restaurante tem chave Pix cadastrada', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999' })) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ paymentMethod: 'pix' }));
    });

    it('AC-1/T002: GET /orders/:id inclui o pixCode (copia-e-cola) quando paymentMethod é pix e o pagamento está pendente', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', total: 30 })) },
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(
            buildRestaurant({ pixKey: '11999999999', pixBeneficiaryName: 'Prime Pizza LTDA', address: { city: 'São Paulo' } }),
          ),
        },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ status: 'pendente' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload.pixCode).toEqual(expect.any(String));
      expect(payload.pixCode).toContain('br.gov.bcb.pix');
      expect(payload).toMatchObject({ payment: { method: 'pix', status: 'pendente' } });
    });

    it('AC-3/REQ-5: GET /orders/:id não inclui pixCode quando o pagamento já foi confirmado (some da resposta, não só da tela)', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ status: 'aprovado' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload.pixCode).toBeUndefined();
      expect(payload).toMatchObject({ payment: { method: 'pix', status: 'aprovado' } });
    });

    it('GET /orders/:id não inclui pixCode pra outros métodos de pagamento', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'cash' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'cash', status: 'pendente' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload.pixCode).toBeUndefined();
    });

    it('T006: GET /restaurants/me/orders inclui payment.status em cada pedido', async () => {
      const { routes } = setup({
        orderRepository: {
          findActiveByRestaurant: jest.fn().mockResolvedValue([buildOrder({ id: 'o-1', paymentMethod: 'pix' }), buildOrder({ id: 'o-2', paymentMethod: 'cash' })]),
        },
        paymentRepository: {
          findManyByOrderIds: jest.fn().mockResolvedValue([
            buildPayment({ id: 'pay-1', orderId: 'o-1', method: 'pix', status: 'pendente' }),
            buildPayment({ id: 'pay-2', orderId: 'o-2', method: 'cash', status: 'aprovado' }),
          ]),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>[]];
      expect(payload).toEqual([
        expect.objectContaining({ id: 'o-1', payment: { method: 'pix', status: 'pendente' } }),
        expect.objectContaining({ id: 'o-2', payment: { method: 'cash', status: 'aprovado' } }),
      ]);
    });

    // specs/0271 REQ-2/D4 — "Ver Pix" do quadro.
    it('specs/0271 AC-2: GET .../pix devolve o copia e cola do Mercado Pago e o prazo (30 min da criação)', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', createdAt: '2026-12-09T20:00:00.000Z' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente', provider: 'mercadopago', pixPayload: '000201-mp' })),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders/:id/pix'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, { code: '000201-mp', expiresAt: '2026-12-09T20:30:00.000Z' });
    });

    it.each([
      ['já pago', { status: 'aprovado', provider: 'mercadopago', pixPayload: '000201-mp' }],
      ['Pix por fora (sem Mercado Pago)', { status: 'pendente' }],
    ])('specs/0271: GET .../pix responde 404 quando %s', async (_label, payment) => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', ...payment })) },
      });

      await expect(
        runOperatorChain(routes['GET /restaurants/me/orders/:id/pix'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('AC-3/T005: PATCH .../payment/confirm marca o Payment como aprovado', async () => {
      const { paymentRepository, routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json },
      );

      expect(paymentRepository.markAsApproved).toHaveBeenCalledWith('o-1');
      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).toMatchObject({ payment: { status: 'aprovado' } });
    });

    it('S09 (specs/0249): PATCH .../payment/confirm marca a linha de log "pagamento aprovado"', async () => {
      const { routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });
      const req = { restaurantId: 'r-1', params: { id: 'o-1' } };

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/payment/confirm'], req, { json: jest.fn() });

      expect(getSuccessLogMark(req)).toEqual(expect.objectContaining({ event: 'pagamento aprovado', restaurantId: 'r-1', orderId: 'o-1' }));
    });

    it('specs/0064 AC-2: PATCH .../payment/confirm dispara a mensagem de Pix confirmado por WhatsApp', async () => {
      const { whatsAppNotificationService, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json: jest.fn() },
      );

      expect(whatsAppNotificationService.sendPaymentConfirmedMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 'o-1' }));
    });

    it('specs/0064 AC-3: falha no envio do WhatsApp não afeta a confirmação (200 mesmo assim)', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { whatsAppNotificationService, routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });
      (whatsAppNotificationService.sendPaymentConfirmedMessage as jest.Mock).mockRejectedValue(new Error('sem conexão'));
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ payment: expect.objectContaining({ status: 'aprovado' }) }));
    });

    // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-4/AC-3 (finalmente REQ-1a de specs/0140).
    it('specs/0151 AC-3: "pix" em autoConfirmPaymentMethods avança Order.status pra confirmado na mesma chamada', async () => {
      const { orderRepository, whatsAppNotificationService, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: ['pix'] })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'confirmado', 'r-1');
      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).toMatchObject({ status: 'confirmado', payment: { status: 'aprovado' } });
      expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'o-1', status: 'confirmado' }));
    });

    // Achado real (pedido explícito do usuário) — "Pix recebido" é um clique manual do operador,
    // já é por si só uma confirmação: sempre avança o pedido, mesmo sem "pix" em
    // `autoConfirmPaymentMethods` (que agora só controla o caminho automático/webhook). Antes
    // desse achado, este teste (specs/0151 AC-4) cobria o comportamento OPOSTO — corrigido aqui.
    it('mesmo sem "pix" em autoConfirmPaymentMethods, confirmar o Pix avança o pedido (clique manual já é confirmação)', async () => {
      const { orderRepository, restaurantRepository, routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: [] })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'confirmado', 'r-1');
      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload).toMatchObject({ status: 'confirmado', payment: { status: 'aprovado' } });
      // Curto-circuito (`options.manual`) — nem precisa consultar o restaurante.
      expect(restaurantRepository.findById).not.toHaveBeenCalled();
    });

    it('specs/0151: pedido já confirmado antes do Pix ser aprovado não chama updateStatus de novo', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: ['pix'] })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
        { restaurantId: 'r-1', params: { id: 'o-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
    });

    it('T005: PATCH .../payment/confirm rejeita (409) quando o pagamento já foi confirmado', async () => {
      const { paymentRepository, routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'aprovado' })) },
      });

      await expect(
        runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
          { restaurantId: 'r-1', params: { id: 'o-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(paymentRepository.markAsApproved).not.toHaveBeenCalled();
    });

    it('T005: PATCH .../payment/confirm rejeita (409) quando o método de pagamento não é pix', async () => {
      const { paymentRepository, routes } = setup({
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'cash', status: 'pendente' })) },
      });

      await expect(
        runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
          { restaurantId: 'r-1', params: { id: 'o-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(paymentRepository.markAsApproved).not.toHaveBeenCalled();
    });

    it('PATCH .../payment/confirm lança 404 quando o pedido é de outro restaurante', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ restaurantId: 'r-OUTRO' })) },
      });

      await expect(
        runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
          { restaurantId: 'r-1', params: { id: 'o-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe('specs/0022-cupons-desconto', () => {
    it('AC-2: POST /orders sem couponCode não mexe no cupom nem aplica desconto', async () => {
      const { orderRepository, couponRepository, routes } = setup();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody(), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(couponRepository.findByCode).not.toHaveBeenCalled();
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ discount: 0, couponCode: undefined }));
    });

    it('AC-2: POST /orders com couponCode válido revalida no servidor, aplica o desconto no total e incrementa o uso', async () => {
      const { orderRepository, couponRepository, routes } = setup({
        couponRepository: {
          findByCode: jest.fn().mockResolvedValue(buildCoupon({ discountType: 'percentual', discountValue: 10 })),
          incrementUsageIfWithinLimit: jest.fn().mockResolvedValue(buildCoupon({ usageCount: 1 })),
        },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ couponCode: 'promo10' }), user: { uid: 'customer-1' } },
        { json },
      );

      expect(couponRepository.findByCode).toHaveBeenCalledWith('r-1', 'PROMO10');
      expect(couponRepository.incrementUsageIfWithinLimit).toHaveBeenCalledWith('c-1');
      expect(orderRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ subtotal: 25, discount: 2.5, total: 27.5, couponCode: 'PROMO10' }),
      );
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
    });

    it('AC-3: POST /orders rejeita (400) um couponCode inexistente, sem criar o pedido nem incrementar uso', async () => {
      const { orderRepository, couponRepository, routes } = setup({
        couponRepository: { findByCode: jest.fn().mockResolvedValue(null) },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ couponCode: 'INEXISTENTE' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Cupom não encontrado' });
      expect(orderRepository.create).not.toHaveBeenCalled();
      expect(couponRepository.incrementUsageIfWithinLimit).not.toHaveBeenCalled();
    });

    it('AC-3: POST /orders rejeita (400) um couponCode expirado', async () => {
      const { orderRepository, routes } = setup({
        couponRepository: {
          findByCode: jest.fn().mockResolvedValue(buildCoupon({ validUntil: '2020-01-01T00:00:00.000Z' })),
        },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ couponCode: 'promo10' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Cupom expirado' });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-4/T012: POST /orders rejeita (409) quando o compare-and-swap do limite de uso falha (concorrência: outro pedido levou o último uso disponível)', async () => {
      const { orderRepository, routes } = setup({
        couponRepository: {
          findByCode: jest.fn().mockResolvedValue(buildCoupon({ usageLimit: 1, usageCount: 0 })),
          // Simula a corrida: entre a leitura (usageCount: 0, passa na checagem não atômica) e o
          // incremento de fato, outra requisição concorrente já consumiu o último uso disponível
          // — `findOneAndUpdate` (CAS) devolve `null`, mesmo padrão de
          // `ReceivePurchaseOrderService`/specs/0015.
          incrementUsageIfWithinLimit: jest.fn().mockResolvedValue(null),
        },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ couponCode: 'promo10' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-4: POST /orders rejeita (400) quando o limite total já está esgotado no próprio dado lido (sem precisar do CAS)', async () => {
      const { orderRepository, couponRepository, routes } = setup({
        couponRepository: { findByCode: jest.fn().mockResolvedValue(buildCoupon({ usageLimit: 1, usageCount: 1 })) },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ couponCode: 'promo10' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Cupom atingiu o limite de uso' });
      expect(orderRepository.create).not.toHaveBeenCalled();
      expect(couponRepository.incrementUsageIfWithinLimit).not.toHaveBeenCalled();
    });

    it('AC-6: POST /orders rejeita (400) quando o cliente já usou o cupom o máximo de vezes permitido por cliente, mesmo com limite total disponível', async () => {
      const { orderRepository, routes } = setup({
        couponRepository: {
          findByCode: jest.fn().mockResolvedValue(buildCoupon({ usageLimit: 100, usageCount: 1, usageLimitPerCustomer: 1 })),
        },
        orderRepository: { countByCustomerAndCoupon: jest.fn().mockResolvedValue(1) },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ couponCode: 'promo10' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Você já usou esse cupom o número máximo de vezes permitido' });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('desconto de valor fixo maior que o subtotal nunca deixa o total negativo', async () => {
      const { orderRepository, routes } = setup({
        couponRepository: {
          findByCode: jest.fn().mockResolvedValue(buildCoupon({ discountType: 'fixo', discountValue: 999 })),
        },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ couponCode: 'promo10', items: [buildItem({ unitPrice: 25, quantity: 1 })] }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ discount: 25, total: 5 }));
    });
  });

  describe('specs/0101-integracao-asaas (fase 1)', () => {
    const MockedAsaasClient = AsaasClient as jest.MockedClass<typeof AsaasClient>;

    beforeEach(() => {
      MockedAsaasClient.mockClear();
      MockedAsaasClient.prototype.createCustomer = jest.fn().mockResolvedValue({ id: 'cus_1' });
      MockedAsaasClient.prototype.createPixCharge = jest.fn().mockResolvedValue({ id: 'pay_1', status: 'PENDING' });
      MockedAsaasClient.prototype.getPixQrCode = jest.fn().mockResolvedValue({ payload: '00020126...copia-e-cola-asaas' });
      MockedAsaasClient.prototype.refundCharge = jest.fn().mockResolvedValue(undefined);
    });

    // specs/0226 AC-B0 (substitui o teste da cobrança Pix no Asaas) — o Asaas saiu dos pedidos.
    it('specs/0226 AC-B0: restaurante com Asaas ativo e sem Mercado Pago usa a chave manual, sem cobrança no Asaas', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Ana', email: 'ana@exemplo.com', phone: '85984224877', document: '529.982.247-25' }) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
        { json },
      );

      expect(MockedAsaasClient.prototype.createCustomer).not.toHaveBeenCalled();
      expect(MockedAsaasClient.prototype.createPixCharge).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasPixDetails).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
    });

    it('specs/0226 REQ-B0: só com Asaas (sem chave manual nem Mercado Pago) o Pix não é mais aceito', async () => {
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta' })) },
      });

      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('POST /orders: restaurante sem Asaas habilitado nunca chama o AsaasClient', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999' })) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedAsaasClient.prototype.createCustomer).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasPixDetails).not.toHaveBeenCalled();
    });

    it('POST /orders: cliente sem CPF/CNPJ cai no fallback do Pix local, sem chamar o Asaas', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Ana', email: 'ana@exemplo.com', phone: '85984224877' }) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedAsaasClient.prototype.createCustomer).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasPixDetails).not.toHaveBeenCalled();
    });

    it('POST /orders: falha do Asaas (rede/API) cai no fallback do Pix local, sem derrubar a criação do pedido', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedAsaasClient.prototype.createCustomer = jest.fn().mockRejectedValue(new Error('Asaas API respondeu 500'));
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Ana', email: 'ana@exemplo.com', phone: '85984224877', document: '12345678900' }) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } },
        { json },
      );

      expect(paymentRepository.setAsaasPixDetails).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
    });

    it('GET /orders/:id prefere o pixPayload persistido (Asaas) sobre o BR Code local', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ pixPayload: '00020126...copia-e-cola-asaas' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ pixCode: '00020126...copia-e-cola-asaas' }));
    });

    it('0176: cancelar saiuParaEntrega pelo operador devolve reservas e estorna Pix aprovado', async () => {
      const item = {
        ...buildItem(),
        stockReservations: [{ resourceType: 'product', resourceId: 'p-1', unitsPerItem: 1, quantity: 1, operationId: 'reserve-1' }],
      };
      const { productRepository, stockMovementRepository, paymentRepository, orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', paymentMethod: 'pix', items: [item] })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ asaasApiKey: 'key-subconta' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ status: 'aprovado', externalReference: 'pay_1' })) },
      });
      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      );
      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'Cliente desistiu');
      expect(productRepository.restoreStock).toHaveBeenCalledWith('p-1', 1);
      expect(stockMovementRepository.create).toHaveBeenCalledWith(expect.objectContaining({ operationId: 'reserve-1:release' }));
      expect(MockedAsaasClient.prototype.refundCharge).toHaveBeenCalledWith('pay_1');
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
    });

    it('PATCH /orders/:id/cancel: Pix Asaas já aprovado dispara estorno e marca o Payment como estornado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ status: 'aprovado', externalReference: 'pay_1' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).toHaveBeenCalledWith('pay_1');
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
    });

    it('PATCH /orders/:id/cancel: Pix ainda pendente (nunca pago) não tenta estornar', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).not.toHaveBeenCalled();
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
    });
  });

  describe('specs/0101-integracao-asaas (fase 2, cartão via Asaas Checkout)', () => {
    const MockedAsaasClient = AsaasClient as jest.MockedClass<typeof AsaasClient>;

    beforeEach(() => {
      MockedAsaasClient.mockClear();
      MockedAsaasClient.prototype.createCheckout = jest.fn().mockResolvedValue({ id: 'chk_1', link: 'https://asaas.com/checkoutSession/show?id=chk_1' });
      MockedAsaasClient.prototype.createCheckoutWebhook = jest.fn().mockResolvedValue({ id: 'wh_1' });
      MockedAsaasClient.prototype.refundCharge = jest.fn().mockResolvedValue(undefined);
    });

    // specs/0226 REQ-A6 (decisão do usuário, 24/11/2026) — cartão online só pelo Mercado Pago: o
    // checkout de cartão do Asaas deixou de ser criado; restaurante só com Asaas não tem mais
    // gateway de cartão online.
    it('specs/0226 AC-A6: restaurante só com Asaas (sem Mercado Pago) é 400 e nunca cria checkout no Asaas', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta', asaasCheckoutWebhookRegistered: true })),
        },
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(MockedAsaasClient.prototype.createCheckout).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasCheckoutDetails).not.toHaveBeenCalled();
    });

    it('restaurante com Mercado Pago E Asaas vinculados: Mercado Pago tem prioridade, Asaas nunca é chamado', async () => {
      const MockedMercadoPagoClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;
      MockedMercadoPagoClient.prototype.createPreference = jest.fn().mockResolvedValue({ id: 'pref-1', initPoint: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' });
      const { paymentRepository, routes } = setup({
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({
            mercadoPagoAccessToken: 'token-restaurante',
            onlinePaymentsEnabled: true,
            asaasApiKey: 'key-subconta',
            asaasCheckoutWebhookRegistered: true,
          })),
        },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.createPreference).toHaveBeenCalled();
      expect(MockedAsaasClient.prototype.createCheckout).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasCheckoutDetails).not.toHaveBeenCalled();
    });

    it('restaurante sem Asaas nem Mercado Pago nunca chama o AsaasClient (cash/outros métodos)', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant()) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'cash' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedAsaasClient.prototype.createCheckout).not.toHaveBeenCalled();
      expect(paymentRepository.setAsaasCheckoutDetails).not.toHaveBeenCalled();
    });

    it('PATCH /orders/:id/cancel: cartão online (Asaas) já aprovado dispara estorno pelo id do pagamento real e marca o Payment como estornado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'pay_real_1' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).toHaveBeenCalledWith('pay_real_1');
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
    });

    // specs/0226 REQ-A5 — o estorno vai pra quem cobrou (`payment.provider`), não pelo vínculo atual.
    it('specs/0226 AC-A5: cartão cobrado pelo Asaas é estornado no Asaas mesmo se o restaurante vinculou o Mercado Pago depois', async () => {
      const MockedMercadoPagoClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;
      MockedMercadoPagoClient.prototype.refundPayment = jest.fn().mockResolvedValue(undefined);
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'pay_real_1', provider: 'asaas' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ asaasApiKey: 'key-subconta', mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).toHaveBeenCalledWith('pay_real_1');
      expect(MockedMercadoPagoClient.prototype.refundPayment).not.toHaveBeenCalled();
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledTimes(1);
    });

    it('specs/0226 AC-A5: cartão cobrado pelo Mercado Pago nunca é estornado no Asaas, mesmo com Asaas configurado', async () => {
      const MockedMercadoPagoClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;
      MockedMercadoPagoClient.prototype.refundPayment = jest.fn().mockResolvedValue(undefined);
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'mp-pay-99', provider: 'mercadopago' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ asaasApiKey: 'key-subconta', mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).not.toHaveBeenCalled();
      expect(MockedMercadoPagoClient.prototype.refundPayment).toHaveBeenCalledWith('token-restaurante', 'mp-pay-99');
    });

    it('PATCH /orders/:id/cancel: cartão online (Asaas) ainda pendente (nunca pago) não tenta estornar', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ onlinePaymentsEnabled: true, asaasApiKey: 'key-subconta' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedAsaasClient.prototype.refundCharge).not.toHaveBeenCalled();
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
    });
  });

  describe('specs/0170-integracao-mercado-pago', () => {
    const MockedMercadoPagoClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;

    beforeEach(() => {
      MockedMercadoPagoClient.mockClear();
      MockedMercadoPagoClient.prototype.createPreference = jest.fn().mockResolvedValue({ id: 'pref-1', initPoint: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' });
      MockedMercadoPagoClient.prototype.refundPayment = jest.fn().mockResolvedValue(undefined);
    });

    // specs/0209-desacoplar-integracoes-cnpj-plataforma REQ-2 (substitui specs/0201 REQ-2) — dois
    // switches independentes agora: `creditCardOnline` só é aceito se PELO MENOS UM dos dois
    // estiver ligado, mesmo com o restaurante já vinculado (defesa em profundidade, independente
    // da UI).
    function buildPlatformConfigRepository(overrides: Partial<IPlatformConfigRepository> = {}): IPlatformConfigRepository {
      return {
        isAsaasIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isMercadoPagoIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isIfoodIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isNinetyNineFoodIntegrationEnabled: jest.fn().mockResolvedValue(false),
      isKeetaIntegrationEnabled: jest.fn().mockResolvedValue(false),
      isLalamoveIntegrationEnabled: jest.fn().mockResolvedValue(false),
      isRappiIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isKdsAppEnabled: jest.fn().mockResolvedValue(false),
        isComandaAppEnabled: jest.fn().mockResolvedValue(false),
        isTotemAppEnabled: jest.fn().mockResolvedValue(false),
        isInstagramAutomationEnabled: jest.fn().mockResolvedValue(false),
        getSnapshot: jest.fn(),
        ...overrides,
      };
    }

    it('specs/0209: os dois switches desabilitados rejeitam creditCardOnline mesmo com Mercado Pago vinculado', async () => {
      const platformConfigRepository = buildPlatformConfigRepository();
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
        platformConfigRepository,
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(MockedMercadoPagoClient.prototype.createPreference).not.toHaveBeenCalled();
    });

    it('specs/0209: isMercadoPagoIntegrationEnabled habilitado permite creditCardOnline normalmente', async () => {
      const platformConfigRepository = buildPlatformConfigRepository({ isMercadoPagoIntegrationEnabled: jest.fn().mockResolvedValue(true) });
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
        platformConfigRepository,
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.createPreference).toHaveBeenCalled();
    });

    // specs/0226 REQ-A6 — substitui o "Asaas sozinho já basta" da specs/0209: o cartão online passou
    // a ser só pelo Mercado Pago, então o switch do Asaas não libera mais nada.
    it('specs/0226 AC-A6: isAsaasIntegrationEnabled sozinho NÃO libera mais creditCardOnline (403)', async () => {
      const platformConfigRepository = buildPlatformConfigRepository({ isAsaasIntegrationEnabled: jest.fn().mockResolvedValue(true) });
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
        platformConfigRepository,
      });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(MockedMercadoPagoClient.prototype.createPreference).not.toHaveBeenCalled();
    });

    it('specs/0226 AC-A1: a preferência cobra o TOTAL do pedido (com taxa de entrega) num item único', async () => {
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', deliveryFeeMode: 'fixed', deliveryFeeCents: 800 })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
        { json },
      );

      const created = json.mock.calls[0][1];
      expect(created.deliveryFee).toBeGreaterThan(0);
      expect(MockedMercadoPagoClient.prototype.createPreference).toHaveBeenCalledWith(
        'token-restaurante',
        expect.objectContaining({ items: [expect.objectContaining({ title: expect.stringContaining('Pedido #1'), quantity: 1, unitPrice: created.total })] }),
      );
    });

    it('specs/0226 AC-A17: o item da preferência leva código (pedido-<número>), descrição (os produtos) e categoria (others)', async () => {
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline', items: [buildItem({ quantity: 2 })] }), user: { uid: 'customer-1' } },
        { json },
      );

      const created = json.mock.calls[0][1];
      const expectedDescription = created.items.map((item: { quantity: number; productName: string }) => `${item.quantity}x ${item.productName}`).join(', ');
      expect(expectedDescription).toBe('2x Pizza');
      expect(MockedMercadoPagoClient.prototype.createPreference).toHaveBeenCalledWith(
        'token-restaurante',
        expect.objectContaining({
          items: [{ id: `pedido-${created.orderNumber}`, title: expect.stringContaining(`Pedido #${created.orderNumber}`), description: expectedDescription, categoryId: 'others', quantity: 1, unitPrice: created.total }],
        }),
      );
    });

    it('specs/0226 AC-A17: a descrição do item é cortada em 256 caracteres', () => {
      const items = Array.from({ length: 40 }, (_, i) => ({ ...buildItem({ quantity: 1 }), id: `i-${i}`, productName: `Produto com nome comprido ${i}` }));
      const description = describeOrderItemsForMercadoPago({ items } as never);

      expect(description.length).toBe(256);
      expect(description.endsWith('…')).toBe(true);
      expect(description.startsWith('1x Produto com nome comprido 0, 1x Produto com nome comprido 1')).toBe(true);
    });

    it('specs/0226 AC-A5: cartão cobrado pelo Asaas nunca é estornado no Mercado Pago', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'pay_real_1', provider: 'asaas' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.refundPayment).not.toHaveBeenCalled();
    });

    it('AC-3/REQ-3: POST /orders rejeita (400) creditCardOnline quando o restaurante não tem Mercado Pago vinculado', async () => {
      const { routes } = setup({ restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant()) } });

      await expect(
        runAuthenticatedChain(
          routes['POST /orders'],
          { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('AC-2/REQ-2: restaurante com Mercado Pago vinculado cria a preferência e persiste checkoutUrl/externalReference', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.createPreference).toHaveBeenCalledWith(
        'token-restaurante',
        expect.objectContaining({ orderId: 'o-1' }),
      );
      expect(paymentRepository.setMercadoPagoCheckoutDetails).toHaveBeenCalledWith('o-1', {
        externalReference: 'pref-1',
        checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1',
      });
    });

    it('restaurante sem Mercado Pago vinculado nunca chama o MercadoPagoClient (cash/outros métodos)', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant()) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'cash' }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.createPreference).not.toHaveBeenCalled();
      expect(paymentRepository.setMercadoPagoCheckoutDetails).not.toHaveBeenCalled();
    });

    it('AC-3/REQ-4: falha do Mercado Pago (rede/API) não derruba a criação do pedido, mas não preenche checkoutUrl (sem fallback local)', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedMercadoPagoClient.prototype.createPreference = jest.fn().mockRejectedValue(new Error('Mercado Pago API respondeu 500'));
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ paymentMethod: 'creditCardOnline' }), user: { uid: 'customer-1' } },
        { json },
      );

      expect(paymentRepository.setMercadoPagoCheckoutDetails).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
    });

    it('GET /orders/:id expõe checkoutUrl quando creditCardOnline está pendente', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' }));
    });

    it('specs/0226 REQ-A20: GET /orders/:id expõe checkoutUrl com o cartão RECUSADO (tentar outro cartão)', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'recusado', checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' }));
    });

    it('GET /orders/:id não expõe checkoutUrl quando o pagamento já foi aprovado', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload.checkoutUrl).toBeUndefined();
    });

    it.each(['pendente', 'recusado'])('specs/0249 S75: GET /orders/:id de pedido CANCELADO não expõe checkoutUrl (cartão %s)', async (status) => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'cancelado' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status, checkoutUrl: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-1' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>];
      expect(payload.checkoutUrl).toBeUndefined();
    });

    it('specs/0249 S75: cancelar pela retaguarda pedido com cartão do Mercado Pago ainda não pago → pagamento cancelado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', provider: 'mercadopago', status: 'pendente' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Sem entregador' } },
        { json: jest.fn() },
      );

      expect(paymentRepository.markAsCancelledIfPending).toHaveBeenCalledWith('o-1');
    });

    it('specs/0249 S75: cartão do Asaas pendente num pedido cancelado não é mexido', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', provider: 'asaas', status: 'pendente' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(paymentRepository.markAsCancelledIfPending).not.toHaveBeenCalled();
    });

    it('AC-6/REQ-7: PATCH /orders/:id/cancel: cartão online já aprovado dispara estorno e marca o Payment como estornado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'pref-1' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.refundPayment).toHaveBeenCalledWith('token-restaurante', 'pref-1');
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
    });

    it('PATCH /orders/:id/cancel: cartão online ainda pendente (nunca pago) não tenta estornar', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'pendente' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.refundPayment).not.toHaveBeenCalled();
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
    });
  });

  describe('specs/0131-cashback-app + specs/0132-programa-fidelidade-app', () => {
    it('AC-4/AC-6: POST /orders debita o cashback pedido (capado pelo saldo real) e abate do total', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 5 });
      const { orderRepository, routes } = setup({
        customerBalanceRepository,
        productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 50, additionalGroups: [] }) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ cashbackAmount: 5, items: [buildItem({ unitPrice: 50, quantity: 1 })] }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ cashbackUsed: 5, total: 50 }));
      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 0 });
    });

    it('AC-6: resgate nunca deixa o total negativo — capa no total do pedido mesmo com saldo maior', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 20 });
      const { orderRepository, routes } = setup({
        customerBalanceRepository,
        productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 10, additionalGroups: [] }) },
      });

      await runAuthenticatedChain(
        routes['POST /orders'],
        { body: buildValidBody({ cashbackAmount: 20, items: [buildItem({ unitPrice: 10, quantity: 1 })] }), user: { uid: 'customer-1' } },
        { json: jest.fn() },
      );

      // subtotal 10 + taxa de entrega 5 (default de `buildRestaurant`) = 15 de total antes do cashback.
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ cashbackUsed: 15, total: 0 }));
      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 5 });
    });

    it('REQ-6: PATCH /orders/:id/cancel devolve ao saldo o cashback resgatado no pedido', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 0 });
      const { routes } = setup({
        customerBalanceRepository,
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ cashbackUsed: 5 })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 5 });
    });

    it('REQ-6: PATCH /restaurants/me/orders/:id/cancel (operador) também devolve o cashback resgatado', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ balance: 0 });
      const { routes } = setup({
        customerBalanceRepository,
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ cashbackUsed: 5, status: 'confirmado' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'cliente desistiu' } },
        { json: jest.fn() },
      );

      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 5 });
    });

    it('REQ-2: PATCH .../status pra "entregue" credita cashback sobre o total (já líquido do resgate)', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository();
      const { routes } = setup({
        customerBalanceRepository,
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ cashbackPercent: 10 })) },
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', total: 30 })),
        },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json: jest.fn() },
      );
      await Promise.resolve();
      await Promise.resolve();

      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 3 });
    });

    it('specs/0132 AC-2/AC-3: PATCH .../status pra "entregue" soma 1 selo e, ao atingir a meta, credita a recompensa e zera o contador', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository({ loyaltyStampCount: 9 });
      const { routes } = setup({
        customerBalanceRepository,
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ loyaltyGoalOrders: 10, loyaltyRewardValue: 15 })) },
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue' })),
        },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json: jest.fn() },
      );
      await Promise.resolve();
      await Promise.resolve();

      await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ balance: 15, loyaltyStampCount: 0 });
    });

    describe('specs/0192-ajustes-banner-fidelidade-pix-asaas REQ-5/REQ-6 — valor mínimo pro carimbo de fidelidade', () => {
      it('AC-4: pedido abaixo do valor mínimo configurado não avança o carimbo', async () => {
        const customerBalanceRepository = buildFakeCustomerBalanceRepository({ loyaltyStampCount: 2 });
        const { routes } = setup({
          customerBalanceRepository,
          restaurantRepository: {
            findById: jest.fn().mockResolvedValue(buildRestaurant({ loyaltyGoalOrders: 5, loyaltyRewardValue: 15, loyaltyMinOrderValue: 20 })),
          },
          orderRepository: {
            findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
            transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', total: 15 })),
          },
        });

        await runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/status'],
          { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
          { json: jest.fn() },
        );
        await Promise.resolve();
        await Promise.resolve();

        await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ loyaltyStampCount: 2 });
      });

      it('AC-5: pedido no valor mínimo ou acima avança o carimbo normalmente', async () => {
        const customerBalanceRepository = buildFakeCustomerBalanceRepository({ loyaltyStampCount: 2 });
        const { routes } = setup({
          customerBalanceRepository,
          restaurantRepository: {
            findById: jest.fn().mockResolvedValue(buildRestaurant({ loyaltyGoalOrders: 5, loyaltyRewardValue: 15, loyaltyMinOrderValue: 20 })),
          },
          orderRepository: {
            findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
            transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', total: 25 })),
          },
        });

        await runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/status'],
          { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
          { json: jest.fn() },
        );
        await Promise.resolve();
        await Promise.resolve();

        await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ loyaltyStampCount: 3 });
      });

      it('AC-6: sem valor mínimo configurado, todo pedido entregue conta (comportamento inalterado)', async () => {
        const customerBalanceRepository = buildFakeCustomerBalanceRepository({ loyaltyStampCount: 2 });
        const { routes } = setup({
          customerBalanceRepository,
          restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ loyaltyGoalOrders: 5, loyaltyRewardValue: 15 })) },
          orderRepository: {
            findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
            transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'entregue', total: 1 })),
          },
        });

        await runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/status'],
          { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
          { json: jest.fn() },
        );
        await Promise.resolve();
        await Promise.resolve();

        await expect(customerBalanceRepository.getOrCreate('customer-1', 'r-1')).resolves.toMatchObject({ loyaltyStampCount: 3 });
      });
    });

    describe('specs/0290-cashback-fidelidade-por-produto-categoria', () => {
      // Pedido: pizza (p-1, cat-pizzas) R$ 25 + bolo (p-2, cat-bolos) 2 × R$ 10; taxa R$ 5; total R$ 50.
      const twoItemsOrder = (overrides: Record<string, unknown> = {}) =>
        buildOrder({
          status: 'entregue',
          items: [buildItem(), { id: 'i-2', productId: 'p-2', productName: 'Bolo', quantity: 2, unitPrice: 10, selections: [] }],
          subtotal: 45,
          deliveryFee: 5,
          total: 50,
          ...overrides,
        } as never);
      const catalog = {
        findManyByIds: jest.fn().mockResolvedValue([
          { id: 'p-1', restaurantId: 'r-1', menuCategoryId: 'cat-pizzas', price: 25, additionalGroups: [] },
          { id: 'p-2', restaurantId: 'r-1', menuCategoryId: 'cat-bolos', price: 10, additionalGroups: [] },
        ]),
      };

      async function deliver(restaurant: Record<string, unknown>, order: ReturnType<typeof twoItemsOrder>, balance = {}) {
        const customerBalanceRepository = buildFakeCustomerBalanceRepository(balance);
        const { routes } = setup({
          customerBalanceRepository,
          productRepository: catalog,
          restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant(restaurant)) },
          orderRepository: {
            findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
            transitionStatus: jest.fn().mockResolvedValue(order),
          },
        });
        await runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/status'],
          { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
          { json: jest.fn() },
        );
        await Promise.resolve();
        await Promise.resolve();
        return customerBalanceRepository.getOrCreate('customer-1', 'r-1');
      }

      it('AC-2: cashback só na categoria Bolos — 10% de R$ 20, sem a pizza nem a taxa', async () => {
        await expect(deliver({ cashbackPercent: 10, cashbackCategoryIds: ['cat-bolos'] }, twoItemsOrder())).resolves.toMatchObject({ balance: 2 });
      });

      it('AC-4: cupom abatido proporcionalmente — desconto de R$ 9 em R$ 45 (fator 0,8) → 10% de R$ 16', async () => {
        await expect(
          deliver({ cashbackPercent: 10, cashbackProductIds: ['p-2'] }, twoItemsOrder({ discount: 9, total: 41 })),
        ).resolves.toMatchObject({ balance: 1.6 });
      });

      it('AC-5: fidelidade só na categoria Bolos — pedido sem bolo não ganha carimbo', async () => {
        const onlyPizza = twoItemsOrder({ items: [buildItem()], subtotal: 25, total: 30 });
        await expect(deliver({ loyaltyGoalOrders: 5, loyaltyCategoryIds: ['cat-bolos'] }, onlyPizza, { loyaltyStampCount: 2 })).resolves.toMatchObject({
          loyaltyStampCount: 2,
        });
      });

      it('AC-6: fidelidade restrita — mínimo medido só sobre os itens participantes', async () => {
        // Pedido de R$ 50, mas os bolos somam R$ 20: abaixo do mínimo de R$ 30 → sem carimbo.
        await expect(
          deliver({ loyaltyGoalOrders: 5, loyaltyCategoryIds: ['cat-bolos'], loyaltyMinOrderValue: 30 }, twoItemsOrder(), { loyaltyStampCount: 2 }),
        ).resolves.toMatchObject({ loyaltyStampCount: 2 });
        await expect(
          deliver({ loyaltyGoalOrders: 5, loyaltyCategoryIds: ['cat-bolos'], loyaltyMinOrderValue: 20 }, twoItemsOrder(), { loyaltyStampCount: 2 }),
        ).resolves.toMatchObject({ loyaltyStampCount: 3 });
      });

      it('AC-1: sem escolha, cashback sobre o total como antes', async () => {
        await expect(deliver({ cashbackPercent: 10, cashbackCategoryIds: [], cashbackProductIds: [] }, twoItemsOrder())).resolves.toMatchObject({ balance: 5 });
      });
    });

    it('falha ao creditar cashback/fidelidade não impede a resposta 200 da mudança de status', async () => {
      const customerBalanceRepository = buildFakeCustomerBalanceRepository();
      (customerBalanceRepository.incrementBalance as jest.Mock).mockRejectedValue(new Error('falha de rede'));
      const json = jest.fn();
      const { routes } = setup({
        customerBalanceRepository,
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ cashbackPercent: 10 })) },
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'entregue' } },
        { json },
      );
      await Promise.resolve();
      await Promise.resolve();

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'entregue' }));
    });
  });

  describe('specs/0238-painel-de-senhas', () => {
    it.each(['dono', 'gerente'])('AC-10: %s acessa GET /restaurants/me/customer-display/orders', async (operatorRole) => {
      const { routes } = setup();

      await expect(
        routes['GET /restaurants/me/customer-display/orders'][2]({ operatorRole, restaurantId: 'r-1' }, { json: jest.fn() }),
      ).resolves.toBeUndefined();
    });

    it.each(['garcom', 'motoboy', 'cozinha', 'financeiro', undefined])('AC-10: %s não acessa o Painel de senhas (403)', async (operatorRole) => {
      const { routes } = setup();

      await expect(
        routes['GET /restaurants/me/customer-display/orders'][2]({ operatorRole, restaurantId: 'r-1' }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('REQ-2/REQ-9: devolve só retirada, com o primeiro nome do cliente e sem dados do pedido', async () => {
      const changedAt = new Date().toISOString();
      const orders = [
        buildOrder({ id: 'o-pickup', orderType: 'pickup', status: 'emPreparo', customerId: 'customer-1', statusHistory: [{ status: 'confirmado', changedAt }] }),
        buildOrder({ id: 'o-delivery', orderType: 'delivery', status: 'emPreparo', statusHistory: [{ status: 'confirmado', changedAt }] }),
      ];
      const { routes } = setup({
        orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue(orders) },
        customerRepository: { findManyByIds: jest.fn().mockResolvedValue([{ id: 'customer-1', name: 'Ana Maria Lima', phone: '85984224877' }]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/customer-display/orders'], { restaurantId: 'r-1' }, { json });

      expect(json).toHaveBeenCalledWith(200, [
        { id: 'o-pickup', orderNumber: expect.any(Number), displayName: 'Ana', column: 'preparing', confirmedAt: changedAt },
      ]);
    });
  });

  // specs/0379 AC-22/REQ-32 — prato pesado do self-service não vai para a cozinha; o suco da mesma comanda vai.
  describe('specs/0379 prato pesado fora do KDS', () => {
    it('AC-22: comanda com prato pesado e suco mostra só o suco; comanda só com pesagem não aparece; comanda não é balcão', async () => {
      const changedAt = new Date().toISOString();
      const plate = { id: 'w-1', productId: 'kg-1', productName: 'Refeição por quilo', quantity: 0.452, unitPrice: 59.9, soldByWeight: true, unit: 'KG' as const };
      const juice = { id: 'j-1', productId: 'p-suco', productName: 'Suco', quantity: 1, unitPrice: 8 };
      const withJuice = buildOrder({ id: 'o-c23', orderType: 'table', comandaNumber: 23, status: 'confirmado', items: [plate, juice], statusHistory: [{ status: 'confirmado', changedAt }] });
      const onlyPlate = buildOrder({ id: 'o-c24', orderType: 'table', comandaNumber: 24, status: 'confirmado', items: [plate], statusHistory: [{ status: 'confirmado', changedAt }] });
      const { routes } = setup({ orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([withJuice, onlyPlate]), findRecentClosedCounterOrders: jest.fn().mockResolvedValue([]) } });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1', query: { includeCounter: '1' } }, { json });

      const list = json.mock.calls[0][1];
      expect(list).toHaveLength(1);
      expect(list[0]).toEqual(expect.objectContaining({ id: 'o-c23', counter: false }));
      expect(list[0].items.map((item: { productName: string }) => item.productName)).toEqual(['Suco']);
    });
  });

  describe('specs/0339 balcão no KDS', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const confirmed = (iso: string) => [{ status: 'confirmado' as const, changedAt: iso }];

    it('AC-1: com includeCounter=1 soma o balcão fechado sem "Pronto" e marca counter; sem o parâmetro, nada muda', async () => {
      const delivery = buildOrder({ id: 'o-delivery', status: 'confirmado', statusHistory: confirmed(minutesAgo(10)) });
      const closedCounter = buildOrder({ id: 'o-balcao', orderType: 'table', status: 'entregue', tableClosedAt: minutesAgo(5), statusHistory: confirmed(minutesAgo(5)) });
      const findRecentClosedCounterOrders = jest.fn().mockResolvedValue([closedCounter]);
      const { routes } = setup({ orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([delivery]), findRecentClosedCounterOrders } });

      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1', query: { includeCounter: '1' } }, { json });
      expect(json.mock.calls[0][1]).toEqual([
        expect.objectContaining({ id: 'o-delivery', counter: false }),
        expect.objectContaining({ id: 'o-balcao', counter: true }),
      ]);
      const [restaurantId, closedSince] = findRecentClosedCounterOrders.mock.calls[0];
      expect(restaurantId).toBe('r-1');
      // Janela de 3 horas (REQ-1).
      expect(Math.abs(Date.now() - 3 * 3_600_000 - new Date(closedSince).getTime())).toBeLessThan(5_000);

      const oldJson = jest.fn();
      findRecentClosedCounterOrders.mockClear();
      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1' }, { json: oldJson });
      expect(oldJson.mock.calls[0][1]).toEqual([expect.objectContaining({ id: 'o-delivery' })]);
      expect(oldJson.mock.calls[0][1][0]).not.toHaveProperty('counter');
      expect(findRecentClosedCounterOrders).not.toHaveBeenCalled();
    });

    it('AC-1/AC-3: balcão já pronto e balcão aberto aguardando o Pix não aparecem; mesa aberta continua', async () => {
      const ready = buildOrder({ id: 'o-pronto', orderType: 'table', status: 'confirmado', kitchenReadyAt: minutesAgo(1), statusHistory: confirmed(minutesAgo(9)) });
      const awaitingPix = buildOrder({ id: 'o-pix', orderType: 'table', status: 'confirmado', statusHistory: confirmed(minutesAgo(8)) });
      const openCounter = buildOrder({ id: 'o-aberto', orderType: 'table', status: 'confirmado', statusHistory: confirmed(minutesAgo(7)) });
      const table = buildOrder({ id: 'o-mesa', orderType: 'table', tableId: 't-1', status: 'confirmado', statusHistory: confirmed(minutesAgo(6)) });
      const { routes } = setup({
        orderRepository: {
          findActiveByRestaurant: jest.fn().mockResolvedValue([ready, awaitingPix, openCounter, table]),
          findRecentClosedCounterOrders: jest.fn().mockResolvedValue([]),
        },
        paymentRepository: { findManyByOrderIds: jest.fn().mockResolvedValue([buildPayment({ orderId: 'o-pix', status: 'pendente' })]) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1', query: { includeCounter: '1' } }, { json });

      expect((json.mock.calls[0][1] as Array<{ id: string; counter: boolean }>).map((order) => [order.id, order.counter])).toEqual([
        ['o-aberto', true],
        ['o-mesa', false],
      ]);
    });

    it('AC-2: "Pronto" grava kitchenReadyAt no balcão (aberto ou fechado) sem mudar o status', async () => {
      const markKitchenReady = jest.fn().mockResolvedValue(undefined);
      const updateStatus = jest.fn();
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ id: 'o-balcao', orderType: 'table', status: 'entregue' })), markKitchenReady, updateStatus },
      });
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/kitchen/orders/:id/ready'], { restaurantId: 'r-1', params: { id: 'o-balcao' } }, { json });

      expect(markKitchenReady).toHaveBeenCalledWith('o-balcao', 'r-1', expect.any(String));
      expect(updateStatus).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(200, { id: 'o-balcao', kitchenReadyAt: expect.any(String) });
    });

    it.each([
      ['delivery', { orderType: 'delivery' as const, status: 'confirmado' as const }, 400],
      ['mesa', { orderType: 'table' as const, tableId: 't-1', status: 'confirmado' as const }, 400],
      ['balcão cancelado', { orderType: 'table' as const, status: 'cancelado' as const }, 400],
      ['outro restaurante', { orderType: 'table' as const, status: 'entregue' as const, restaurantId: 'r-2' }, 404],
    ])('AC-2: "Pronto" recusa %s', async (_label, fields, statusCode) => {
      const markKitchenReady = jest.fn();
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ id: 'o-1', ...fields })), markKitchenReady } });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/kitchen/orders/:id/ready'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode });
      expect(markKitchenReady).not.toHaveBeenCalled();
    });

    it('AC-2: "Pronto" aceita o papel cozinha e recusa garçom', async () => {
      const { routes } = setup();
      await expect(
        routes['POST /restaurants/me/kitchen/orders/:id/ready'][2]({ operatorRole: 'garcom', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        routes['POST /restaurants/me/kitchen/orders/:id/ready'][2]({ operatorRole: 'cozinha', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).resolves.toBeUndefined();
    });
  });

  describe('specs/0187-kds-cozinha', () => {
    it('AC-1: cozinha é aceito por GET /restaurants/me/kitchen/orders e .../kitchen/stations, mas rejeitado (403) em rotas fora do KDS', async () => {
      const { routes } = setup();

      await expect(
        routes['GET /restaurants/me/kitchen/orders'][2]({ operatorRole: 'cozinha', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).resolves.toBeUndefined();
      await expect(
        routes['GET /restaurants/me/kitchen/stations'][2]({ operatorRole: 'cozinha', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).resolves.toBeUndefined();
      // Pedidos "em geral" (dados completos, inclusive financeiro) continuam fora do alcance de `cozinha`.
      await expect(
        routes['GET /restaurants/me/orders'][2]({ operatorRole: 'cozinha', restaurantId: 'r-1' }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it.each(['garcom', 'motoboy', undefined])('REQ-6/REQ-7: %s não acessa GET /restaurants/me/kitchen/orders (403)', async (operatorRole) => {
      const { routes } = setup();

      await expect(
        routes['GET /restaurants/me/kitchen/orders'][2]({ operatorRole, restaurantId: 'r-1' }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('REQ-9/REQ-10/REQ-20: GET /restaurants/me/kitchen/orders filtra confirmado/emPreparo, ordena por confirmedAt crescente, e nunca inclui dados financeiros/endereço/cliente', async () => {
      const confirmedAt = (iso: string) => [{ status: 'confirmado', changedAt: iso }];
      const orders = [
        buildOrder({ id: 'o-late', status: 'emPreparo', statusHistory: confirmedAt('2026-10-27T12:00:00.000Z') }),
        buildOrder({ id: 'o-early', status: 'confirmado', statusHistory: confirmedAt('2026-10-27T10:00:00.000Z') }),
        buildOrder({ id: 'o-delivered', status: 'entregue', statusHistory: confirmedAt('2026-10-27T09:00:00.000Z') }),
      ];
      const { routes } = setup({ orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue(orders) } });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1' }, { json });

      const response = json.mock.calls[0][1] as Array<{ id: string }>;
      expect(response.map((order) => order.id)).toEqual(['o-early', 'o-late']);
      for (const order of response) {
        expect(order).not.toHaveProperty('total');
        expect(order).not.toHaveProperty('subtotal');
        expect(order).not.toHaveProperty('deliveryFee');
        expect(order).not.toHaveProperty('paymentMethod');
        expect(order).not.toHaveProperty('payment');
        expect(order).not.toHaveProperty('deliveryAddress');
        expect(order).not.toHaveProperty('customer');
      }
    });

    it('REQ-9/AC-7: GET /restaurants/me/kitchen/orders resolve kitchenStation por item ao vivo (produto sem praça cai undefined, "praça Geral")', async () => {
      const order = buildOrder({
        status: 'confirmado',
        items: [
          { id: 'i-1', productId: 'p-chapa', productName: 'X-Burger', quantity: 2, unitPrice: 10, selections: [{ groupName: 'Ponto', optionName: 'Bem passado', priceDelta: 0 }] },
          { id: 'i-2', productId: 'p-sem-praca', productName: 'Guardanapo', quantity: 1, unitPrice: 0 },
        ],
      });
      const { routes } = setup({
        orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([order]) },
        productRepository: {
          listByRestaurant: jest.fn().mockResolvedValue([
            { id: 'p-chapa', kitchenStation: 'Chapa' },
            { id: 'p-sem-praca' },
          ]),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1' }, { json });

      const [response] = json.mock.calls[0][1] as Array<{ items: Array<{ productId: string; kitchenStation?: string; selections: unknown[] }> }>;
      expect(response.items).toEqual([
        expect.objectContaining({ productId: 'p-chapa', kitchenStation: 'Chapa', selections: [{ groupName: 'Ponto', optionName: 'Bem passado' }] }),
        expect.objectContaining({ productId: 'p-sem-praca', kitchenStation: undefined }),
      ]);
    });

    it('REQ-8: GET /restaurants/me/kitchen/stations devolve as praças distintas em uso, ordenadas, sem repetição nem vazio', async () => {
      const { routes } = setup({
        productRepository: {
          listByRestaurant: jest.fn().mockResolvedValue([
            { id: 'p1', kitchenStation: 'Bebida' },
            { id: 'p2', kitchenStation: 'Chapa' },
            { id: 'p3', kitchenStation: 'Bebida' },
            { id: 'p4', kitchenStation: '' },
            { id: 'p5' },
          ]),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/kitchen/stations'], { restaurantId: 'r-1' }, { json });

      expect(json).toHaveBeenCalledWith(200, { stations: ['Bebida', 'Chapa'] });
    });

    it('REQ-15/AC-5: cozinha avança confirmado -> emPreparo via PATCH /restaurants/me/orders/:id/status (mesma rota do Kanban)', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado' })) },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/status'],
        { restaurantId: 'r-1', operatorRole: 'cozinha', params: { id: 'o-1' }, body: { status: 'emPreparo' } },
        { json },
      );

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'emPreparo', 'r-1');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ status: 'emPreparo' }));
    });

    it.each(['saiuParaEntrega', 'entregue', 'cancelado', 'aguardandoConfirmacao'])(
      'REQ-7/REQ-17: cozinha não pode avançar pedido fora da janela confirmado/emPreparo (status atual: %s) — 403',
      async (status) => {
        const { orderRepository, routes } = setup({
          orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status })) },
        });

        await expect(
          runOperatorChain(
            routes['PATCH /restaurants/me/orders/:id/status'],
            { restaurantId: 'r-1', operatorRole: 'cozinha', params: { id: 'o-1' }, body: { status: 'entregue' } },
            { json: jest.fn() },
          ),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
      },
    );
  });

  // specs/0121-integracao-uber-entregas REQ-6 — chamado pelo webhook da Uber Direct quando a
  // entrega é marcada como "delivered" (fora do fluxo normal de PATCH /status, que é só do
  // operador logado).
  // specs/0235 — requisitos da homologação do iFood.
  describe('specs/0235 — iFood: pronto/despacho, negociação e sincronização', () => {
    const MockedIFoodAuthService = IFoodAuthService as jest.MockedClass<typeof IFoodAuthService>;
    const MockedIFoodClient = IFoodClient as jest.MockedClass<typeof IFoodClient>;
    const ifoodRestaurant = () => buildRestaurant({ ifoodMerchantId: 'merchant-1', ifoodClientId: 'client-1', ifoodClientSecret: 'secret-1' });

    beforeEach(() => {
      MockedIFoodAuthService.prototype.getAccessToken = jest.fn().mockResolvedValue('token-1');
      MockedIFoodClient.prototype.readyToPickup = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.dispatch = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.acceptDispute = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.rejectDispute = jest.fn().mockResolvedValue(undefined);
      MockedIFoodClient.prototype.requestCancellation = jest.fn().mockResolvedValue(undefined);
    });

    async function markOutForDelivery(orderOverrides: Record<string, unknown>) {
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'emPreparo', ...orderOverrides })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'saiuParaEntrega', ...orderOverrides })),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(ifoodRestaurant()) },
      });
      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'saiuParaEntrega' } }, { json: jest.fn() });
    }

    it('AC-1: entrega própria → readyToPickup e depois dispatch', async () => {
      await markOutForDelivery({ orderType: 'delivery' });
      expect(MockedIFoodClient.prototype.readyToPickup).toHaveBeenCalledWith('token-1', 'o-1');
      expect(MockedIFoodClient.prototype.dispatch).toHaveBeenCalledWith('token-1', 'o-1');
      expect((MockedIFoodClient.prototype.readyToPickup as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((MockedIFoodClient.prototype.dispatch as jest.Mock).mock.invocationCallOrder[0]);
    });

    it.each([
      ['retirada', { orderType: 'pickup' }],
      ['entrega feita pelo iFood', { orderType: 'delivery', ifoodDeliveredBy: 'IFOOD' }],
    ])('AC-1: %s → só readyToPickup', async (_label, overrides) => {
      await markOutForDelivery(overrides);
      expect(MockedIFoodClient.prototype.readyToPickup).toHaveBeenCalled();
      expect(MockedIFoodClient.prototype.dispatch).not.toHaveBeenCalled();
    });

    it('pedido que não é do iFood não chama o iFood ao sair para entrega', async () => {
      await markOutForDelivery({ source: undefined });
      expect(MockedIFoodClient.prototype.readyToPickup).not.toHaveBeenCalled();
    });

    it('AC-4: CAN cancela o pedido local sem chamar o iFood de volta', async () => {
      const { controller, orderRepository } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })) } });

      await controller.applyMarketplaceStatus('o-1', 'cancelado', 'Cancelado no iFood');

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', 'confirmado', 'cancelado', 'r-1', 'Cancelado no iFood');
      expect(MockedIFoodClient.prototype.requestCancellation).not.toHaveBeenCalled();
    });

    it('AC-4: CON com o pedido confirmado avança etapa por etapa até entregue, sem avisar o iFood', async () => {
      const { controller, orderRepository } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })) } });

      await controller.applyMarketplaceStatus('o-1', 'entregue');

      expect((orderRepository.transitionStatus as jest.Mock).mock.calls.map((call) => [call[1], call[2]])).toEqual([
        ['confirmado', 'emPreparo'],
        ['emPreparo', 'saiuParaEntrega'],
        ['saiuParaEntrega', 'entregue'],
      ]);
      expect(MockedIFoodClient.prototype.readyToPickup).not.toHaveBeenCalled();
    });

    it('AC-4: CFM de pedido já confirmado não muda nada', async () => {
      const { controller, orderRepository } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', status: 'confirmado' })) } });
      await controller.applyMarketplaceStatus('o-1', 'confirmado');
      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
    });

    const pendingDispute = (extra: Record<string, unknown> = {}) => ({ disputeId: 'd-1', status: 'pending', ...extra });

    it('AC-2: aceitar com motivo da lista do iFood responde ao iFood e marca como aceita', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', ifoodDispute: pendingDispute({ acceptReasons: ['R1'] }) })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(ifoodRestaurant()) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/ifood-dispute/accept'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'R1' } }, { json });

      expect(MockedIFoodClient.prototype.acceptDispute).toHaveBeenCalledWith('token-1', 'd-1', 'R1');
      expect(orderRepository.updateIFoodDispute).toHaveBeenCalledWith('o-1', expect.objectContaining({ disputeId: 'd-1', status: 'accepted' }));
      expect(json).toHaveBeenCalledWith(200, expect.anything());
    });

    it('aceitar sem motivo quando o iFood mandou lista: 400', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', ifoodDispute: pendingDispute({ acceptReasons: ['R1'] }) })) } });
      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/ifood-dispute/accept'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: {} }, { json: jest.fn() }),
      ).rejects.toThrow('Escolha um dos motivos de aceite enviados pelo iFood');
    });

    it('recusar responde ao iFood com o motivo e marca como recusada', async () => {
      const { orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', ifoodDispute: pendingDispute() })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(ifoodRestaurant()) },
      });

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/ifood-dispute/reject'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Pedido já saiu' } }, { json: jest.fn() });

      expect(MockedIFoodClient.prototype.rejectDispute).toHaveBeenCalledWith('token-1', 'd-1', 'Pedido já saiu');
      expect(orderRepository.updateIFoodDispute).toHaveBeenCalledWith('o-1', expect.objectContaining({ status: 'rejected' }));
    });

    it('iFood recusou a resposta (prazo acabou): mensagem clara e nada muda aqui', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedIFoodClient.prototype.rejectDispute = jest.fn().mockRejectedValue(new Error('iFood 409'));
      const { orderRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood', ifoodDispute: pendingDispute() })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(ifoodRestaurant()) },
      });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/ifood-dispute/reject'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'x' } }, { json: jest.fn() }),
      ).rejects.toThrow('O iFood não aceitou a resposta agora');
      expect(orderRepository.updateIFoodDispute).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('sem negociação pendente: 400', async () => {
      const { routes } = setup({ orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ source: 'ifood' })) } });
      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/ifood-dispute/reject'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'x' } }, { json: jest.fn() }),
      ).rejects.toThrow('não tem pedido de cancelamento do iFood');
    });
  });

  describe('markDeliveredViaExternalCourier (specs/0121-integracao-uber-entregas REQ-6)', () => {
    it('AC-5: pedido em "saiuParaEntrega" avança pra "entregue" e roda os mesmos efeitos colaterais (WhatsApp/caixa)', async () => {
      const { controller, orderRepository, whatsAppNotificationService, cashRegisterService } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })) },
      });

      await controller.markDeliveredViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', 'saiuParaEntrega', 'entregue', 'r-1');
      expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalled();
      expect(cashRegisterService.addAutomaticEntry).toHaveBeenCalled();
    });

    it('pedido ainda em "emPreparo" (transição inválida) é um no-op silencioso, nunca força o avanço', async () => {
      const { controller, orderRepository, whatsAppNotificationService } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
      });

      await controller.markDeliveredViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
      expect(whatsAppNotificationService.sendOrderStatusUpdate).not.toHaveBeenCalled();
    });

    it('pedido de outro restaurante nunca é alterado', async () => {
      const { controller, orderRepository } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega', restaurantId: 'r-2' })) },
      });

      await controller.markDeliveredViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
    });

    it('specs/0121 T016: aviso simultâneo que perdeu a corrida (já entregue por outro) não repete WhatsApp/caixa', async () => {
      const { controller, orderRepository, whatsAppNotificationService, cashRegisterService } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'saiuParaEntrega' })),
          transitionStatus: jest.fn().mockResolvedValue(null),
        },
      });

      await controller.markDeliveredViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).toHaveBeenCalledTimes(1);
      expect(whatsAppNotificationService.sendOrderStatusUpdate).not.toHaveBeenCalled();
      expect(cashRegisterService.addAutomaticEntry).not.toHaveBeenCalled();
    });
  });

  describe('markOutForDeliveryViaExternalCourier (specs/0121 T013)', () => {
    it('pedido em "emPreparo" vai pra "saiuParaEntrega" com os efeitos colaterais (WhatsApp)', async () => {
      const { controller, orderRepository, whatsAppNotificationService } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })) },
      });

      await controller.markOutForDeliveryViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', 'emPreparo', 'saiuParaEntrega', 'r-1');
      expect(whatsAppNotificationService.sendOrderStatusUpdate).toHaveBeenCalled();
    });

    it.each(['saiuParaEntrega', 'entregue', 'cancelado', 'confirmado'])('pedido em "%s" é no-op', async (status) => {
      const { controller, orderRepository } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status })) },
      });

      await controller.markOutForDeliveryViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
    });

    it('pedido de outro restaurante nunca é alterado', async () => {
      const { controller, orderRepository } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo', restaurantId: 'r-2' })) },
      });

      await controller.markOutForDeliveryViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).not.toHaveBeenCalled();
    });

    it('specs/0121 T016: aviso simultâneo que perdeu a corrida (já saiu por outro) não repete o WhatsApp', async () => {
      const { controller, orderRepository, whatsAppNotificationService } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'emPreparo' })),
          transitionStatus: jest.fn().mockResolvedValue(null),
        },
      });

      await controller.markOutForDeliveryViaExternalCourier('o-1', 'r-1');

      expect(orderRepository.transitionStatus).toHaveBeenCalledTimes(1);
      expect(whatsAppNotificationService.sendOrderStatusUpdate).not.toHaveBeenCalled();
    });
  });

  describe('specs/0226 Parte B — Pix pelo Mercado Pago', () => {
    const MockedMercadoPagoClient = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;
    const ANA = { id: 'customer-1', name: 'APRO Silva', email: 'ana@exemplo.com', phone: '85984224877' };

    function platformConfig(mercadoPagoEnabled: boolean): IPlatformConfigRepository {
      return {
        isAsaasIntegrationEnabled: jest.fn().mockResolvedValue(true),
        isMercadoPagoIntegrationEnabled: jest.fn().mockResolvedValue(mercadoPagoEnabled),
        isIfoodIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isNinetyNineFoodIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isKeetaIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isLalamoveIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isRappiIntegrationEnabled: jest.fn().mockResolvedValue(false),
        isKdsAppEnabled: jest.fn().mockResolvedValue(false),
        isComandaAppEnabled: jest.fn().mockResolvedValue(false),
      } as unknown as IPlatformConfigRepository;
    }

    beforeEach(() => {
      MockedMercadoPagoClient.mockClear();
      MockedMercadoPagoClient.prototype.createPixOrder = jest.fn().mockResolvedValue({ id: 'ORD01ABC', status: 'action_required', qrCode: '00020101...copia-e-cola-mp' });
      MockedMercadoPagoClient.prototype.refundOrder = jest.fn().mockResolvedValue(undefined);
      MockedMercadoPagoClient.prototype.cancelOrder = jest.fn().mockResolvedValue(undefined);
      (AsaasClient as jest.MockedClass<typeof AsaasClient>).prototype.refundCharge = jest.fn().mockResolvedValue(undefined);
    });

    it('AC-B1: restaurante vinculado gera o Pix no Mercado Pago com o token dele, total do pedido, e-mail e primeiro nome do cliente, 30 min e chave fixa', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue(ANA) },
        platformConfigRepository: platformConfig(true),
      });

      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.createPixOrder).toHaveBeenCalledWith('token-restaurante', {
        orderId: 'o-1',
        amount: expect.any(Number),
        payerEmail: 'ana@exemplo.com',
        payerFirstName: 'APRO',
        expirationTime: 'PT30M',
        idempotencyKey: 'pix-o-1',
      });
      expect(paymentRepository.setMercadoPagoPixDetails).toHaveBeenCalledWith('o-1', { externalReference: 'ORD01ABC', pixPayload: '00020101...copia-e-cola-mp' });
    });

    // specs/0226 REQ-B11 — achado no teste em produção (25/11/2026, pedido #239): cliente
    // cadastrado só com nome e WhatsApp não tem e-mail, e o Pix caía na chave manual.
    it('AC-B11: cliente sem e-mail gera o Pix no Mercado Pago com o e-mail técnico do cliente, sem cair na chave manual', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...ANA, email: undefined }) },
        platformConfigRepository: platformConfig(true),
      });

      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.createPixOrder).toHaveBeenCalledWith(
        'token-restaurante',
        expect.objectContaining({ payerEmail: 'cliente-customer-1@bsdelivery.com.br', payerFirstName: 'APRO' }),
      );
      expect(paymentRepository.setMercadoPagoPixDetails).toHaveBeenCalledWith('o-1', { externalReference: 'ORD01ABC', pixPayload: '00020101...copia-e-cola-mp' });
    });

    it('AC-B11: e-mail só com espaços também usa o e-mail técnico', async () => {
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue({ ...ANA, email: '   ' }) },
        platformConfigRepository: platformConfig(true),
      });

      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.createPixOrder).toHaveBeenCalledWith('token-restaurante', expect.objectContaining({ payerEmail: 'cliente-customer-1@bsdelivery.com.br' }));
    });

    it('AC-B5: restaurante sem chave manual, só com Mercado Pago, aceita Pix', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue(ANA) },
        platformConfigRepository: platformConfig(true),
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
      expect(paymentRepository.setMercadoPagoPixDetails).toHaveBeenCalled();
    });

    // specs/0226 T021 — achado do QA (03/12/2026, pedido #41): order criada como `processing`, sem o código Pix.
    describe('T021: order criada sem código Pix', () => {
      let errorSpy: jest.SpyInstance;
      beforeEach(() => {
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        MockedMercadoPagoClient.prototype.createPixOrder = jest.fn().mockResolvedValue({ id: 'ORD01ABC', status: 'processing' });
      });
      afterEach(() => errorSpy.mockRestore());

      async function createOrder() {
        const context = setup({
          restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
          customerRepository: { findById: jest.fn().mockResolvedValue(ANA) },
          platformConfigRepository: platformConfig(true),
        });
        const json = jest.fn();
        await runAuthenticatedChain(context.routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json });
        expect(json).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
        return context;
      }

      it('guarda o id antes de esperar e salva o código quando ele aparece, sem cancelar', async () => {
        MockedMercadoPagoClient.prototype.waitForPixCode = jest.fn().mockResolvedValue('000201-codigo');
        MockedMercadoPagoClient.prototype.cancelOrder = jest.fn();
        const { paymentRepository } = await createOrder();
        expect(paymentRepository.setMercadoPagoPixReference).toHaveBeenCalledWith('o-1', 'ORD01ABC');
        expect((paymentRepository.setMercadoPagoPixReference as jest.Mock).mock.invocationCallOrder[0])
          .toBeLessThan((MockedMercadoPagoClient.prototype.waitForPixCode as jest.Mock).mock.invocationCallOrder[0]);
        expect(paymentRepository.setMercadoPagoPixDetails).toHaveBeenCalledWith('o-1', { externalReference: 'ORD01ABC', pixPayload: '000201-codigo' });
        expect(MockedMercadoPagoClient.prototype.cancelOrder).not.toHaveBeenCalled();
      });

      it('sem código: cancela a order no Mercado Pago e o pagamento volta a ser Pix manual', async () => {
        MockedMercadoPagoClient.prototype.waitForPixCode = jest.fn().mockResolvedValue(undefined);
        MockedMercadoPagoClient.prototype.cancelOrder = jest.fn().mockResolvedValue(undefined);
        const { paymentRepository } = await createOrder();
        expect(MockedMercadoPagoClient.prototype.cancelOrder).toHaveBeenCalledWith('token-restaurante', 'ORD01ABC');
        expect(paymentRepository.clearMercadoPagoPixReference).toHaveBeenCalledWith('o-1', 'ORD01ABC');
        expect(paymentRepository.setMercadoPagoPixDetails).not.toHaveBeenCalled();
      });

      it('se o cancelamento falhar, mantém a order vinculada (o aviso de pagamento precisa encontrá-la)', async () => {
        MockedMercadoPagoClient.prototype.waitForPixCode = jest.fn().mockResolvedValue(undefined);
        MockedMercadoPagoClient.prototype.cancelOrder = jest.fn().mockRejectedValue(new Error('409'));
        const { paymentRepository } = await createOrder();
        expect(paymentRepository.setMercadoPagoPixReference).toHaveBeenCalledWith('o-1', 'ORD01ABC');
        expect(paymentRepository.clearMercadoPagoPixReference).not.toHaveBeenCalled();
      });
    });

    it('switch do Mercado Pago desligado na plataforma: usa a chave manual, sem chamar o Mercado Pago', async () => {
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', pixKey: '11999999999' })) },
        customerRepository: { findById: jest.fn().mockResolvedValue(ANA) },
        platformConfigRepository: platformConfig(false),
      });

      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.createPixOrder).not.toHaveBeenCalled();
      expect(paymentRepository.setMercadoPagoPixDetails).not.toHaveBeenCalled();
    });

    it('D4: falha do Mercado Pago não derruba o pedido — GET /orders/:id cai na chave Pix manual', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedMercadoPagoClient.prototype.createPixOrder = jest.fn().mockRejectedValue(new Error('Mercado Pago API respondeu 500'));
      const restaurant = buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', pixKey: '11999999999' });
      const { paymentRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(restaurant) },
        customerRepository: { findById: jest.fn().mockResolvedValue(ANA) },
        platformConfigRepository: platformConfig(true),
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });
      const createJson = jest.fn();
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'pix' }), user: { uid: 'customer-1' } }, { json: createJson });
      expect(createJson).toHaveBeenCalledWith(201, expect.objectContaining({ id: 'o-1' }));
      expect(paymentRepository.setMercadoPagoPixDetails).not.toHaveBeenCalled();

      const detailJson = jest.fn();
      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: detailJson });
      expect(detailJson).toHaveBeenCalledWith(200, expect.objectContaining({ pixCode: expect.stringContaining('11999999999') }));
    });

    it('GET /orders/:id mostra o copia e cola do Mercado Pago (não o da chave manual)', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', pixPayload: '00020101...copia-e-cola-mp' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ pixKey: '11999999999' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['GET /orders/:id'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ pixCode: '00020101...copia-e-cola-mp' }));
    });

    it('AC-B3: Pix do Mercado Pago já pago e pedido cancelado pelo cliente → estorno da order no Mercado Pago (Asaas não é chamado)', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'aprovado', externalReference: 'ORD01ABC' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante', asaasApiKey: 'key-subconta' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(MockedMercadoPagoClient.prototype.refundOrder).toHaveBeenCalledWith('token-restaurante', 'ORD01ABC');
      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
      expect((AsaasClient as jest.MockedClass<typeof AsaasClient>).prototype.refundCharge).not.toHaveBeenCalled();
    });

    it('AC-B4: Pix do Mercado Pago ainda não pago e pedido cancelado pelo operador → cobrança cancelada no Mercado Pago', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'pendente', externalReference: 'ORD01ABC' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.cancelOrder).toHaveBeenCalledWith('token-restaurante', 'ORD01ABC');
      expect(MockedMercadoPagoClient.prototype.refundOrder).not.toHaveBeenCalled();
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
    });

    // specs/0271 AC-5 — mesmo caminho para o Pix gerado no PDV (pedido `operador-web`, retirada).
    it('specs/0271 AC-5: cancelar pedido do PDV com Pix do Mercado Pago pendente cancela a cobrança', async () => {
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', source: 'operador-web', orderType: 'pickup' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'pendente', externalReference: 'ORD-PDV' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.cancelOrder).toHaveBeenCalledWith('token-restaurante', 'ORD-PDV');
    });

    it('falha no estorno do Mercado Pago é logada e não desfaz o cancelamento', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedMercadoPagoClient.prototype.refundOrder = jest.fn().mockRejectedValue(new Error('saldo insuficiente'));
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'aprovado', externalReference: 'ORD01ABC' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.anything());
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('resolver manualmente'), expect.any(Error));
    });

    // specs/0226 REQ-B12 (achado no QA em hml, 04/12/2026, pedido #61 da pizzaria).
    it('AC-B12: PATCH .../payment/confirm rejeita (409) Pix pendente de pedido cancelado', async () => {
      const { paymentRepository, whatsAppNotificationService, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', status: 'cancelado' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'pendente' })) },
      });

      await expect(
        runOperatorChain(
          routes['PATCH /restaurants/me/orders/:id/payment/confirm'],
          { restaurantId: 'r-1', params: { id: 'o-1' } },
          { json: jest.fn() },
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(paymentRepository.markAsApproved).not.toHaveBeenCalled();
      expect(whatsAppNotificationService.sendPaymentConfirmedMessage).not.toHaveBeenCalled();
    });

    it('AC-B13: cancelar pela retaguarda pedido com Pix pendente → cobrança cancelada no Mercado Pago e pagamento cancelado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', provider: 'mercadopago', status: 'pendente', externalReference: 'ORD01ABC' })) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'Cliente desistiu' } },
        { json: jest.fn() },
      );

      expect(MockedMercadoPagoClient.prototype.cancelOrder).toHaveBeenCalledWith('token-restaurante', 'ORD01ABC');
      expect(paymentRepository.markAsCancelledIfPending).toHaveBeenCalledWith('o-1');
      // a cobrança é cancelada antes (ela procura o pagamento ainda pendente)
      expect((MockedMercadoPagoClient.prototype.cancelOrder as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
        (paymentRepository.markAsCancelledIfPending as jest.Mock).mock.invocationCallOrder[0],
      );
    });

    it('AC-B13: cliente cancela pedido com Pix da chave manual pendente → pagamento cancelado', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(paymentRepository.markAsCancelledIfPending).toHaveBeenCalledWith('o-1');
    });

    it('AC-B13: pedido em dinheiro cancelado → pagamento não é mexido', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'cash' })) },
      });

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json: jest.fn() });

      expect(paymentRepository.markAsCancelledIfPending).not.toHaveBeenCalled();
    });

    it('AC-B13: falha ao marcar o pagamento como cancelado é logada e não desfaz o cancelamento', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'pendente' })),
          markAsCancelledIfPending: jest.fn().mockRejectedValue(new Error('mongo fora')),
        },
      });
      const json = jest.fn();

      await runAuthenticatedChain(routes['PATCH /orders/:id/cancel'], { params: { id: 'o-1' }, user: { uid: 'customer-1' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.anything());
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Pix pendente'), expect.any(Error));
    });
  });

  // specs/0226 T020 (achado na homologação, item 2c — hamburgueria #9: 401 do Mercado Pago no estorno do cartão e
  // ninguém ficava sabendo) — a falha do estorno automático marca o pagamento e a retaguarda avisa o operador.
  describe('specs/0226 T020 — estorno automático que falha fica marcado como pendente', () => {
    const MockedMp = MercadoPagoClient as jest.MockedClass<typeof MercadoPagoClient>;
    const MockedAsaas = AsaasClient as jest.MockedClass<typeof AsaasClient>;

    it('cartão online do Mercado Pago: estorno recusado (401) marca o pagamento e o pedido continua cancelado', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedMp.prototype.refundPayment = jest.fn().mockRejectedValue(new Error('Mercado Pago API (POST /v1/payments/1/refunds) respondeu 401'));
      const markRefundFailed = jest.fn().mockResolvedValue(buildPayment());
      const { paymentRepository, orderRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'cancelado' })),
        },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: '192732502932', provider: 'mercadopago' })),
          markRefundFailed,
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json: jest.fn() });

      expect(orderRepository.transitionStatus).toHaveBeenCalledWith('o-1', expect.any(String), 'cancelado', 'r-1', 'teste');
      expect(markRefundFailed).toHaveBeenCalledWith('o-1', expect.stringContaining('Mercado Pago: Mercado Pago API (POST /v1/payments/1/refunds) respondeu 401'));
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('Pix do Asaas: estorno que falha também fica marcado', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedAsaas.prototype.refundCharge = jest.fn().mockRejectedValue(new Error('Asaas fora'));
      const markRefundFailed = jest.fn().mockResolvedValue(buildPayment());
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', status: 'cancelado' })),
        },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'aprovado', externalReference: 'pay_1', provider: 'asaas' })),
          markRefundFailed,
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ asaasApiKey: 'key-subconta' })) },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json: jest.fn() });

      expect(markRefundFailed).toHaveBeenCalledWith('o-1', 'Asaas: Asaas fora');
      errorSpy.mockRestore();
    });

    it('estorno que funciona não marca nada', async () => {
      MockedMp.prototype.refundPayment = jest.fn().mockResolvedValue(undefined);
      const markRefundFailed = jest.fn();
      const { paymentRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'confirmado' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'cancelado' })),
        },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: 'mp-1', provider: 'mercadopago' })),
          markRefundFailed,
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token-restaurante' })) },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json: jest.fn() });

      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
      expect(markRefundFailed).not.toHaveBeenCalled();
    });

    it('a lista de pedidos da retaguarda mostra payment.refundPending enquanto não for resolvido', async () => {
      const { routes } = setup({
        orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([buildOrder({ id: 'o-1', paymentMethod: 'creditCardOnline', status: 'cancelado' })]) },
        paymentRepository: {
          findManyByOrderIds: jest.fn().mockResolvedValue([
            buildPayment({ orderId: 'o-1', method: 'creditCardOnline', status: 'aprovado', provider: 'mercadopago', refundFailedAt: '2026-12-01T18:01:16.000Z' }),
          ]),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

      const [, payload] = json.mock.calls[0] as [number, Record<string, unknown>[]];
      expect(payload[0]).toMatchObject({ payment: { method: 'creditCardOnline', status: 'aprovado', provider: 'mercadopago', refundPending: true } });
    });

    // specs/0226 T022 — bug B09 do QA: a coluna "Cancelado" vem desta rota.
    it('T022: a lista do dia (coluna "Cancelado") também mostra payment.refundPending', async () => {
      const { routes } = setup({
        orderRepository: { findByRestaurantBetween: jest.fn().mockResolvedValue([buildOrder({ id: 'o-1', paymentMethod: 'creditCardOnline', status: 'cancelado' })]) },
        paymentRepository: {
          findManyByOrderIds: jest.fn().mockResolvedValue([
            buildPayment({ orderId: 'o-1', method: 'creditCardOnline', status: 'aprovado', provider: 'mercadopago', refundFailedAt: '2026-12-01T18:01:16.000Z' }),
          ]),
        },
      });
      const json = jest.fn();

      await runOperatorChain(
        routes['GET /restaurants/me/orders/map'],
        { restaurantId: 'r-1', query: { from: '2026-12-01T03:00:00.000Z', to: '2026-12-02T03:00:00.000Z' } },
        { json },
      );

      expect(json).toHaveBeenCalledWith(200, [expect.objectContaining({ payment: expect.objectContaining({ refundPending: true }) })]);
    });

    // specs/0226 T027 — bug B10 do QA (#41).
    it.each([
      ['sem código e sem chave manual avisa', {}, {}, { pixKey: undefined }, true],
      ['com a chave manual não avisa', {}, {}, { pixKey: 'chave@loja.com' }, false],
      ['com o código do Mercado Pago não avisa', {}, { pixPayload: '000201' }, { pixKey: undefined }, false],
      ['já pago não avisa', {}, { status: 'aprovado' }, { pixKey: undefined }, false],
      ['cancelado não avisa', { status: 'cancelado' }, {}, { pixKey: undefined }, false],
      ['recém-criado ainda não avisa', { createdAt: new Date().toISOString() }, {}, { pixKey: undefined }, false],
      ['pedido do PDV não avisa', { source: 'operador-web' }, {}, { pixKey: undefined }, false],
    ])('T027: %s', async (_name, orderPatch, paymentPatch, restaurantPatch, expected) => {
      const { routes } = setup({
        orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue([buildOrder({ id: 'o-1', restaurantId: 'r-1', paymentMethod: 'pix', status: 'aguardandoConfirmacao', createdAt: new Date(Date.now() - 60_000).toISOString(), ...orderPatch } as never)]) },
        paymentRepository: { findManyByOrderIds: jest.fn().mockResolvedValue([buildPayment({ orderId: 'o-1', method: 'pix', status: 'pendente', ...paymentPatch } as never)]) },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ id: 'r-1', ...restaurantPatch } as never)) },
      });
      const json = jest.fn();

      await runOperatorChain(routes['GET /restaurants/me/orders'], { restaurantId: 'r-1' }, { json });

      const [, payload] = json.mock.calls[0] as [number, { payment: { pixCodeMissing?: boolean } }[]];
      expect(payload[0].payment.pixCodeMissing ?? false).toBe(expected);
    });

    it('T022: cartão do Mercado Pago com a loja desvinculada também fica pendente', async () => {
      const markRefundFailed = jest.fn().mockResolvedValue(buildPayment());
      const { routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'confirmado' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: '1', provider: 'mercadopago' })),
          markRefundFailed,
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: undefined })) },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json: jest.fn() });

      expect(markRefundFailed).toHaveBeenCalledWith('o-1', expect.stringContaining('não está mais vinculado'));
    });

    it('T023: estorno que falhou não lança a saída no caixa ao cancelar', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      MockedMp.prototype.refundPayment = jest.fn().mockRejectedValue(new Error('401'));
      let payment: Record<string, unknown> = buildPayment({ method: 'creditCardOnline', status: 'aprovado', externalReference: '1', provider: 'mercadopago' });
      const { cashRegisterService, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'confirmado' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockImplementation(() => Promise.resolve(payment)),
          markRefundFailed: jest.fn().mockImplementation(() => {
            payment = { ...payment, refundFailedAt: '2026-12-03T11:38:53.000Z' };
            return Promise.resolve(payment);
          }),
        },
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ mercadoPagoAccessToken: 'token' })) },
      });

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json: jest.fn() });

      expect(cashRegisterService.addAutomaticReversalEntry).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('T028: falha ao consultar o estorno pendente não interrompe o cancelamento', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const { cashRegisterService, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'pix', status: 'confirmado' })) },
        paymentRepository: {
          // Só a consulta do estorno pendente falha; as tentativas de estorno antes dela leem normalmente.
          findByOrderId: jest.fn().mockImplementation(() =>
            new Error().stack?.includes('isRefundPending') ? Promise.reject(new Error('banco fora')) : Promise.resolve(null),
          ),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/cancel'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { reason: 'teste' } }, { json });

      expect(json).toHaveBeenCalledWith(200, expect.anything());
      expect(cashRegisterService.addAutomaticReversalEntry).toHaveBeenCalledTimes(1);
      errorSpy.mockRestore();
    });

    it.each([
      ['passou por confirmado: lança a saída', 'confirmado' as const, 1],
      ['nunca foi confirmado: não houve entrada, não lança', 'aguardandoConfirmacao' as const, 0],
    ])('T023: "Já devolvi" — %s', async (_label, previousStatus, calls) => {
      const { cashRegisterService, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(
            buildOrder({ paymentMethod: 'pix', status: 'cancelado', statusHistory: [{ status: previousStatus, changedAt: '2026-12-03T11:37:38.000Z' }] }),
          ),
        },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'aprovado', refundFailedAt: '2026-12-03T11:38:53.000Z' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'estornado' })),
        },
      });

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/payment/refund-resolved'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() });

      expect(cashRegisterService.addAutomaticReversalEntry).toHaveBeenCalledTimes(calls);
    });

    it('T023: se o caixa falhar no "Já devolvi", o aviso continua (não marca como estornado)', async () => {
      const { cashRegisterService, paymentRepository, routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(
            buildOrder({ paymentMethod: 'pix', status: 'cancelado', statusHistory: [{ status: 'confirmado', changedAt: '2026-12-03T11:37:38.000Z' }] }),
          ),
        },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'pix', status: 'aprovado', refundFailedAt: '2026-12-03T11:38:53.000Z' })),
        },
      });
      (cashRegisterService.addAutomaticReversalEntry as jest.Mock).mockRejectedValue(new Error('banco fora'));

      await expect(
        runOperatorChain(routes['POST /restaurants/me/orders/:id/payment/refund-resolved'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toThrow('banco fora');
      expect(paymentRepository.markAsRefunded).not.toHaveBeenCalled();
    });

    it('"Já devolvi": marca como estornado; sem estorno pendente responde 409', async () => {
      const { paymentRepository, routes } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'cancelado' })) },
        paymentRepository: {
          findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado', refundFailedAt: '2026-12-01T18:01:16.000Z' })),
          markAsRefunded: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'estornado' })),
        },
      });
      const json = jest.fn();

      await runOperatorChain(routes['POST /restaurants/me/orders/:id/payment/refund-resolved'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json });

      expect(paymentRepository.markAsRefunded).toHaveBeenCalledWith('o-1');
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ payment: { method: 'creditCardOnline', status: 'estornado' } }));

      const { routes: routes2 } = setup({
        orderRepository: { findById: jest.fn().mockResolvedValue(buildOrder({ paymentMethod: 'creditCardOnline', status: 'cancelado' })) },
        paymentRepository: { findByOrderId: jest.fn().mockResolvedValue(buildPayment({ method: 'creditCardOnline', status: 'aprovado' })) },
      });
      await expect(
        runOperatorChain(routes2['POST /restaurants/me/orders/:id/payment/refund-resolved'], { restaurantId: 'r-1', params: { id: 'o-1' } }, { json: jest.fn() }),
      ).rejects.toThrow('Este pedido não tem estorno pendente');
    });
  });

  // specs/0241 AC-1 — cancelamento pelo operador fica no registro de atividades, com quem e o motivo.
  describe('specs/0241: registro de atividades', () => {
    afterEach(() => configureAuditRecorder(null));

    it('AC-1: cancelar grava quem cancelou, o pedido e o motivo', async () => {
      const create = jest.fn().mockResolvedValue(undefined);
      configureAuditRecorder({ create, list: jest.fn() });
      const { routes } = setup({
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', orderNumber: 45, total: 52.9, paymentMethod: 'pix' })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'cancelado', orderNumber: 45 })),
        },
      });

      await runOperatorChain(
        routes['PATCH /restaurants/me/orders/:id/cancel'],
        { restaurantId: 'r-1', operatorId: 'op-9', operatorRole: 'financeiro', operatorName: 'Caixa Ana', params: { id: 'o-1' }, body: { reason: 'cliente desistiu' } },
        { json: jest.fn() },
      );

      expect(create).toHaveBeenCalledWith(expect.objectContaining({
        actor: expect.objectContaining({ operatorId: 'op-9', name: 'Caixa Ana', role: 'financeiro' }),
        area: 'pedidos',
        action: 'order.cancelled',
        description: 'Cancelou o pedido #45 (R$\u00a052,90, Pix)',
        reason: 'cliente desistiu',
        target: { type: 'order', id: 'o-1', label: 'Pedido #45' },
      }));
    });
  });

  describe('specs/0365 cardápio do dia no pedido agendado', () => {
    const scheduling = { enabled: true, mode: 'optional' as const, minAdvanceMinutes: 0, maxDaysAhead: 30, slotIntervalMinutes: 30, allowWhenClosed: true, printTiming: 'beforeTime' as const, printMinutesBefore: 60 };
    const futureSlot = () => {
      const slot = new Date(Date.now() + 2 * 24 * 3_600_000);
      slot.setUTCMinutes(slot.getUTCMinutes() < 30 ? 30 : 60, 0, 0);
      return slot.toISOString();
    };
    const pizza = (overrides: Record<string, unknown> = {}) => ({ id: 'p-1', restaurantId: 'r-1', name: 'Pizza', price: 25, additionalGroups: [], menuCategoryId: 'c-1', ...overrides });
    const otherDay = (instant: Date) => {
      const day = getRestaurantLocalTime(instant).dayOfWeek;
      return day === 'monday' ? 'tuesday' : 'monday';
    };

    it('AC-5: agendado com produto do dia agendado → cria o pedido', async () => {
      const scheduledFor = futureSlot();
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
        productRepository: { findById: jest.fn().mockResolvedValue(pizza({ activeDays: [getRestaurantLocalTime(new Date(scheduledFor)).dayOfWeek] })) },
      });
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor }), user: { uid: 'customer-1' } }, { json: jest.fn() });
      expect(orderRepository.create).toHaveBeenCalled();
    });

    it('AC-5: agendado com produto de outro dia → 409 com o nome, sem criar', async () => {
      const scheduledFor = futureSlot();
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
        productRepository: { findById: jest.fn().mockResolvedValue(pizza({ activeDays: [otherDay(new Date(scheduledFor))] })) },
      });
      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor }), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409, message: 'Pizza não é vendido nesse dia/horário. Remova do pedido para continuar.' });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-5: pedido para agora também confere o dia (antes só o app escondia)', async () => {
      const { orderRepository, routes } = setup({
        productRepository: { findById: jest.fn().mockResolvedValue(pizza({ activeDays: [otherDay(new Date())] })) },
      });
      await expect(runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody(), user: { uid: 'customer-1' } }, { json: jest.fn() })).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('REQ-8: categoria fora do dia agendado → 409', async () => {
      const scheduledFor = futureSlot();
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
        productRepository: { findById: jest.fn().mockResolvedValue(pizza()) },
        menuCategoryRepository: { findById: jest.fn().mockResolvedValue({ id: 'c-1', activeDays: [otherDay(new Date(scheduledFor))] }) },
      });
      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor }), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-6/REQ-10: o preço (promoção) é lido no horário agendado; sem agendamento, agora', async () => {
      const scheduledFor = futureSlot();
      const findById = jest.fn().mockResolvedValue(pizza());
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
        productRepository: { findById },
      });
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor }), user: { uid: 'customer-1' } }, { json: jest.fn() });
      expect(findById).toHaveBeenCalledWith('p-1', { pricingAt: new Date(scheduledFor) });

      findById.mockClear();
      const before = Date.now();
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ idempotencyKey: 'outro' }), user: { uid: 'customer-1' } }, { json: jest.fn() });
      const pricingAt = (findById.mock.calls[0][1] as { pricingAt: Date }).pricingAt;
      expect(pricingAt.getTime()).toBeGreaterThanOrEqual(before);
    });
  });

  describe('specs/0360 pedido agendado', () => {
    const scheduling = { enabled: true, mode: 'optional' as const, minAdvanceMinutes: 0, maxDaysAhead: 30, slotIntervalMinutes: 30, allowWhenClosed: true, printTiming: 'beforeTime' as const, printMinutesBefore: 60 };
    // Próximo início de janela de 30 min, daqui a ~2 dias (o restaurante de teste abre 00:00–23:59 todo dia).
    const futureSlot = () => {
      const slot = new Date(Date.now() + 2 * 24 * 3_600_000);
      slot.setUTCMinutes(slot.getUTCMinutes() < 30 ? 30 : 60, 0, 0);
      return slot.toISOString();
    };

    it('AC-7: agendado nasce aguardando confirmação mesmo com a forma em autoConfirmPaymentMethods', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ autoConfirmPaymentMethods: ['cash'], scheduledOrders: scheduling })) },
      });
      const scheduledFor = futureSlot();
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ paymentMethod: 'cash', scheduledFor }), user: { uid: 'customer-1' } }, { json: jest.fn() });
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: undefined, scheduledFor: new Date(scheduledFor) }));
    });

    it('AC-5: loja fechada aceita o agendado quando aceita agendar fechada', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ isActive: false, scheduledOrders: scheduling })) },
      });
      await runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor: futureSlot() }), user: { uid: 'customer-1' } }, { json: jest.fn() });
      expect(orderRepository.create).toHaveBeenCalled();
    });

    it('AC-6: horário fora da lista → 400, sem criar o pedido', async () => {
      const { orderRepository, routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
      });
      const offGrid = new Date(new Date(futureSlot()).getTime() + 10 * 60_000).toISOString();
      await expect(
        runAuthenticatedChain(routes['POST /orders'], { body: buildValidBody({ scheduledFor: offGrid }), user: { uid: 'customer-1' } }, { json: jest.fn() }),
      ).rejects.toMatchObject({ statusCode: 400, message: 'Esse horário não está mais disponível. Escolha outro.' });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    it('AC-11: confirmar um agendado grava quando o cupom sai e quando aparece no KDS', async () => {
      const scheduledFor = futureSlot();
      const setScheduledRelease = jest.fn().mockImplementation(async (_id, release) => ({ ...buildOrder({ status: 'confirmado', scheduledFor }), printReleaseAt: release.printReleaseAt.toISOString() }));
      const { routes } = setup({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ scheduledOrders: scheduling })) },
        orderRepository: {
          findById: jest.fn().mockResolvedValue(buildOrder({ status: 'aguardandoConfirmacao', scheduledFor })),
          transitionStatus: jest.fn().mockResolvedValue(buildOrder({ status: 'confirmado', scheduledFor })),
          setScheduledRelease,
        },
      });
      const json = jest.fn();
      await runOperatorChain(routes['PATCH /restaurants/me/orders/:id/status'], { restaurantId: 'r-1', params: { id: 'o-1' }, body: { status: 'confirmado' } }, { json });
      const expected = new Date(new Date(scheduledFor).getTime() - 60 * 60_000);
      expect(setScheduledRelease).toHaveBeenCalledWith('o-1', { printReleaseAt: expected, kitchenReleaseAt: expected });
      expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ printReleaseAt: expected.toISOString() }));
    });

    it('AC-11: KDS não mostra agendado antes da liberação', async () => {
      const confirmed = [{ status: 'confirmado' as const, changedAt: new Date().toISOString() }];
      const orders = [
        buildOrder({ id: 'o-agora', status: 'confirmado', statusHistory: confirmed }),
        buildOrder({ id: 'o-amanha', status: 'confirmado', statusHistory: confirmed, scheduledFor: futureSlot(), kitchenReleaseAt: new Date(Date.now() + 3_600_000).toISOString() }),
        buildOrder({ id: 'o-liberado', status: 'confirmado', statusHistory: confirmed, scheduledFor: futureSlot(), kitchenReleaseAt: new Date(Date.now() - 60_000).toISOString() }),
      ];
      const { routes } = setup({ orderRepository: { findActiveByRestaurant: jest.fn().mockResolvedValue(orders) } });
      const json = jest.fn();
      await runOperatorChain(routes['GET /restaurants/me/kitchen/orders'], { restaurantId: 'r-1' }, { json });
      expect(json.mock.calls[0][1].map((order: { id: string }) => order.id).sort()).toEqual(['o-agora', 'o-liberado']);
      expect(json.mock.calls[0][1].find((order: { id: string }) => order.id === 'o-liberado')).toHaveProperty('scheduledFor');
    });
  });
});
