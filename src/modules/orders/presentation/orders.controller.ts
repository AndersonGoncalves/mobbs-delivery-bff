import { computeRewardBase, hasRewardScope } from '../../customer-balance/domain/reward-scope';
import { orderItemQuantityPrefix } from '../domain/format-order-item-quantity';
import { assertOrderItemQuantities } from '../domain/order-item-quantity';
import { isRestaurantBlocked } from '../../billing/domain/billing';
import { randomUUID } from 'crypto';
import { assertRestaurantNotBlocked } from '../../../shared/http/billing-blocked.error';
import { resolveNeighborhoodFeeCents } from '../../restaurants/domain/find-delivery-fee-zone';
import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, ServiceUnavailableError } from 'restify-errors';

import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { ICouponRepository } from '../../coupons/domain/repositories/coupon.repository.interface';
import { validateCoupon } from '../../coupons/domain/services/coupon-validator';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { ICashRegisterService } from '../../financeiro/domain/services/i-cash-register.service';
import { buildNewOrderRestaurantMessage, DEFAULT_NEW_ORDER_RESTAURANT_TEMPLATE } from '../../notifications/domain/new-order-restaurant-message-builder';
import { IWhatsAppNotificationService } from '../../notifications/domain/services/i-whatsapp-notification.service';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { formatAuditValue, recordAudit } from '../../audit-log/domain/audit-recorder';
import { environment } from '../../../shared/config/environment';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IOrder, IOrderItem, IPayment, OrderStatus, isLalamoveDeliveryActive } from '../domain/entities/order.entity';
import { AsaasClient } from '../../payments-asaas/infra/asaas-client';
import { MercadoPagoClient } from '../../payments-mercadopago/infra/mercado-pago-client';
import { ORDER_PIX_EXPIRATION_MINUTES, OrderPixChargeService } from '../domain/services/order-pix-charge.service';
import { IFoodAuthService } from '../../ifood-integration/infra/ifood-auth.service';
import { IFoodClient } from '../../ifood-integration/infra/ifood-client';
import { resolveIFoodCredentials } from '../../ifood-integration/domain/ifood-credentials';
import { NinetyNineFoodAuthService } from '../../ninety-nine-food-integration/infra/ninety-nine-food-auth.service';
import { NinetyNineFoodClient } from '../../ninety-nine-food-integration/infra/ninety-nine-food-client';
import { KeetaAuthService } from '../../keeta-integration/infra/keeta-auth.service';
import { KeetaClient } from '../../keeta-integration/infra/keeta-client';
import { RappiAuthService } from '../../rappi-integration/infra/rappi-auth.service';
import { RappiClient, RappiInvalidTransitionError } from '../../rappi-integration/infra/rappi-client';
import { RAPPI_REJECT_TYPES, RappiRejectType } from '../../rappi-integration/domain/rappi-status-mapping';
import { FiscalEmissionService } from '../../fiscal-integration/domain/services/fiscal-emission.service';
import { IFiscalConfigRepository } from '../../fiscal-integration/domain/repositories/fiscal-config.repository.interface';
import { ConfirmOnlinePaymentService } from '../domain/services/confirm-online-payment.service';
import { markSuccessLog } from '../../../shared/http/request-log';
import { StockReservationService } from '../domain/services/stock-reservation.service';
import { isOrderCancellableByOperator, isValidOrderStatusTransition, nextOrderStatus } from '../domain/order-status-transitions';
import { isFiscalPrintMissed } from '../domain/is-fiscal-print-missed';
import { isAutoPrintMissed } from '../domain/is-auto-print-missed';
import { toCustomerDisplayOrders } from '../domain/customer-display';
import { buildOrderPixCode } from '../domain/build-order-pix-code';
import { computeOrderPricing } from '../domain/compute-order-pricing';
import { resolveInitialOrderStatus } from '../domain/resolve-initial-order-status';
import { assertScheduledOrder } from '../domain/assert-scheduled-order';
import { isKitchenReleased, releaseScheduledOrder } from '../domain/scheduled-order-release';
import { buildScheduledProductionSummary } from '../domain/scheduled-production-summary';
import { addDaysToDateKey, localDateKey, localDateTimeToInstant } from '../../restaurants/domain/scheduled-orders';
import { isPaidBeforeDelivery } from '../domain/is-paid-before-delivery';
import { assertRequiredSelections } from '../domain/assert-required-selections';
import { resolveOrderItemFromCatalog } from '../domain/resolve-order-item-linked-products';
import { assertCashChangeCoversTotal } from '../domain/assert-cash-change';
import { assertDeliveryCityServed } from '../domain/assert-delivery-city';
import { assertOrderItemsAvailable, assertOrderItemsOnSaleAt } from '../domain/unavailable-order-items';
import { IMenuCategoryRepository } from '../../catalog/domain/repositories/menu-category.repository.interface';
import { findOrderItemPriceMismatches } from '../domain/validate-order-item-price';
import { IOrderRepository } from '../domain/repositories/order.repository.interface';
import { IRestaurantTableRepository } from '../../table-service/domain/repositories/table.repository.interface';
import { IPaymentRepository } from '../domain/repositories/payment.repository.interface';
import { IBlockedCustomerRepository } from '../../customer-blocking/domain/repositories/blocked-customer.repository.interface';
import { CustomerBalanceService } from '../../customer-balance/domain/services/customer-balance.service';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { isValidCellphone } from '../../../shared/utils/is-valid-cellphone';
import { normalizePhoneNumber } from '../../../shared/utils/normalize-phone-number';
import { acceptIFoodDisputeSchema, assignOrderMotoboySchema, cancelOrderWithReasonSchema, createOrderSchema, rejectIFoodDisputeSchema, salesSummaryQuerySchema, updateOrderStatusSchema } from './orders.schemas';
import { customerForOrderView } from '../../customers/domain/customer-restaurant-link';
import { cashMovementOperatorFrom } from '../../financeiro/domain/cash-movement-operator';
import type { CashMovementOperator } from '../../financeiro/domain/repositories/cash-register.repository.interface';

/** specs/0241 — rótulos para o registro de atividades. */
const ORDER_STATUS_LABELS: Record<string, string> = {
  aguardandoConfirmacao: 'Aguardando confirmação', confirmado: 'Confirmado', emPreparo: 'Em preparo',
  saiuParaEntrega: 'Saiu para entrega / pronto', entregue: 'Entregue', cancelado: 'Cancelado',
};
const PAYMENT_METHOD_LABELS: Record<string, string> = {
  pix: 'Pix', cash: 'Dinheiro', creditCard: 'Cartão de crédito', debitCard: 'Cartão de débito', creditCardOnline: 'Cartão online',
};

function orderAuditTarget(order: { id: string; orderNumber: number }) {
  return { type: 'order', id: order.id, label: `Pedido #${order.orderNumber}` };
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** specs/0226 REQ-A17 — `items.description` da preferência do Mercado Pago: os produtos do pedido
 * ("1x Pizza Mussarela, 2x Kibe"), cortado em 256 caracteres. */
export function describeOrderItemsForMercadoPago(order: Pick<IOrder, 'items'>): string {
  const MAX_LENGTH = 256;
  const text = order.items.map((item) => `${orderItemQuantityPrefix(item)} ${item.productName}`).join(', ');
  return text.length <= MAX_LENGTH ? text : `${text.slice(0, MAX_LENGTH - 1)}…`;
}

/** specs/0339 REQ-1 — janela das vendas de balcão fechadas que ainda aparecem no KDS. */
const KITCHEN_COUNTER_WINDOW_HOURS = 3;

/** specs/0339 — venda de balcão: pedido de mesa sem mesa (PDV, ou "Balcão" de Atendimento de mesas). */
function isCounterOrder(order: Pick<IOrder, 'orderType' | 'tableId' | 'comandaNumber'>): boolean {
  // specs/0379 REQ-31 — comanda numerada também não tem mesa, mas não é balcão (segue o fluxo de mesa na cozinha).
  return order.orderType === 'table' && !order.tableId && order.comandaNumber === undefined;
}

/**
 * REQ-2 (`specs/0005-checkout`) — qualquer `Customer` autenticado pode criar um pedido pra
 * qualquer restaurante (não é rota de retaguarda, mesmo raciocínio de `CatalogController`): sem
 * `restaurantOperatorMiddleware`, `restaurantId` vem do corpo, `customerId` vem do próprio token
 * (`req.user!.uid` — `Customer.id` no app **é** o uid do Firebase, `modules/auth` no cliente
 * nunca persiste um id próprio).
 *
 * `subtotal`/`deliveryFee`/`total` são **calculados aqui**, nunca aceitos do corpo da requisição
 * — o cliente manda só os itens (com `unitPrice` já congelado da tela de produto, `specs/0003`/
 * `0004`) e o tipo de pedido; confiar no cliente pra dizer o próprio total seria um jeito fácil
 * de manipular o valor pago.
 */
export class OrdersController extends BaseRouter {
  private readonly stockReservationService?: StockReservationService;
  // specs/0271 T001 — Pix do Mercado Pago, o mesmo usado pelo PDV (`OperatorDraftsController`).
  private readonly orderPixChargeService: OrderPixChargeService;
  // specs/0090-integracao-ifood — instâncias únicas (não por chamada): `ifoodAuthService`
  // aproveita o cache de token em memória entre requisições (mesmo raciocínio de
  // `WhatsAppConnectionService` guardar estado em memória); `ifoodClient` recebe o token por
  // chamada (mesmo padrão de `FacebookGraphClient`), por isso pode ser uma instância só.
  private readonly ifoodAuthService = new IFoodAuthService(environment.ifood.baseUrl);
  private readonly ifoodClient = new IFoodClient(environment.ifood.baseUrl);
  // specs/0122-integracao-99food — mesmo raciocínio acima; `ninetyNineFoodAuthService` guarda
  // só `appId`/`appSecret` (nível de app), a renovação de token em si olha pro `auth_token`
  // persistido no `Restaurant` passado em cada chamada (não um cache em memória).
  private readonly ninetyNineFoodClient = new NinetyNineFoodClient(environment.ninetyNineFood.baseUrl);
  private readonly ninetyNineFoodAuthService = new NinetyNineFoodAuthService(
    this.ninetyNineFoodClient,
    environment.ninetyNineFood.appId ?? '',
    environment.ninetyNineFood.appSecret ?? '',
  );
  // specs/0212-integracao-keeta — mesmo raciocínio acima; `keetaAuthService` guarda só
  // `appId`/`redirectUri` (nível de app), a renovação de token em si olha pro
  // `accessToken`/`refreshToken` persistidos no `Restaurant` passado em cada chamada.
  private readonly keetaClient = new KeetaClient(environment.keeta.baseUrl, environment.keeta.appSecret ?? '');
  private readonly keetaAuthService = new KeetaAuthService(
    this.keetaClient,
    environment.keeta.appId ?? '',
    environment.keeta.merchantAuthorizeUrl,
    environment.keeta.redirectUri ?? '',
  );
  // specs/0308-integracao-rappi — credencial única da plataforma; o token fica em memória
  // (`RappiAuthService`), sem nada por restaurante além do Store ID.
  private readonly rappiClient = new RappiClient(environment.rappi.legacyBaseUrl, environment.rappi.apiBaseUrl);
  private readonly rappiAuthService = new RappiAuthService(this.rappiClient, environment.rappi.clientId, environment.rappi.clientSecret);
  /** Espera entre tentativas do `take` na Rappi (os testes zeram). */
  rappiRetryDelayMs = 1000;

  constructor(
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    private readonly whatsAppNotificationService: IWhatsAppNotificationService,
    private readonly cashRegisterService: ICashRegisterService,
    private readonly paymentRepository: IPaymentRepository,
    private readonly couponRepository: ICouponRepository,
    // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16.
    private readonly productRepository: IProductRepository,
    stockMovementRepository: IStockMovementRepository,
    // specs/0062-confirmar-pedido-whatsapp-restaurante — só pro `customerName` da mensagem de
    // aviso; `IOrder` não guarda o nome do cliente.
    private readonly customerRepository: ICustomerRepository,
    // specs/0137-papeis-garcom-motoboy REQ-6 — valida a atribuição contra o `RestaurantOperator`
    // com papel `motoboy` do restaurante autenticado (antes validava contra `IMotoboyRepository`,
    // o cadastro informativo de `specs/0119`, que continua existindo em paralelo sem relação com
    // atribuição de pedido).
    private readonly restaurantOperatorRepository: IRestaurantOperatorRepository,
    // specs/0042 REQ-2/REQ-3/REQ-4 — recalcula a faixa de faturamento quando um pedido vira `entregue`.
    private readonly recomputeRestaurantBilling?: { call(restaurantId: string): Promise<void> },
    private readonly tableRepository?: IRestaurantTableRepository,
    rawMaterialRepository?: IRawMaterialRepository,
    // Pedido explícito do usuário (módulo `customer-blocking`) — checagem em profundidade no
    // momento do pedido, nunca confia só no app esconder a opção.
    private readonly blockedCustomerRepository?: IBlockedCustomerRepository,
    // specs/0131-cashback-app + specs/0132-programa-fidelidade-app — saldo resgatável
    // compartilhado (resgate na criação, devolução no cancelamento, crédito na entrega).
    private readonly customerBalanceService?: CustomerBalanceService,
    // specs/0091-integracao-fiscal-focusnfe REQ-2 — emissão fiscal automática no mesmo gatilho
    // ("entregue") do recálculo de faturamento/caixa acima; `undefined` = integração fiscal
    // desligada neste BFF (nunca deveria acontecer em produção, só defesa de teste/composição).
    private readonly fiscalEmissionService?: FiscalEmissionService,
    // specs/0201-controle-integracoes-cnpj-plataforma REQ-2/ADR-1 — opcional só pra não quebrar
    // composição/testes existentes que não injetam; em produção é sempre passado (main.ts).
    private readonly platformConfigRepository?: IPlatformConfigRepository,
    // Pedido explícito do usuário (16/11/2026) — achado da revisão da mudança de gatilho fiscal
    // pra "saiuParaEntrega": esse status pode ser cancelado pelo operador
    // (`isOrderCancellableByOperator`), o que agora torna possível cancelar um pedido que já tem
    // nota emitida (antes impossível — a nota só emitia em "entregue", terminal/não cancelável).
    // Usado só pra cancelar a nota automaticamente nesse caso (`cancelFiscalDocumentIfEmitted`).
    private readonly fiscalConfigRepository?: IFiscalConfigRepository,
    // specs/0365 REQ-8 — dias da semana da categoria na conferência do pedido (opcional só pelos testes antigos).
    private readonly menuCategoryRepository?: IMenuCategoryRepository,
  ) {
    super();
    if (rawMaterialRepository) {
      this.stockReservationService = new StockReservationService(productRepository, rawMaterialRepository, stockMovementRepository);
    }
    this.orderPixChargeService = new OrderPixChargeService(customerRepository, paymentRepository);
  }

  initializeRoutes(application: Server): void {
    application.post('/orders', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const payload = parseBody(createOrderSchema, req.body);
      const idempotencyKey = payload.idempotencyKey ?? randomUUID();
      const existingOrder = await this.orderRepository.findByIdempotencyKey(req.restaurantId ?? payload.restaurantId, req.user!.uid, idempotencyKey);
      if (existingOrder) {
        res.json(200, existingOrder);
        return;
      }

      const restaurant = await this.restaurantRepository.findById(payload.restaurantId);
      if (!restaurant) throw new NotFoundError('Restaurante não encontrado');
      // specs/0042 REQ-7 — restaurante inadimplente não recebe pedido novo, mesmo chamando a API direto.
      assertRestaurantNotBlocked(restaurant);

      // Pedido precisa de nome e WhatsApp válido do cliente: sem WhatsApp o restaurante não recebe a
      // confirmação. O app já bloqueia no checkout, mas nunca confia só no client.
      const customer = await this.customerRepository.findById(req.user!.uid);
      if (!customer?.name?.trim() || !isValidCellphone(customer.phone)) {
        throw new BadRequestError('Informe seu nome e WhatsApp antes de fazer o pedido');
      }

      // Pedido explícito do usuário (módulo `customer-blocking`) — liga/desliga do restaurante
      // (`customerBlockingEnabled`) governa se a lista de bloqueados é sequer consultada.
      if (restaurant.customerBlockingEnabled && this.blockedCustomerRepository) {
        const blocked = await this.blockedCustomerRepository.isBlocked(restaurant.id, normalizePhoneNumber(customer.phone!));
        if (blocked) throw new ForbiddenError('Não é possível fazer pedidos neste restaurante');
      }

      // specs/0055-checkout-revalida-restaurante-aberto (reabre 0046/0033-REQ-7) — nunca confia
      // só no client achar que a loja está aberta: a tela de checkout pode ter sido aberta antes
      // do restaurante fechar (manualmente ou por horário). Revalida aqui, mesma regra de
      // Restaurant.isOpenAt() no app (isActive tem prioridade sobre businessHours).
      // specs/0360 REQ-11/REQ-12 — pedido agendado passa com a loja fechada quando ela aceita agendar assim.
      const scheduledFor = assertScheduledOrder(restaurant, payload.scheduledFor);

      // specs/0083-modalidade-entrega-retirada-restaurante REQ-5 — defesa em profundidade: o app já
      // só oferece as modalidades permitidas, mas nunca confia só no client.
      if (!restaurant.orderTypes.includes(payload.orderType)) {
        throw new BadRequestError('Este restaurante não aceita esta modalidade de pedido');
      }

      // specs/0020-pix-no-app REQ-3 — Pix só é uma opção válida quando o restaurante tem chave
      // cadastrada; o app já esconde a opção nesse caso (defesa em profundidade, nunca confiar só
      // no client — mesmo raciocínio de `cardBrand` obrigatório pra cartão, no schema acima).
      // specs/0101-integracao-asaas (fase 1) — com Asaas habilitado, a chave direta deixa de ser
      // obrigatória: a cobrança passa a ser pelo gateway, não por um Pix combinado manualmente.
      //
      // specs/0226 REQ-B0/REQ-B6 — o Asaas saiu dos pedidos; o Pix vale com chave manual OU com o
      // Mercado Pago vinculado (e o switch da plataforma ligado).
      const pixViaMercadoPago = payload.paymentMethod === 'pix' && !!restaurant.mercadoPagoAccessToken && (await this.isMercadoPagoIntegrationEnabled());
      if (payload.paymentMethod === 'pix' && !restaurant.pixKey && !pixViaMercadoPago) {
        throw new BadRequestError('Restaurante não tem chave Pix cadastrada');
      }

      // specs/0209-desacoplar-integracoes-cnpj-plataforma (substitui specs/0201 REQ-2/ADR-1) —
      // dois switches globais independentes agora (Asaas/Mercado Pago): `creditCardOnline` só é
      // aceito se PELO MENOS UM dos dois estiver habilitado na plataforma, mesmo que o
      // restaurante já tenha um gateway vinculado (defesa em profundidade, independente do que a
      // UI esconde) — qual gateway processa de fato continua decidido pelo check de vínculo do
      // restaurante logo abaixo, não por este.
      //
      // specs/0226 REQ-A6 — decisão do usuário (24/11/2026): cartão online só pelo Mercado Pago (o
      // Asaas fica só com a mensalidade da plataforma). O switch do Asaas não libera mais nada aqui.
      if (
        payload.paymentMethod === 'creditCardOnline' &&
        this.platformConfigRepository &&
        !(await this.platformConfigRepository.isMercadoPagoIntegrationEnabled())
      ) {
        throw new ForbiddenError('Cartão de crédito online indisponível no momento');
      }

      // specs/0170-integracao-mercado-pago REQ-3 — mesmo raciocínio do Pix acima: o app já
      // esconde a opção sem vínculo, isto é defesa em profundidade.
      // specs/0101-integracao-asaas (fase 2) — Asaas Checkout é um gateway alternativo válido pro
      // mesmo `creditCardOnline`; só rejeita se o restaurante não tem NENHUM dos dois vinculado.
      // specs/0226 REQ-A6 — só o vínculo com o Mercado Pago habilita o cartão online.
      if (payload.paymentMethod === 'creditCardOnline' && !restaurant.mercadoPagoAccessToken) {
        throw new BadRequestError('Restaurante não tem gateway de cartão online vinculado');
      }

      // specs/0033-ajustes-carrinho-enderecos-adicionais-pedidos-login REQ-1 — 'free' nunca cobra,
      // independente do que estiver em `deliveryFeeCents` (o restaurante pode ter mudado de modo
      // sem zerar o valor antigo). Por bairro, a taxa é a da zona do bairro escolhido — mesma regra que
      // o app mostra no checkout (`GET /restaurants/:id/delivery-fee`) — e sem zona o pedido não fecha.
      const deliveryFee = resolveDeliveryFee(restaurant, payload);
      // specs/0249 S46 — com taxa fixa, fora das cidades atendidas o pedido não fecha.
      assertDeliveryCityServed(restaurant, payload);

      // specs/0155-app-totem-autoatendimento (plan.md, ADR) — subtotal calculado via
      // `computeOrderPricing` (extraído pra ser reaproveitado pelo `TotemController`, mesma
      // fórmula, nunca uma reimplementação paralela). `cashbackUsed` só entra no total depois de
      // resolvido abaixo, por isso o cálculo aqui é em duas etapas (mesmo comportamento de antes).
      const subtotal = computeOrderPricing({ items: payload.items, deliveryFee: 0, discount: 0, cashbackUsed: 0 }).subtotal;

      // Resolve os vínculos atuais. O corpo enviado pelo cliente nunca fornece ids de estoque; só nomes
      // de grupo/opção são casados com o catálogo. Antes do cupom: um item recusado (preço, produto
      // indisponível) não pode gastar um uso do cupom.
      // specs/0365 REQ-8/REQ-10 — dia/horário de venda e promoção pelo horário agendado (sem agendamento, agora).
      const resolvedItems = await this.resolveItemsLinkedProducts(payload.items, restaurant, scheduledFor ?? new Date());

      // specs/0022-cupons-desconto REQ-2/REQ-4 — primeiro consumidor real de `Order.discount`
      // (antes hardcoded em `0`). **Nunca confia no desconto calculado pelo app**: revalida tudo
      // de novo aqui, mesmo que o cliente já tenha "aplicado" o cupom antes via
      // `POST /restaurants/:id/coupons/validate` (feedback de UX, não fonte de verdade).
      const { discount, couponCode, couponId } = await this.validateOrderCoupon(payload.couponCode, payload.restaurantId, req.user!.uid, subtotal);
      const orderTotalBeforeCashback = subtotal + deliveryFee - discount;

      // specs/0080 REQ-4 (QA B14) — antes de gastar cupom e cashback: só LÊ o saldo pra saber o total.
      if (payload.paymentMethod === 'cash' && payload.cashChangeFor !== undefined) {
        const availableCashback =
          payload.cashbackAmount && this.customerBalanceService
            ? (await this.customerBalanceService.getOrCreate(req.user!.uid, payload.restaurantId)).balance
            : 0;
        const expectedCashback = Math.max(0, Math.min(payload.cashbackAmount ?? 0, availableCashback, orderTotalBeforeCashback));
        assertCashChangeCoversTotal(payload.paymentMethod, payload.cashChangeFor, orderTotalBeforeCashback - expectedCashback);
      }

      if (couponId) await this.consumeCouponUsage(couponId);

      const orderId = randomUUID();

      // specs/0131-cashback-app REQ-4/REQ-5/REQ-7 — nunca confia no valor pedido pelo app: capa
      // em min(saldo real, valor pedido, total do pedido antes do cashback) e debita atomicamente.
      const cashbackUsed =
        payload.cashbackAmount && this.customerBalanceService
          ? await this.customerBalanceService.debitRedemption(req.user!.uid, payload.restaurantId, payload.cashbackAmount, orderTotalBeforeCashback, orderId)
          : 0;
      const total = orderTotalBeforeCashback - cashbackUsed;

      const items = restaurant.stockControlEnabled
        ? await this.requireStockReservationService().reserveOrderItems(
            restaurant.id,
            resolvedItems,
            true,
            orderId,
            idempotencyKey,
          )
        : resolvedItems;

      // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-3 — Pix nunca nasce confirmado
      // aqui (só confirma depois do pagamento aprovado, REQ-4); as demais formas nascem
      // `confirmado` direto se estiverem na configuração de auto-confirmação do restaurante.
      // specs/0170-integracao-mercado-pago — `creditCardOnline` tem a mesma restrição do Pix,
      // mesmo motivo: também só confirma depois do pagamento aprovado (webhook).
      // specs/0155-app-totem-autoatendimento (plan.md, ADR) — regra extraída pra
      // `resolveInitialOrderStatus`, reaproveitada pelo `TotemController`.
      // specs/0360 REQ-14 — agendado nunca é confirmado sozinho.
      const initialStatus = scheduledFor ? undefined : resolveInitialOrderStatus(payload.paymentMethod, restaurant);

      let order: IOrder;
      try {
        order = await this.orderRepository.create({
        id: orderId,
        idempotencyKey,
        customerId: req.user!.uid,
        restaurantId: payload.restaurantId,
        items,
        orderType: payload.orderType,
        deliveryAddress: payload.deliveryAddress,
        notes: payload.notes,
        subtotal,
        deliveryFee,
        discount,
        total,
        couponCode,
        cashbackUsed,
        paymentMethod: payload.paymentMethod,
        cardBrand: payload.cardBrand,
        cashChangeFor: payload.cashChangeFor,
        scheduledFor,
        initialStatus,
      });
      } catch (error) {
        const alreadyCreated = await this.orderRepository.findByIdempotencyKey(restaurant.id, req.user!.uid, idempotencyKey);
        if (alreadyCreated) {
          if (restaurant.stockControlEnabled) {
            await this.requireStockReservationService().releaseReservationsNotAttachedToOrder(
              restaurant.id,
              orderId,
              items,
              alreadyCreated.items,
            );
          }
          res.json(200, alreadyCreated);
          return;
        }
        if (restaurant.stockControlEnabled) {
          await this.requireStockReservationService().releaseOrderReservations(restaurant.id, orderId, items);
        }
        throw error;
      }

      // specs/0249 S44 — o número do pedido só existe depois do `create`: grava "Venda — Pedido #N"
      // no histórico de estoque no lugar do texto provisório da reserva.
      if (restaurant.stockControlEnabled) {
        await this.requireStockReservationService().labelOrderReservations(restaurant.id, orderId, order.orderNumber, order.items);
      }

      // specs/0226 REQ-B1 (substitui a cobrança Pix no Asaas, specs/0101 fase 1 — REQ-B0) — pedido
      // e pagamento já criados (acima); gera o Pix de verdade no Mercado Pago antes de responder (o
      // cliente precisa do código pra pagar na mesma tela, não dá pra ser fire-and-forget como o
      // WhatsApp abaixo). Decisão D4: qualquer falha cai na chave Pix manual (`buildOrderPixCode`,
      // `attachPaymentDetails`) sem derrubar o pedido, que já foi criado; sem chave manual, o app
      // mostra erro (nunca "confirmado").
      if (pixViaMercadoPago) {
        await this.orderPixChargeService.charge(order, restaurant);
      }

      // specs/0170-integracao-mercado-pago (REQ-2) — mesmo raciocínio de `tryChargeOrderPixViaAsaas`
      // acima, mas SEM fallback local: se a criação da preferência falhar, `checkoutUrl` simplesmente
      // não é preenchido (o pedido já foi criado, e `attachPaymentDetails`/o app precisam lidar com a
      // ausência — diferente do Pix, aqui não existe um "cartão local" equivalente ao BR Code pra cair).
      // specs/0226 REQ-A6 — o checkout de cartão do Asaas (specs/0101 fase 2) deixou de ser criado.
      if (payload.paymentMethod === 'creditCardOnline' && restaurant.mercadoPagoAccessToken) {
        await this.tryCreateMercadoPagoPreference(order, restaurant);
      }

      // specs/0013-notificacoes-whatsapp REQ-1/REQ-4 — fire-and-forget: nunca bloqueia a
      // resposta HTTP nem reverte a criação do pedido se o envio falhar (o serviço já engole
      // qualquer exceção internamente, `.catch`/try-catch aqui é só uma segunda rede de
      // segurança).
      //
      // Achado real (pedido explícito do usuário) — recibo e confirmação automática (abaixo)
      // eram disparados em paralelo, cada um com seu próprio `void ...catch(...)`, sem relação de
      // ordem entre si; a ordem de CHEGADA no WhatsApp dependia de qual chamada respondia mais
      // rápido, não da ordem em que foram disparadas — a de confirmação (mensagem mais simples)
      // às vezes chegava no chat do cliente antes da de recibo (mais pesada: monta o texto do
      // pedido inteiro + eventual código Pix). Envio em sequência dentro da mesma IIFE
      // fire-and-forget (a resposta HTTP continua sem esperar nenhuma das duas) garante que o
      // recibo sempre termina de ser enviado antes da confirmação começar.
      void (async () => {
        try {
          await this.whatsAppNotificationService.sendOrderReceipt(order, payload.cardBrand);
        } catch (error) {
          console.error(`[whatsapp] erro inesperado enviando recibo do pedido ${order.id}:`, error);
        }

        // specs/0151-confirmacao-automatica-por-forma-pagamento REQ-3 — pedido nasceu já
        // `confirmado` (initialStatus acima): mesma notificação que `PATCH .../orders/:id/status`
        // dispara ao confirmar manualmente, pra não ficar inconsistente entre os dois caminhos.
        if (order.status === 'confirmado') {
          try {
            await this.whatsAppNotificationService.sendOrderStatusUpdate(order);
          } catch (error) {
            console.error(`[whatsapp] erro inesperado enviando confirmação automática do pedido ${order.id}:`, error);
          }
        }
      })();

      markSuccessLog(req, 'pedido criado', order); // specs/0249 S09
      res.json(201, order);
    });

    // REQ-1 (`specs/0006-acompanhamento-pedido`) — pedidos do próprio cliente, mais recente
    // primeiro (`OrderMongooseRepository.findManyByCustomer`); separar em andamento/histórico é
    // responsabilidade da apresentação (app), não do BFF.
    // specs/0292-pedidos-do-cliente-por-restaurante — com `?restaurantId=`, só os pedidos do cliente
    // NAQUELE restaurante (a aba Pedidos do app mostra só os da loja em que o cliente está). Sem o
    // parâmetro, todos, como antes (versões antigas do app ainda abertas no navegador).
    application.get('/orders', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const restaurantId = typeof req.query?.restaurantId === 'string' && req.query.restaurantId.trim() ? req.query.restaurantId.trim() : undefined;
      const orders = restaurantId
        ? await this.orderRepository.findManyByCustomerAndRestaurant(req.user!.uid, restaurantId)
        : await this.orderRepository.findManyByCustomer(req.user!.uid);
      res.json(200, orders);
    });

    // REQ-2 — só o dono do pedido pode ver o detalhe (nunca por id de outro cliente).
    // specs/0020-pix-no-app REQ-2/REQ-5/T002/T006 — inclui `payment.status` sempre, e o
    // `pixCode` (copia-e-cola) só enquanto `paymentMethod == pix` e o pagamento ainda está
    // `pendente` (some depois de confirmado, evita pagamento duplicado por engano).
    application.get('/orders/:id', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const order = await this.findOwnedOrder(req.params.id, req.user!.uid);
      res.json(200, await this.attachPaymentDetails(order));
    });

    // specs/0062-confirmar-pedido-whatsapp-restaurante REQ-5/REQ-6 — texto pronto (placeholders já
    // substituídos) pro botão "WhatsApp" (`ContactRestaurantActions`) na tela de detalhe do
    // pedido do app cliente. 404 quando `notifyRestaurantOnNewOrder` está desligado ou o
    // restaurante não tem telefone — mesma regra que decide, do lado do app, se ele passa
    // `buildWhatsAppMessage` pro botão (reforçada aqui no servidor).
    application.get('/orders/:id/whatsapp-confirmation-message', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const order = await this.findOwnedOrder(req.params.id, req.user!.uid);
      const restaurant = await this.restaurantRepository.findById(order.restaurantId);
      if (!restaurant || !restaurant.notifyRestaurantOnNewOrder || !restaurant.phone) {
        throw new NotFoundError('Aviso de pedido novo via WhatsApp não está disponível');
      }
      const customer = await this.customerRepository.findById(order.customerId);
      // specs/0101-integracao-asaas (fase 1) — mesma preferência de `attachPaymentDetails`.
      const payment = await this.paymentRepository.findByOrderId(order.id);

      const text = buildNewOrderRestaurantMessage({
        template: restaurant.newOrderRestaurantWhatsAppTemplate ?? DEFAULT_NEW_ORDER_RESTAURANT_TEMPLATE,
        order,
        customerName: customer?.name ?? 'Cliente',
        customerPhone: customer?.phone,
        restaurantSlug: restaurant.slug,
        pixCode: payment?.pixPayload ?? buildOrderPixCode(restaurant, order),
      });

      res.json(200, { text, restaurantPhone: restaurant.phone });
    });

    // REQ-6: só cancela em `aguardandoConfirmacao` — a partir de `confirmado` o cliente precisa
    // contatar o restaurante (REQ-7), não cancela mais sozinho pelo app
    // (`docs/architecture/data-model.md`, "Cancelamento pelo próprio cliente").
    application.patch('/orders/:id/cancel', firebaseAuthMiddleware, async (req: Request, res: Response) => {
      const order = await this.findOwnedOrder(req.params.id, req.user!.uid);
      if (order.status !== 'aguardandoConfirmacao') {
        throw new BadRequestError('Pedido não pode mais ser cancelado');
      }
      // specs/0361 REQ-14 — atômico: só um de vários cancelamentos simultâneos vence; os outros
      // recebem 409 e não repetem estorno/cashback/estoque/aviso.
      const updated = await this.orderRepository.transitionStatus(order.id, order.status, 'cancelado', req.user!.uid);
      if (!updated) throw new ConflictError('O pedido mudou de situação. Atualize a tela.');
      if (order.items.some((item) => (item.stockReservations?.length ?? 0) > 0)) {
        await this.requireStockReservationService().releaseOrderReservations(order.restaurantId, order.id, order.items);
      }
      await this.tryRefundOrderPixViaAsaas(order);
      await this.tryRefundOrCancelOrderPixViaMercadoPago(order);
      await this.cancelPendingPixPayment(order);
      await this.tryRefundOrderCardOnlineViaMercadoPago(order);
      await this.tryRefundOrderCardOnlineViaAsaas(order);
      await this.refundCashbackIfUsed(order);

      void this.whatsAppNotificationService.sendOrderStatusUpdate(updated).catch((error) => {
        console.error(`[whatsapp] erro inesperado enviando atualização de status do pedido ${updated.id}:`, error);
      });

      res.json(200, updated);
    });

    // specs/0021-papeis-operador REQ-3/T005 — pedidos gerais é `dono`/`gerente` (sem
    // `financeiro`, AC-7 — "mesmo sem acesso ao módulo de pedidos em geral"); a confirmação de
    // Pix abaixo (T007) é a única rota deste controller com uma lista de papéis diferente.
    const operatorAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // specs/0008-acompanhamento-vendas REQ-1 — pedidos em andamento do restaurante do operador
    // logado (mais antigo primeiro, `findActiveByRestaurant`); nunca por parâmetro de rota
    // (isolamento multi-tenant, mesmo padrão de `specs/0007`/`0010`).
    // specs/0020-pix-no-app T006 — inclui `payment.status` em cada pedido, pra retaguarda saber
    // quais estão com Pix pendente de confirmação (`ActiveOrdersPage`, mobbs-delivery-web).
    application.get('/restaurants/me/orders', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const [orders, restaurant] = await Promise.all([
        this.orderRepository.findActiveByRestaurant(req.restaurantId!),
        this.restaurantRepository.findById(req.restaurantId!),
      ]);
      const withCustomersAndPayments = await this.attachCustomers(await this.attachPaymentSummaries(orders));
      // specs/0156-filtro-idade-impressao-automatica REQ-3.
      res.json(200, this.attachFiscalPrintMissed(this.attachAutoPrintMissed(withCustomersAndPayments, restaurant!)));
    });

    // specs/0137-papeis-garcom-motoboy REQ-3/AC-3 — próprias entregas ativas do motoboy logado
    // (nunca por parâmetro de rota); exclusivo do papel `motoboy`, não `dono`/`gerente` (que já
    // veem tudo em `GET /restaurants/me/orders` acima).
    application.get(
      '/restaurants/me/orders/my-deliveries',
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('motoboy'),
      async (req: Request, res: Response) => {
        const orders = await this.orderRepository.findActiveByRestaurantAndMotoboy(req.restaurantId!, req.operatorId!);
        res.json(200, await this.attachCustomers(orders));
      },
    );

    // specs/0198-rastreamento-motoboy-tempo-real REQ-3/REQ-5 — última posição conhecida de cada
    // motoboy com pelo menos um pedido `saiuParaEntrega` agora (sem histórico); mesmo
    // `operatorAuthenticated` de `/orders/map` (dono/gerente/financeiro, quem vê o mapa). A
    // decisão de "desatualizado" (REQ-5) fica pro cliente comparar `updatedAt` com o próprio
    // relógio, não depende do servidor.
    // specs/0360 REQ-19/REQ-20 — agendados ainda em andamento (aviso ao desligar o agendamento).
    application.get('/restaurants/me/orders/scheduled-pending-count', ...operatorAuthenticated, async (req: Request, res: Response) => {
      res.json(200, { count: await this.orderRepository.countPendingScheduled(req.restaurantId!) });
    });

    // specs/0360 REQ-26/REQ-27/REQ-28 — resumo de produção dos agendados de um dia (só leitura: não muda nenhum pedido).
    application.get('/restaurants/me/orders/scheduled-summary', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const date = typeof req.query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : addDaysToDateKey(localDateKey(new Date()), 1);
      const from = localDateTimeToInstant(date, 0);
      const to = localDateTimeToInstant(addDaysToDateKey(date, 1), 0);
      const orders = await this.attachCustomers(await this.orderRepository.findScheduledBetween(req.restaurantId!, from, to));
      res.json(200, buildScheduledProductionSummary(date, orders));
    });

    application.get('/restaurants/me/orders/motoboy-locations', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const motoboyIds = await this.orderRepository.findDistinctMotoboyIdsByStatus(req.restaurantId!, 'saiuParaEntrega');
      const motoboys = await this.restaurantOperatorRepository.findManyByIds(motoboyIds);
      const locations = motoboys
        .filter((motoboy) => motoboy.lastLocation)
        .map((motoboy) => ({
          motoboyId: motoboy.id,
          name: motoboy.name || motoboy.email,
          lat: motoboy.lastLocation!.lat,
          lng: motoboy.lastLocation!.lng,
          updatedAt: motoboy.lastLocation!.updatedAt,
        }));
      res.json(200, locations);
    });

    // specs/0126 REQ-1 — pedidos criados no dia/período pedido pela retaguarda, sem filtrar status.
    // O restaurante vem sempre do operador autenticado; `to` é limite exclusivo.
    application.get('/restaurants/me/orders/map', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const { from, to } = parseBody(salesSummaryQuerySchema, req.query);
      const [orders, restaurant] = await Promise.all([
        this.orderRepository.findByRestaurantBetween(req.restaurantId!, new Date(from), new Date(to)),
        this.restaurantRepository.findById(req.restaurantId!),
      ]);
      // specs/0156-filtro-idade-impressao-automatica REQ-3.
      // specs/0226 T022 — com o pagamento: a coluna "Cancelado" do quadro vem desta lista e sem ele nunca mostrava
      // o aviso de estorno pendente (bug B09 do QA).
      const withCustomersAndPayments = await this.attachCustomers(await this.attachPaymentSummaries(orders));
      res.json(200, this.attachAutoPrintMissed(withCustomersAndPayments, restaurant!));
    });

    // specs/0329 REQ-2 — um pedido da loja pelo id (botão "Detalhes" do Movimento de caixa, que só tem o
    // `orderId` do lançamento). Pedido de outra loja = 404, igual a inexistente (nunca revela que existe).
    // As rotas fixas acima (`map`, `motoboy-locations`, `my-deliveries`) têm prioridade no router do Restify.
    application.get('/restaurants/me/orders/:id', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');
      const [withCustomer] = await this.attachCustomers(await this.attachPaymentSummaries([order]));
      res.json(200, withCustomer);
    });

    // specs/0187-kds-cozinha REQ-6/REQ-9/REQ-10/REQ-20 — leitura dedicada e redigida pro KDS,
    // separada de `GET /restaurants/me/orders` (que devolve o `IOrder` cru completo, incluindo
    // total/pagamento/endereço/contato — exatamente o que REQ-20 proíbe pro papel `cozinha`;
    // `plan.md` ADR). Mesmas 4 roles que podem logar no KDS (REQ-6); `dono`/`gerente`/
    // `financeiro` continuam podendo usar a lista completa de `GET /restaurants/me/orders`
    // normalmente — esta rota nova não substitui aquela, só soma.
    const kitchenAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro', 'cozinha'),
    ];

    // REQ-8 — praças (`Product.kitchenStation`) distintas em uso pelo restaurante, pra alimentar
    // o seletor de praça do KDS no primeiro login. Calculado a partir do catálogo completo (não
    // só dos pedidos ativos agora — uma cozinha momentaneamente vazia ainda precisa saber quais
    // praças existem, `plan.md` "Riscos"), mas devolve só os nomes: nunca o produto/preço/
    // cardápio inteiro (REQ-7 — `cozinha` não acessa cardápio).
    application.get('/restaurants/me/kitchen/stations', ...kitchenAuthenticated, async (req: Request, res: Response) => {
      const products = await this.productRepository.listByRestaurant(req.restaurantId!);
      const stations = [...new Set(products.map((product) => product.kitchenStation).filter((station): station is string => !!station?.trim()))].sort(
        (a, b) => a.localeCompare(b, 'pt-BR'),
      );
      res.json(200, { stations });
    });

    // REQ-9/REQ-10/REQ-20 — pedidos `confirmado`/`emPreparo` do restaurante do operador logado,
    // mais antigo primeiro por `confirmedAt` (momento em que entrou na fila de preparo, não
    // `createdAt` bruto — decisão de design 5, `specs/0187-kds-cozinha/spec.md`), numa vista
    // redigida (`toKitchenView`, sem total/subtotal/forma de pagamento/endereço/contato do
    // cliente). `kitchenStation` por item é resolvido ao vivo contra o catálogo atual (`plan.md`
    // ADR), reaproveitando `findActiveByRestaurant` já existente (specs/0008) — sem método de
    // repositório novo, só filtra/ordena em memória (poucos pedidos ativos por restaurante).
    application.get('/restaurants/me/kitchen/orders', ...kitchenAuthenticated, async (req: Request, res: Response) => {
      const [orders, products] = await Promise.all([
        this.orderRepository.findActiveByRestaurant(req.restaurantId!),
        this.productRepository.listByRestaurant(req.restaurantId!),
      ]);
      const stationByProductId = new Map(products.map((product) => [product.id, product.kitchenStation]));
      // specs/0360 REQ-23 — agendado só aparece na cozinha a partir da liberação gravada na confirmação.
      const now = new Date();
      let kitchenOrders = orders.filter((order) => (order.status === 'confirmado' || order.status === 'emPreparo') && isKitchenReleased(order, now));
      // specs/0339 REQ-4 — só o KDS novo pede o balcão; o antigo (APK instalado) continua recebendo a lista de antes.
      const includeCounter = req.query?.includeCounter === '1' || req.query?.includeCounter === 'true';
      if (includeCounter) kitchenOrders = await this.withKitchenCounterOrders(req.restaurantId!, kitchenOrders);
      res.json(
        200,
        kitchenOrders
          // specs/0379 REQ-32 — pedido só com prato pesado não aparece na cozinha.
          .filter((order) => order.items.length === 0 || order.items.some((item) => !item.soldByWeight))
          .map((order) => ({ ...this.toKitchenView(order, stationByProductId), ...(includeCounter ? { counter: isCounterOrder(order) } : {}) }))
          .sort((a, b) => new Date(a.confirmedAt ?? 0).getTime() - new Date(b.confirmedAt ?? 0).getTime()),
      );
    });

    // specs/0339 REQ-2 — "Pronto" numa venda de balcão: a venda já está fechada (pagamento, caixa, nota), então o
    // status não muda; só marca que a cozinha terminou e o cartão sai do KDS.
    application.post('/restaurants/me/kitchen/orders/:id/ready', ...kitchenAuthenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      if (!order || order.restaurantId !== req.restaurantId) throw new NotFoundError('Pedido não encontrado');
      if (!isCounterOrder(order)) throw new BadRequestError('Só venda de balcão é marcada como pronta por aqui');
      if (order.status === 'cancelado') throw new BadRequestError('Venda cancelada');
      const readyAt = order.kitchenReadyAt ?? new Date().toISOString();
      await this.orderRepository.markKitchenReady(order.id, req.restaurantId!, readyAt);
      res.json(200, { id: order.id, kitchenReadyAt: readyAt });
    });

    // specs/0238-painel-de-senhas (mobbs-delivery-app) REQ-2/REQ-9/REQ-12 — Painel de senhas
    // (`mobbs-delivery-cds`): só leitura, só dono/gerente, vista redigida com o primeiro nome do
    // cliente (`toCustomerDisplayOrders`). Mesmo `findActiveByRestaurant` do KDS (REQ-10).
    application.get(
      '/restaurants/me/customer-display/orders',
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente'),
      async (req: Request, res: Response) => {
        const orders = await this.orderRepository.findActiveByRestaurant(req.restaurantId!);
        const customerIds = [...new Set(orders.map((order) => order.customerId))];
        const customers = customerIds.length ? await this.customerRepository.findManyByIds(customerIds) : [];
        const customerById = new Map(customers.map((customer) => [customer.id, customer]));
        // specs/0361 REQ-13 — mesmo nome que a loja vê no quadro de pedidos (`customerForOrderView`).
        const customerNameById = new Map(orders.flatMap((order) => {
          const customer = customerById.get(order.customerId);
          return customer ? [[order.customerId, customerForOrderView(customer, order).name as string | undefined] as const] : [];
        }));
        res.json(200, toCustomerDisplayOrders(orders, customerNameById, new Date()));
      },
    );

    // specs/0137-papeis-garcom-motoboy REQ-3 — além de `dono`/`gerente`, `motoboy` também pode
    // chamar esta rota, mas só pra marcar a própria entrega como `entregue` (checagem de posse
    // abaixo); `dono`/`gerente` continuam sem nenhuma restrição extra, como hoje.
    // specs/0187-kds-cozinha REQ-15/REQ-17 — `cozinha` também pode chamar esta mesma rota (botão
    // "Pronto" do KDS dispara exatamente este PATCH, nunca uma rota nova), mas só enquanto o
    // pedido estiver `confirmado`/`emPreparo` (checagem de posse abaixo, mesmo molde da de
    // `motoboy`) — a trava de "qual é o próximo status válido" continua 100% em
    // `isValidOrderStatusTransition`, inalterada.
    const statusUpdateAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro', 'motoboy', 'cozinha'),
    ];

    // REQ-2/REQ-5: só avança um passo por vez (`isValidOrderStatusTransition`) — fonte de
    // verdade da regra é o BFF, a retaguarda só espelha pra feedback imediato (plan.md, ADR).
    application.patch(
      '/restaurants/me/orders/:id/status',
      ...statusUpdateAuthenticated,
      async (req: Request, res: Response) => {
        const { status } = parseBody(updateOrderStatusSchema, req.body);
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);

        // specs/0137-papeis-garcom-motoboy REQ-3/REQ-4 — motoboy só altera o pedido atribuído a
        // ele mesmo (`deliveryMotoboy.id`), e só pra marcar como entregue; nunca o fluxo geral de
        // status que `dono`/`gerente` têm.
        if (req.operatorRole === 'motoboy') {
          if (order.deliveryMotoboy?.id !== req.operatorId) {
            throw new ForbiddenError('Este pedido não está atribuído a você');
          }
          if (status !== 'entregue') {
            throw new ForbiddenError('Motoboy só pode marcar o pedido como entregue');
          }
        }

        // specs/0187-kds-cozinha REQ-7/REQ-17 — `cozinha` só avança um pedido que esteja
        // atualmente `confirmado`/`emPreparo` (a janela que o KDS mostra, REQ-9); fora dela —
        // `entregue`, `cancelado`, `saiuParaEntrega`, `aguardandoConfirmacao` — é 403, mesmo que
        // a transição numérica fizesse sentido pra outro papel (mantém REQ-7: "sem acesso a
        // nenhuma outra área").
        if (req.operatorRole === 'cozinha' && order.status !== 'confirmado' && order.status !== 'emPreparo') {
          throw new ForbiddenError('Papel cozinha só pode avançar pedidos confirmados ou em preparo');
        }

        if (!isValidOrderStatusTransition(order.status, status)) {
          throw new BadRequestError(`Não é possível mudar de "${order.status}" para "${status}"`);
        }

        // specs/0361 REQ-14 — atômico: dois "entregue" simultâneos → um vence, o outro 409 sem efeitos
        // (caixa, estoque, faturamento, avisos).
        const transitioned = await this.orderRepository.transitionStatus(order.id, order.status, status, req.restaurantId);
        if (!transitioned) throw new ConflictError('O pedido mudou de situação. Atualize a tela.');
        // specs/0360 REQ-22/REQ-23 — agendado confirmado: grava quando o cupom sai e quando aparece no KDS.
        const updated = status === 'confirmado' ? await releaseScheduledOrder(transitioned, this.restaurantRepository, this.orderRepository) : transitioned;
        // specs/0241 — quem mudou o status (ex.: "quem marcou como entregue?").
        recordAudit(req, {
          area: 'pedidos',
          action: 'order.status_changed',
          description: `Mudou o pedido #${order.orderNumber} para "${ORDER_STATUS_LABELS[status] ?? status}"`,
          target: orderAuditTarget(order),
          changes: [{ field: 'status', label: 'Status', from: ORDER_STATUS_LABELS[order.status] ?? order.status, to: ORDER_STATUS_LABELS[status] ?? status }],
        });

        // specs/0090-integracao-ifood REQ-5 — confirmar na retaguarda um pedido de origem iFood
        // também confirma na API deles.
        if (status === 'confirmado') {
          await this.tryConfirmOrderViaIFood(updated);
          // specs/0122-integracao-99food REQ-5 — mesmo raciocínio, API diferente.
          await this.tryConfirmOrderVia99Food(updated);
          // specs/0212-integracao-keeta REQ-5 — mesmo raciocínio, API diferente.
          await this.tryConfirmOrderViaKeeta(updated);
          // specs/0308-integracao-rappi REQ-6 — aceite (`take`) na Rappi.
          await this.tryConfirmOrderViaRappi(updated);
        }
        // specs/0235 REQ-1 — pedido iFood saindo: avisa "pronto" e, em entrega própria, "despachado".
        if (status === 'saiuParaEntrega') {
          await this.tryNotifyIFoodOutForDelivery(updated);
          // specs/0308-integracao-rappi REQ-8 — "pronto" na Rappi, uma vez por pedido. Fica aqui (e não
          // nos efeitos comuns) para não chamar a Rappi de volta quando a própria Rappi avançou o pedido.
          await this.tryMarkReadyViaRappi(updated);
        }

        await this.handleStatusChangeSideEffects(updated, status, cashMovementOperatorFrom(req));

        res.json(200, updated);
      },
    );

    // specs/0125 — atribuição opcional antes da saída para entrega; não altera status nem permissão
    // futura do motoboy de marcar o pedido como entregue.
    application.patch(
      '/restaurants/me/orders/:id/delivery-motoboy',
      ...operatorAuthenticated,
      async (req: Request, res: Response) => {
        const { motoboyId } = parseBody(assignOrderMotoboySchema, req.body);
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);

        if (order.orderType !== 'delivery' || order.status !== 'emPreparo') {
          throw new BadRequestError('Motoboy só pode ser atribuído a pedido de entrega em preparo');
        }

        // specs/0307 REQ-4 — pedido com entrega Lalamove ativa não recebe motoboy próprio.
        if (motoboyId && isLalamoveDeliveryActive(order.lalamoveDelivery)) {
          throw new ConflictError('Pedido já tem uma entrega Lalamove despachada');
        }

        let deliveryMotoboy: { id: string; name: string } | undefined;
        if (motoboyId) {
          // specs/0137-papeis-garcom-motoboy REQ-6 — `motoboyId` agora é o id de um
          // `RestaurantOperator` com papel `motoboy`, não mais de um `Motoboy` cadastral.
          const operator = await this.restaurantOperatorRepository.findById(motoboyId);
          if (!operator || operator.restaurantId !== req.restaurantId || operator.role !== 'motoboy' || !operator.isActive) {
            throw new NotFoundError('Motoboy ativo não encontrado');
          }
          // (ajuste, pedido explícito do usuário) — `name || email`, mesmo padrão de `tableWaiter`
          // em `TableOrderService`.
          deliveryMotoboy = { id: operator.id, name: operator.name || operator.email };
        }

        const updated = await this.orderRepository.assignDeliveryMotoboy(order.id, deliveryMotoboy);
        res.json(200, updated);
      },
    );

    // specs/0090 T017 — motivos de cancelamento aceitos pelo iFood para ESTE pedido (a lista varia
    // por pedido). A retaguarda mostra a lista no diálogo de cancelamento e manda o código escolhido
    // em `PATCH .../cancel` (`ifoodCancellationCode`).
    application.get(
      '/restaurants/me/orders/:id/ifood-cancellation-reasons',
      ...operatorAuthenticated,
      async (req: Request, res: Response) => {
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        if (order.source !== 'ifood') throw new BadRequestError('Pedido não é do iFood');
        const restaurant = await this.restaurantRepository.findById(order.restaurantId);
        const credentials = resolveIFoodCredentials(restaurant);
        if (!credentials) throw new BadRequestError('Restaurante não está vinculado ao iFood');

        try {
          const accessToken = await this.ifoodAuthService.getAccessToken(credentials.clientId, credentials.clientSecret);
          const reasons = await this.ifoodClient.getCancellationReasons(accessToken, order.id);
          res.json(200, { reasons });
        } catch (error) {
          console.error(`[ifood-integration] erro buscando motivos de cancelamento do pedido ${order.id}:`, error);
          throw new ServiceUnavailableError('Não foi possível carregar os motivos do iFood');
        }
      },
    );

    // specs/0235 REQ-3 — resposta do operador à negociação de cancelamento pedida pelo cliente/iFood
    // (`HANDSHAKE_DISPUTE`). Se o iFood recusar a resposta, nada muda localmente.
    application.post(
      '/restaurants/me/orders/:id/ifood-dispute/accept',
      ...operatorAuthenticated,
      async (req: Request, res: Response) => {
        const { reason } = parseBody(acceptIFoodDisputeSchema, req.body ?? {});
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        const dispute = this.requirePendingIFoodDispute(order);
        if (dispute.acceptReasons?.length && (!reason || !dispute.acceptReasons.includes(reason))) {
          throw new BadRequestError('Escolha um dos motivos de aceite enviados pelo iFood');
        }
        await this.callIFoodDispute(order, (client, token) => client.acceptDispute(token, dispute.disputeId, dispute.acceptReasons?.length ? reason : undefined));
        const updated = await this.orderRepository.updateIFoodDispute(order.id, { ...dispute, status: 'accepted', respondedAt: new Date().toISOString() });
        res.json(200, updated);
      },
    );

    application.post(
      '/restaurants/me/orders/:id/ifood-dispute/reject',
      ...operatorAuthenticated,
      async (req: Request, res: Response) => {
        const { reason } = parseBody(rejectIFoodDisputeSchema, req.body);
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        const dispute = this.requirePendingIFoodDispute(order);
        await this.callIFoodDispute(order, (client, token) => client.rejectDispute(token, dispute.disputeId, reason));
        const updated = await this.orderRepository.updateIFoodDispute(order.id, { ...dispute, status: 'rejected', respondedAt: new Date().toISOString() });
        res.json(200, updated);
      },
    );

    // REQ-3: cancelamento pela retaguarda exige motivo (registrado na linha do tempo) e é
    // permitido num conjunto de estados mais amplo que o autocancelamento do cliente
    // (`isOrderCancellableByOperator`, specs/0006 REQ-6 é mais restrito).
    application.patch(
      '/restaurants/me/orders/:id/cancel',
      ...operatorAuthenticated,
      async (req: Request, res: Response) => {
        const { reason, ifoodCancellationCode, rappiCancelType } = parseBody(cancelOrderWithReasonSchema, req.body);
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);

        if (!isOrderCancellableByOperator(order.status)) {
          throw new BadRequestError('Pedido não pode mais ser cancelado');
        }
        // specs/0308-integracao-rappi REQ-7 — pedido Rappi ainda não aceito só é recusado lá com um dos
        // motivos aceitos pela Rappi; sem ele, nada muda (a tela sempre pede o motivo).
        const rappiNotTaken = order.source === 'rappi' && order.status === 'aguardandoConfirmacao';
        if (rappiNotTaken && !rappiCancelType) {
          throw new BadRequestError('Escolha o motivo da recusa aceito pela Rappi.');
        }

        // specs/0361 REQ-14 — atômico: cancelamentos simultâneos → um vence, os outros 409 sem efeitos.
        const updated = await this.orderRepository.transitionStatus(order.id, order.status, 'cancelado', req.restaurantId, reason);
        if (!updated) throw new ConflictError('O pedido mudou de situação. Atualize a tela.');
        if (order.items.some((item) => (item.stockReservations?.length ?? 0) > 0)) {
          await this.requireStockReservationService().releaseOrderReservations(order.restaurantId, order.id, order.items);
        }
        if (order.orderType === 'table' && order.tableId) {
          await this.tableRepository?.releaseFromOrder(order.tableId, req.restaurantId!, order.id);
        }
        await this.tryRefundOrderPixViaAsaas(order);
        await this.tryRefundOrCancelOrderPixViaMercadoPago(order);
        await this.cancelPendingPixPayment(order);
        await this.tryRefundOrderCardOnlineViaMercadoPago(order);
        await this.tryRefundOrderCardOnlineViaAsaas(order);
        // specs/0213-caixa-pix-na-confirmacao REQ-3/REQ-4 — estorna o movimento automático de
        // caixa (ledger interno, diferente do estorno de dinheiro real acima) se o pedido Pix já
        // tinha passado por "confirmado" antes de ser cancelado.
        // specs/0226 T023 — estorno que falhou: o dinheiro ainda não saiu; a saída entra no "Já devolvi".
        if (!(await this.isRefundPending(order.id))) await this.tryReverseAutomaticCashEntry(order, cashMovementOperatorFrom(req));
        await this.refundCashbackIfUsed(order);
        // specs/0090-integracao-ifood REQ-6 — cancelar na retaguarda um pedido de origem iFood
        // também solicita o cancelamento na API deles.
        await this.tryCancelOrderViaIFood(updated, reason, ifoodCancellationCode);
        // specs/0122-integracao-99food REQ-5 — mesmo raciocínio, API diferente.
        await this.tryCancelOrderVia99Food(updated, reason);
        // specs/0212-integracao-keeta REQ-5 — mesmo raciocínio, API diferente.
        await this.tryCancelOrderViaKeeta(updated, reason);
        // specs/0308-integracao-rappi REQ-7 — antes do aceite, recusa na Rappi; depois, a Rappi não tem
        // cancelamento pelo restaurante (Q-6): cancela só aqui e a web avisa.
        const rappiWarning = order.source === 'rappi' && !rappiNotTaken ? 'cancel-after-take' : undefined;
        if (rappiNotTaken && rappiCancelType) await this.tryRejectOrderViaRappi(updated, rappiCancelType, reason);
        // Pedido explícito do usuário (16/11/2026) — achado da revisão da mudança de gatilho
        // fiscal pra "saiuParaEntrega" (ver docstring de `fiscalConfigRepository` no construtor):
        // cancelar aqui um pedido com nota já emitida não pode deixá-la esquecida como "emitido".
        await this.cancelFiscalDocumentIfEmitted(order, reason);
        // specs/0241 AC-1 — quem cancelou, com o motivo; o estorno (quando há) foi pedido logo acima.
        recordAudit(req, {
          area: 'pedidos',
          action: 'order.cancelled',
          description: `Cancelou o pedido #${order.orderNumber} (${formatAuditValue(order.total, 'money')}, ${PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod})`,
          target: orderAuditTarget(order),
          reason,
        });

        void this.whatsAppNotificationService.sendOrderStatusUpdate(updated, reason).catch((error) => {
          console.error(`[whatsapp] erro inesperado enviando atualização de status do pedido ${updated.id}:`, error);
        });

        res.json(200, rappiWarning ? { ...updated, rappiWarning } : updated);
      },
    );

    // specs/0021-papeis-operador REQ-3/REQ-4/T007 — confirmar Pix aceita os três papéis
    // (`dono`/`gerente`/`financeiro`): é a única exceção dentro de "pedidos gerais" (que só
    // `dono`/`gerente` acessam) — decisão de design (plan.md, ADR): ação com faces operacional
    // (fechar o pedido) e financeira (confirmar recebimento) ao mesmo tempo.
    const paymentConfirmAuthenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // specs/0226 T020 — o operador devolveu pelo painel do gateway o estorno que falhou no automático e marca
    // aqui: o pagamento vira `estornado` e o aviso "estorno pendente" some da retaguarda.
    application.post(
      '/restaurants/me/orders/:id/payment/refund-resolved',
      ...paymentConfirmAuthenticated,
      async (req: Request, res: Response) => {
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        const payment = await this.paymentRepository.findByOrderId(order.id);
        if (order.status !== 'cancelado' || !payment || payment.status !== 'aprovado' || !payment.refundFailedAt) {
          throw new ConflictError('Este pedido não tem estorno pendente');
        }
        // specs/0226 T023 — só houve entrada no caixa se o pedido passou por "confirmado". Antes de marcar como
        // estornado: se o lançamento falhar, o aviso continua e o operador clica de novo (não duplica).
        if (order.statusHistory.some((history) => history.status === 'confirmado')) await this.reverseAutomaticCashEntry(order, cashMovementOperatorFrom(req));
        const updatedPayment = await this.paymentRepository.markAsRefunded(order.id);
        recordAudit(req, {
          area: 'pedidos',
          action: 'order.refund_resolved',
          description: `Marcou "Já devolvi" no estorno pendente do pedido #${order.orderNumber} (${formatAuditValue(order.total, 'money')})`,
          target: orderAuditTarget(order),
        });
        res.json(200, { ...order, payment: this.toPaymentSummary(updatedPayment) });
      },
    );

    // specs/0271 REQ-2/D4 — "Ver Pix" do quadro: devolve o copia e cola do Mercado Pago enquanto o Pix está pendente
    // (mesmas permissões do "Pix recebido"). 404 quando não há cobrança do Mercado Pago (Pix por fora) ou já foi pago.
    application.get(
      '/restaurants/me/orders/:id/pix',
      ...paymentConfirmAuthenticated,
      async (req: Request, res: Response) => {
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        const payment = await this.paymentRepository.findByOrderId(order.id);
        if (order.status === 'cancelado' || payment?.method !== 'pix' || payment.status !== 'pendente' || payment.provider !== 'mercadopago' || !payment.pixPayload) {
          throw new NotFoundError('Este pedido não tem Pix do Mercado Pago pendente');
        }
        // O Pix é gerado logo depois de criar o pedido (app e PDV): o prazo conta da criação.
        const expiresAt = new Date(new Date(order.createdAt).getTime() + ORDER_PIX_EXPIRATION_MINUTES * 60_000).toISOString();
        res.json(200, { code: payment.pixPayload, expiresAt });
      },
    );

    // specs/0020-pix-no-app REQ-4/REQ-5/T005 — confirmação manual do Pix pelo operador (sem
    // gateway/webhook): só válida quando `Payment.method == 'pix'` e `status == 'pendente'`, e
    // nunca para pedido cancelado (specs/0226 REQ-B12)
    // (senão 409, mesmo padrão de erro já usado em `specs/0014`/`specs/0015` pra transições
    // inválidas — ex. `ReceivePurchaseOrderService`).
    application.patch(
      '/restaurants/me/orders/:id/payment/confirm',
      ...paymentConfirmAuthenticated,
      async (req: Request, res: Response) => {
        const order = await this.findOwnedOrderForRestaurant(req.params.id, req.restaurantId!);
        const payment = await this.paymentRepository.findByOrderId(order.id);

        if (order.status === 'cancelado') {
          throw new ConflictError('Pedido cancelado: o Pix não pode ser confirmado');
        }
        if (!payment || payment.method !== 'pix' || payment.status !== 'pendente') {
          throw new ConflictError('Pagamento não pode ser confirmado');
        }

        // specs/0140-confirmacao-automatica-pix REQ-1/REQ-1a — mesma lógica de confirmação
        // (marcar aprovado + avançar status + notificar) usada pelo webhook gateway-agnóstico
        // (REQ-1b, `PaymentWebhookController`), extraída pra `ConfirmOnlinePaymentService` pra
        // garantir o mesmo comportamento nas duas origens. Achado real (pedido explícito do
        // usuário) — `manual: true` porque este é um clique humano do operador ("Pix recebido"):
        // sempre avança o pedido, independente de `autoConfirmPaymentMethods` (essa config só
        // controla o caminho automático — webhook sem ninguém olhando).
        const { order: updatedOrder, payment: updatedPayment } = await new ConfirmOnlinePaymentService(
          this.paymentRepository,
          this.orderRepository,
          this.restaurantRepository,
          this.whatsAppNotificationService,
          this.recomputeRestaurantBilling,
          this.cashRegisterService,
        ).confirm(order, { manual: true });
        recordAudit(req, {
          area: 'pedidos',
          action: 'order.pix_confirmed_manually',
          description: `Confirmou "Pix recebido" no pedido #${order.orderNumber} (${formatAuditValue(order.total, 'money')})`,
          target: orderAuditTarget(order),
        });

        markSuccessLog(req, 'pagamento aprovado', updatedOrder); // specs/0249 S09 — Pix confirmado pelo operador
        res.json(200, { ...updatedOrder, payment: this.toPaymentSummary(updatedPayment) });
      },
    );

    // REQ-4 — agregado calculado on demand, sempre escopado ao restaurante do operador logado
    // (nunca por parâmetro de rota).
    application.get('/restaurants/me/sales-summary', ...operatorAuthenticated, async (req: Request, res: Response) => {
      const { from, to } = parseBody(salesSummaryQuerySchema, req.query);
      const summary = await this.orderRepository.getSalesSummary(req.restaurantId!, new Date(from), new Date(to));
      res.json(200, summary);
    });

    // REQ-8: rota **pública** (sem `firebaseAuthMiddleware`) — resolve só pelo `trackingToken`
    // (aleatório, não sequencial), nunca pelo `id`; devolve um subconjunto do pedido (sem
    // `customerId`/`restaurantId`/`deliveryAddress`, que identificariam o cliente).
    application.get('/orders/track/:token', async (req: Request, res: Response) => {
      const order = await this.orderRepository.findByTrackingToken(req.params.token);
      const found = this.render(order);
      // specs/0175-cobranca-assinatura-asaas REQ-25 — "acompanhamento de pedidos existentes" por
      // link direto, mesmo sentinela já usado por `GET /restaurants/resolve/:slug`: nunca expõe
      // dado do pedido pra visitante de restaurante bloqueado (REQ-30).
      const restaurant = await this.restaurantRepository.findById(found.restaurantId);
      if (restaurant && isRestaurantBlocked(restaurant)) {
        res.json(200, { blocked: true });
        return;
      }
      res.json(200, this.toPublicView(found));
    });
  }

  /**
   * specs/0022-cupons-desconto REQ-2/REQ-4/REQ-6 — sem `couponCode` no corpo, devolve
   * `{ discount: 0 }` direto (maioria dos pedidos, sem overhead de I/O extra). Com `couponCode`:
   * revalida (`validateCoupon`, mesma função pura usada por `CouponsController.validate`) e, só
   * se válido, tenta o compare-and-swap do limite de uso (`incrementUsageIfWithinLimit`) **antes**
   * de criar o `Order` — na ordem inversa (criar o pedido primeiro, incrementar depois) uma falha
   * no incremento deixaria um `Order` já criado com desconto aplicado sobre um cupom que estourou
   * o limite; nesta ordem, se o incremento falhar (`null`, limite atingido por uma requisição
   * concorrente que chegou primeiro), nada foi persistido ainda e a resposta é 409 (REQ-4/AC-4,
   * mesmo padrão de `ReceivePurchaseOrderService`, specs/0015). O único cenário não atômico que
   * resta é entre o incremento (sucesso) e a criação do `Order` em si — sem transação
   * multi-documento disponível (MongoDB standalone, mesma decisão de specs/0015): se a criação do
   * pedido falhar depois do incremento, o contador fica um a mais sem um pedido correspondente —
   * risco aceito, raro (sem I/O de rede no meio) e reconciliável manualmente, mesmo racional do
   * ADR de `specs/0015-estoque-compras`.
   */
  private async validateOrderCoupon(
    couponCode: string | undefined,
    restaurantId: string,
    customerId: string,
    orderSubtotal: number,
  ): Promise<{ discount: number; couponCode?: string; couponId?: string }> {
    if (!couponCode) return { discount: 0 };

    const normalizedCode = couponCode.trim().toUpperCase();
    const coupon = await this.couponRepository.findByCode(restaurantId, normalizedCode);
    const customerUsageCount = coupon
      ? await this.orderRepository.countByCustomerAndCoupon(restaurantId, customerId, coupon.code)
      : 0;

    const result = validateCoupon({ coupon, orderSubtotal, now: new Date(), customerUsageCount });
    // `result.valid === false` (não `!result.valid`) — com `tsconfig.json` `strict: false`
    // (`strictNullChecks` desligado), a narrowing de union discriminada por literal booleano só
    // funciona com a comparação explícita, não com negação (`!result.valid` não estreita o tipo
    // e falha o build tentando acessar `.reason` em `ValidateCouponResult`).
    if (result.valid === false) {
      throw new BadRequestError(result.reason);
    }

    return { discount: result.discountAmount, couponCode: coupon!.code, couponId: coupon!.id };
  }

  /** REQ-4 — enforcement atômico do limite total (a validação acima, contra o dado já lido, não basta
   * sob concorrência). */
  private async consumeCouponUsage(couponId: string): Promise<void> {
    const incremented = await this.couponRepository.incrementUsageIfWithinLimit(couponId);
    if (!incremented) {
      throw new ConflictError('Cupom atingiu o limite de uso');
    }
  }

  /**
   * specs/0131-cashback-app REQ-6 — devolve ao saldo o valor de cashback resgatado num pedido
   * cancelado antes de entregar (único momento em que cancelar é possível —
   * `order-status-transitions.ts`, `entregue` é terminal). Fire-and-forget/try-catch: falha na
   * devolução nunca reverte o cancelamento, que já aconteceu.
   */
  private async refundCashbackIfUsed(order: IOrder): Promise<void> {
    if (!order.cashbackUsed || !this.customerBalanceService) return;
    try {
      await this.customerBalanceService.refundRedemption(order.customerId, order.restaurantId, order.cashbackUsed, order.id);
    } catch (error) {
      console.error(`[customer-balance] erro inesperado devolvendo cashback do pedido ${order.id}:`, error);
    }
  }

  /**
   * Pedido explícito do usuário (16/11/2026) — gatilho fiscal em "saiuParaEntrega" (ver
   * `handleStatusChangeSideEffects`) tornou possível cancelar um pedido que já tem nota emitida
   * (antes impossível, a nota só emitia em "entregue", terminal/não cancelável). Cancela a nota
   * junto, dentro da mesma janela de 30 minutos da SEFAZ que `FocusNfeApiClient.cancelNfce` exige
   * (`order.fiscal.emittedAt`) — fora da janela, não tenta (a SEFAZ rejeitaria de qualquer forma):
   * fica `emitido` pra o operador resolver manualmente depois (mesmo fluxo que já existe hoje pra
   * nota rejeitada/pendente). Fire-and-forget/try-catch, mesmo padrão de `refundCashbackIfUsed`
   * acima: falha aqui nunca reverte o cancelamento do pedido, que já aconteceu.
   */
  private async cancelFiscalDocumentIfEmitted(order: IOrder, reason: string): Promise<void> {
    if (order.fiscal?.status !== 'emitido' || !order.fiscal.ref) return;
    if (!this.fiscalEmissionService || !this.fiscalConfigRepository) return;
    if (!order.fiscal.emittedAt || Date.now() - new Date(order.fiscal.emittedAt).getTime() > 30 * 60_000) {
      console.error(`[fiscal-integration] pedido ${order.id} cancelado com nota emitida fora da janela de 30min — cancele manualmente se ainda possível`);
      return;
    }
    try {
      const config = await this.fiscalConfigRepository.findByRestaurantId(order.restaurantId);
      if (!config) return;
      await this.fiscalEmissionService.cancelDocument(order, config, `Pedido cancelado: ${reason}`);
    } catch (error) {
      console.error(`[fiscal-integration] erro inesperado cancelando documento fiscal do pedido ${order.id}:`, error);
    }
  }

  // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — busca o `Product` de cada
  // item só uma vez (mesmo produto pode se repetir entre itens do carrinho), pra resolver
  // `linkedProductId` de cada seleção contra a árvore atual de `additionalGroups`.
  //
  // Achado crítico da auditoria pré-produção (31/10/2026) — "preço do pedido nunca é revalidado
  // contra o catálogo real": além de resolver os vínculos de estoque, agora também rejeita (400)
  // quando `unitPrice` de algum item não bate com o preço recalculado do catálogo atual
  // (`findOrderItemPriceMismatches`). O filtro por `restaurantId` abaixo fecha de quebra um
  // segundo buraco — `productRepository.findById` busca por id GLOBAL, sem filtro de
  // restaurante — que deixaria um `productId` de outro restaurante ser tratado como "real" tanto
  // pra resolução de estoque quanto pra esta validação de preço.
  // specs/0354 — também confere os adicionais obrigatórios e devolve nome/adicionais do catálogo.
  private async resolveItemsLinkedProducts(items: IOrderItem[], restaurant: IRestaurant, orderInstant: Date): Promise<IOrderItem[]> {
    const productIds = [...new Set(items.map((item) => item.productId))];
    const products = await Promise.all(productIds.map((id) => this.productRepository.findById(id, { pricingAt: orderInstant })));
    const productsById = new Map(
      products.filter((product) => product !== null && product.restaurantId === restaurant.id).map((product) => [product.id, product]),
    );

    assertOrderItemsAvailable(items, productsById, 'delivery');
    const categoryIds = [...new Set([...productsById.values()].map((product) => product.menuCategoryId).filter(Boolean))];
    const categories = this.menuCategoryRepository ? await Promise.all(categoryIds.map((id) => this.menuCategoryRepository!.findById(id))) : [];
    const categoryActiveDaysById = new Map(categories.filter((category) => category !== null).map((category) => [category.id, category.activeDays]));
    assertOrderItemsOnSaleAt(items, productsById, categoryActiveDaysById, orderInstant);

    const mismatches = findOrderItemPriceMismatches(items, productsById);
    if (mismatches.length > 0) {
      const description = mismatches.map((mismatch) => `${mismatch.productName} (enviado R$ ${mismatch.sentUnitPrice})`).join(', ');
      throw new BadRequestError(`Preço divergente do catálogo atual: ${description}`);
    }
    // specs/0379 REQ-11/D7 — app e totem não vendem por peso; quantidade inteira.
    assertOrderItemQuantities(items, productsById, { allowWeighed: false });

    assertRequiredSelections(items, productsById, { stockControlEnabled: restaurant.stockControlEnabled ?? false, checkNested: true });

    // A conferência de preço acima já recusou item sem produto no mapa.
    return items.map((item) => resolveOrderItemFromCatalog(item, productsById.get(item.productId)!));
  }

  private requireStockReservationService(): StockReservationService {
    if (!this.stockReservationService) throw new ConflictError('Controle de estoque indisponível no servidor');
    return this.stockReservationService;
  }

  private async findOwnedOrder(id: string, customerId: string): Promise<IOrder> {
    const order = await this.orderRepository.findById(id);
    if (!order || order.customerId !== customerId) throw new NotFoundError('Pedido não encontrado');
    return order;
  }

  private async findOwnedOrderForRestaurant(id: string, restaurantId: string): Promise<IOrder> {
    const order = await this.orderRepository.findById(id);
    if (!order || order.restaurantId !== restaurantId) throw new NotFoundError('Pedido não encontrado');
    return order;
  }

  /**
   * Efeitos colaterais de uma mudança de status (WhatsApp/caixa automático/cashback-fidelidade/
   * emissão fiscal quando "entregue") — extraído do handler de `PATCH /orders/:id/status` pra
   * poder ser reusado por `markDeliveredViaExternalCourier` (specs/0121-integracao-uber-entregas
   * REQ-6), sem duplicar a lógica quando uma entrega via Uber Direct é marcada como concluída.
   */
  private async handleStatusChangeSideEffects(updated: IOrder, status: OrderStatus, cashOperator?: CashMovementOperator): Promise<void> {
    // specs/0013-notificacoes-whatsapp REQ-2/REQ-4 — mesma lógica fire-and-forget do REQ-1.
    void this.whatsAppNotificationService.sendOrderStatusUpdate(updated).catch((error) => {
      console.error(`[whatsapp] erro inesperado enviando atualização de status do pedido ${updated.id}:`, error);
    });

    // specs/0014-financeiro REQ-5 — delivery e retirada lançam o movimento ao chegar em
    // "entregue" (não há status separado pros dois). Pedido de mesa lança um movimento por
    // pagamento, no `TableOrderService`, e não de novo aqui. Sem sessão aberta o serviço
    // não grava nada. Protegido por try/catch: falha na contabilização não reverte o status.
    // specs/0042 — pedido pago antes da entrega (Pix/cartão online) conta no faturamento já na
    // confirmação (mesma regra do caixa), então a faixa também é recalculada nesse momento.
    const affectsBilling = status === 'entregue' || (status === 'confirmado' && updated.orderType !== 'table' && isPaidBeforeDelivery(updated));
    if (affectsBilling && this.recomputeRestaurantBilling) {
      void this.recomputeRestaurantBilling.call(updated.restaurantId).catch((error) => {
        console.error(`[billing] falha ao recalcular faturamento do restaurante ${updated.restaurantId}:`, error);
      });
    }
    // specs/0213-caixa-pix-na-confirmacao REQ-1/REQ-2 — Pix já está pago antes da entrega (o
    // dinheiro já caiu na conta do restaurante na confirmação), então lança no caixa em
    // "confirmado" em vez de "entregue"; as demais formas (dinheiro/cartão/cartão online)
    // continuam lançando só na entrega, como sempre, já que só existem fisicamente ali.
    // specs/0234 — o cartão online do app (Mercado Pago) também já está pago na confirmação.
    if (status === 'entregue' && updated.orderType !== 'table' && !isPaidBeforeDelivery(updated)) {
      await this.recordDeliverySaleInCashRegister(updated, cashOperator);
    }
    if (status === 'confirmado' && updated.orderType !== 'table' && isPaidBeforeDelivery(updated)) {
      await this.recordDeliverySaleInCashRegister(updated, cashOperator);
    }
    // specs/0131-cashback-app REQ-2 / specs/0132-programa-fidelidade-app REQ-2/REQ-3 — mesmo
    // corte de `orderType !== 'table'` e mesmo try/catch não-bloqueante do caixa automático
    // acima: falha ao creditar nunca reverte o status, que já avançou.
    if (status === 'entregue' && updated.orderType !== 'table' && this.customerBalanceService) {
      try {
        const restaurant = await this.restaurantRepository.findById(updated.restaurantId);
        // specs/0290-cashback-fidelidade-por-produto-categoria — sem produtos/categorias escolhidos,
        // a base é `updated.total`, como antes (já líquido do cashback resgatado no mesmo pedido —
        // `total = subtotal + deliveryFee - discount - cashbackUsed`, specs/0131 REQ-2). Com escolha,
        // é o valor dos itens participantes, sem taxa de entrega e com desconto/cashback usado
        // abatidos proporcionalmente; a categoria de cada produto é a de agora.
        const cashbackScope = { productIds: restaurant?.cashbackProductIds, categoryIds: restaurant?.cashbackCategoryIds };
        const loyaltyScope = { productIds: restaurant?.loyaltyProductIds, categoryIds: restaurant?.loyaltyCategoryIds };
        const needsCategories =
          (!!restaurant?.cashbackPercent && hasRewardScope(cashbackScope)) || (!!restaurant?.loyaltyGoalOrders && hasRewardScope(loyaltyScope));
        const categoryByProductId = new Map<string, string>();
        if (needsCategories) {
          const products = await this.productRepository.findManyByIds([...new Set(updated.items.map((item) => item.productId))]);
          for (const product of products) categoryByProductId.set(product.id, product.menuCategoryId);
        }
        const rewardBase = computeRewardBase(updated, cashbackScope, loyaltyScope, categoryByProductId);
        if (restaurant?.cashbackPercent) {
          const cashbackAmount = Math.round((restaurant.cashbackPercent / 100) * rewardBase.cashbackBase * 100) / 100;
          if (cashbackAmount > 0) {
            await this.customerBalanceService.creditCashback(updated.customerId, updated.restaurantId, cashbackAmount, updated.id);
          }
        }
        // specs/0192-ajustes-banner-fidelidade-pix-asaas REQ-5/REQ-6 — pedido abaixo do mínimo
        // configurado não gera carimbo nenhum (nem avança nem retrocede o contador atual). Sem mínimo
        // configurado (ausente/0), `?? 0` preserva o comportamento de antes: todo pedido conta.
        // specs/0290 — com produtos/categorias escolhidos, o mínimo é medido sobre os itens
        // participantes, e pedido sem nenhum item participante não conta.
        const meetsLoyaltyMinOrderValue =
          rewardBase.loyaltyHasParticipatingItem && rewardBase.loyaltyBase >= (restaurant?.loyaltyMinOrderValue ?? 0);
        if (restaurant?.loyaltyGoalOrders && meetsLoyaltyMinOrderValue) {
          const stampCount = await this.customerBalanceService.incrementLoyaltyStamp(updated.customerId, updated.restaurantId);
          if (stampCount >= restaurant.loyaltyGoalOrders) {
            await this.customerBalanceService.creditLoyaltyReward(
              updated.customerId,
              updated.restaurantId,
              restaurant.loyaltyRewardValue ?? 0,
              updated.id,
            );
            await this.customerBalanceService.resetLoyaltyStamp(updated.customerId, updated.restaurantId);
          }
        }
      } catch (error) {
        console.error(`[customer-balance] erro inesperado creditando cashback/fidelidade do pedido ${updated.id}:`, error);
      }
    }

    // Pedido explícito do usuário (16/11/2026) — gatilho movido de "entregue" pra
    // "saiuParaEntrega"/"pronto para retirada": é o momento em que o pedido ainda está no
    // estabelecimento, a tempo de imprimir o cupom fiscal e grudar no pacote antes de sair (em
    // "entregue" já é tarde, o pedido já saiu). Decisão B (explicada ao usuário) — ESPERA a
    // emissão terminar (até um teto de 10s) antes de responder, pra tentar ao máximo não deixar o
    // pedido avançar sem nota; depois do teto, libera mesmo assim (o serviço nunca lança — ver
    // `FiscalEmissionService` — a emissão continua rodando em background e, se terminar depois,
    // o cupom ainda entra na fila de impressão fiscal normalmente).
    // specs/0212-integracao-keeta REQ-8 — "saiuParaEntrega" de um pedido `pickup` é "pronto pra
    // retirada" (mesmo significado documentado em `order-status-transitions.ts`); só esse canal
    // exige avisar a API externa desse passo intermediário (iFood/99Food não têm essa chamada).
    if (status === 'saiuParaEntrega') {
      await this.tryMarkReadyViaKeeta(updated);
    }

    if (status === 'saiuParaEntrega' && this.fiscalEmissionService) {
      const emission = this.fiscalEmissionService.emitForOrder(updated).catch((error) => {
        console.error(`[fiscal-integration] erro inesperado emitindo documento fiscal do pedido ${updated.id}:`, error);
      });
      // `clearTimeout` quando a emissão termina primeiro — sem isso o timer de 10s fica
      // pendurado até estourar sozinho mesmo com a resposta já liberada, atrasando o shutdown do
      // processo (visível nos testes como "worker process failed to exit gracefully").
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 10_000);
        void emission.finally(() => {
          clearTimeout(timeout);
          resolve();
        });
      });
    }
  }

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-1/REQ-2 — corpo comum extraído de
   * `handleStatusChangeSideEffects` (chamado em "confirmado" pra Pix, em "entregue" pras demais
   * formas). Sem sessão aberta o serviço não grava nada. Protegido por try/catch: falha na
   * contabilização nunca reverte o status, que já avançou.
   */
  private async recordDeliverySaleInCashRegister(order: IOrder, operator?: CashMovementOperator): Promise<void> {
    try {
      await this.cashRegisterService.addAutomaticEntry({
        restaurantId: order.restaurantId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: order.total,
        paymentMethod: order.paymentMethod,
        source: order.source,
        // specs/0387 REQ-2/REQ-3 — quem moveu o pedido no quadro; sem pessoa (marketplace, entregador externo) = "Automático".
        operator,
      });
    } catch (error) {
      console.error(`[financeiro] erro inesperado lançando movimento automático de caixa do pedido ${order.id}:`, error);
    }
  }

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-3/REQ-4/REQ-5 — chamado no cancelamento pelo
   * operador com o `order` lido ANTES do cancelamento (status original). Só Pix lança o
   * movimento automático antes da entrega (`recordDeliverySaleInCashRegister` acima); se o
   * pedido ainda estava em `aguardandoConfirmacao`, nunca existiu lançamento nenhum pra
   * estornar. Protegido por try/catch: falha no estorno nunca desfaz o cancelamento, que já
   * aconteceu.
   */
  private async tryReverseAutomaticCashEntry(order: IOrder, operator?: CashMovementOperator): Promise<void> {
    if (order.status === 'aguardandoConfirmacao') return;
    try {
      await this.reverseAutomaticCashEntry(order, operator);
    } catch (error) {
      console.error(`[financeiro] erro inesperado estornando movimento automático de caixa do pedido ${order.id}:`, error);
    }
  }

  private async reverseAutomaticCashEntry(order: IOrder, operator?: CashMovementOperator): Promise<void> {
    // specs/0234 — também o cartão online do app (Mercado Pago), que lança em "confirmado".
    if (order.orderType === 'table' || !isPaidBeforeDelivery(order)) return;
    await this.cashRegisterService.addAutomaticReversalEntry({
      restaurantId: order.restaurantId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      amount: order.total,
      paymentMethod: order.paymentMethod,
      source: order.source,
      operator,
    });
  }

  /** specs/0226 T023 — o estorno automático falhou e o operador ainda não devolveu. */
  private async isRefundPending(orderId: string): Promise<boolean> {
    try {
      const payment = await this.paymentRepository.findByOrderId(orderId);
      return payment?.status === 'aprovado' && Boolean(payment.refundFailedAt);
    } catch (error) {
      // O pedido já está cancelado: não pode interromper os passos seguintes. Sem saber, lança a saída
      // (como antes do T023); "Já devolvi" não duplica.
      console.error(`[financeiro] erro consultando estorno pendente do pedido ${orderId}:`, error);
      return false;
    }
  }

  /**
   * specs/0121-integracao-uber-entregas REQ-6 — chamado pelo webhook da Uber Direct quando a
   * entrega é marcada como "delivered". Só avança o status se o pedido estiver em
   * `saiuParaEntrega` (transição válida, `isValidOrderStatusTransition`) — se estiver em outro
   * estado (ex. ainda `emPreparo`), é um no-op silencioso: só quem chama
   * (`UberDeliveryWebhookController`) já atualizou `Order.uberDelivery`, sem tentar forçar uma
   * transição de status inválida.
   */
  async markDeliveredViaExternalCourier(orderId: string, restaurantId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.restaurantId !== restaurantId) return;
    if (!isValidOrderStatusTransition(order.status, 'entregue')) return;

    // specs/0121 T016 — condicional: se outro aviso simultâneo já entregou, `null` → no-op (sem
    // histórico/WhatsApp/caixa duplicados).
    const updated = await this.orderRepository.transitionStatus(order.id, order.status, 'entregue', restaurantId);
    if (!updated) return;
    await this.handleStatusChangeSideEffects(updated, 'entregue');
  }

  /**
   * specs/0121-integracao-uber-entregas T013 — pedido do usuário (29/11/2026, homologação): quando a
   * Uber avisa que o entregador COLETOU o pedido (`pickup_complete`/`dropoff`/`delivered`), o
   * pedido vai sozinho de `emPreparo` pra `saiuParaEntrega`. Antes o operador tinha que clicar em
   * "Saiu para entrega" — se esquecesse, o aviso "delivered" chegava com o pedido ainda em preparo
   * e `markDeliveredViaExternalCourier` virava no-op. Só avança quando a transição é válida
   * (`isValidOrderStatusTransition`) — já em `saiuParaEntrega`/`entregue`/cancelado, no-op.
   */
  async markOutForDeliveryViaExternalCourier(orderId: string, restaurantId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.restaurantId !== restaurantId) return;
    if (order.status !== 'emPreparo' || !isValidOrderStatusTransition(order.status, 'saiuParaEntrega')) return;

    // specs/0121 T016 — condicional: só o primeiro de vários avisos simultâneos avança.
    const updated = await this.orderRepository.transitionStatus(order.id, 'emPreparo', 'saiuParaEntrega', restaurantId);
    if (!updated) return;
    // specs/0235 REQ-1 — mesmo aviso ao iFood quando a saída vem do entregador externo (Uber).
    await this.tryNotifyIFoodOutForDelivery(updated);
    await this.handleStatusChangeSideEffects(updated, 'saiuParaEntrega');
  }

  /** specs/0226 REQ-B9 — `provider` entra pra retaguarda indicar "Pix automático — Mercado Pago"
   * (ausente = chave manual ou pagamento antigo). Não é segredo. */
  private toPaymentSummary(payment: IPayment): Pick<IPayment, 'method' | 'status' | 'provider'> & { refundPending?: boolean } {
    return {
      method: payment.method,
      status: payment.status,
      ...(payment.provider ? { provider: payment.provider } : {}),
      // specs/0226 T020 — estorno automático falhou e ainda não foi resolvido: a retaguarda avisa o operador.
      ...(payment.refundFailedAt && payment.status === 'aprovado' ? { refundPending: true } : {}),
    };
  }

  /** specs/0226 T020 (achado na homologação, item 2c) — o estorno automático falhou: além do log, marca o
   * pagamento para a retaguarda avisar o operador ("estorno pendente"). Nunca desfaz o cancelamento. */
  private async recordRefundFailure(order: IOrder, gateway: 'Mercado Pago' | 'Asaas', error: unknown): Promise<void> {
    const detail = error instanceof Error ? error.message : String(error);
    try {
      await this.paymentRepository.markRefundFailed(order.id, `${gateway}: ${detail}`);
    } catch (markError) {
      console.error(`[pagamentos] erro marcando estorno pendente do pedido ${order.id}:`, markError);
    }
  }

  /**
   * specs/0020-pix-no-app T002/T006 — usado só em `GET /orders/:id` (detalhe): inclui
   * `payment.status` sempre que existir `Payment` associado, e `pixCode` (copia-e-cola EMV/BR
   * Code) só quando `paymentMethod == 'pix'` e o pagamento ainda está `pendente` — depois de
   * confirmado (REQ-5), o código some da resposta (não só da tela) pra evitar pagamento
   * duplicado por engano.
   */
  private async attachPaymentDetails(order: IOrder): Promise<IOrder & { payment?: Pick<IPayment, 'method' | 'status' | 'provider'>; pixCode?: string; checkoutUrl?: string }> {
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment) return order;

    let pixCode: string | undefined;
    if (order.paymentMethod === 'pix' && payment.status === 'pendente') {
      // specs/0101-integracao-asaas (fase 1) — `pixPayload` (persistido na criação do pedido,
      // `tryChargeOrderPixViaAsaas`) tem prioridade sobre o BR Code local: só existe quando a
      // cobrança real no Asaas deu certo, e um recalculado (`buildOrderPixCode`) não teria
      // relação com ela.
      if (payment.pixPayload) {
        pixCode = payment.pixPayload;
      } else {
        const restaurant = await this.restaurantRepository.findById(order.restaurantId);
        if (restaurant) pixCode = buildOrderPixCode(restaurant, order);
      }
    }

    // specs/0170-integracao-mercado-pago (REQ-2) — some da resposta depois de aprovado, mesmo
    // raciocínio do `pixCode` acima (evita reabrir a WebView de um pagamento já concluído).
    // specs/0226 REQ-A20 — também com o cartão RECUSADO: o cliente tenta outro cartão no mesmo checkout.
    // specs/0249 S75 — pedido cancelado nunca oferece o checkout ("Pagar agora").
    const canRetryCard = order.status !== 'cancelado' && (payment.status === 'pendente' || payment.status === 'recusado');
    const checkoutUrl = order.paymentMethod === 'creditCardOnline' && canRetryCard ? payment.checkoutUrl : undefined;

    return { ...order, payment: this.toPaymentSummary(payment), pixCode, checkoutUrl };
  }

  /** specs/0226 REQ-B13 — Pix ainda não pago num pedido cancelado deixa de ficar `pendente` para sempre.
   * Roda depois do cancelamento da cobrança no Mercado Pago (que procura o pagamento pendente). Falha é
   * logada e nunca desfaz o cancelamento. Um aviso de pago que chegue depois é estornado (REQ-B14).
   *
   * specs/0249 S75 — o mesmo para o cartão online do Mercado Pago ainda não pago (ou recusado): o app deixa de
   * oferecer "Pagar agora" num pedido cancelado, e um pagamento que chegue depois é estornado pelo webhook. O
   * cartão pelo Asaas fica de fora (o webhook do Asaas não estorna pagamento atrasado). */
  private async cancelPendingPixPayment(order: IOrder): Promise<void> {
    if (order.paymentMethod !== 'pix' && order.paymentMethod !== 'creditCardOnline') return;
    const label = order.paymentMethod === 'pix' ? 'Pix' : 'cartão online';
    try {
      if (order.paymentMethod === 'creditCardOnline') {
        const payment = await this.paymentRepository.findByOrderId(order.id);
        if (!payment || payment.provider === 'asaas') return;
      }
      await this.paymentRepository.markAsCancelledIfPending(order.id);
    } catch (error) {
      console.error(`[pagamentos] erro marcando como cancelado o ${label} pendente do pedido ${order.id}:`, error);
    }
  }

  /** specs/0226 REQ-B4/REQ-B5 — pedido com Pix do Mercado Pago cancelado: pago → estorno
   * (`markAsRefunded`); ainda não pago → cancela a cobrança pra o QR deixar de valer (melhor
   * esforço). Falha é logada e nunca desfaz o cancelamento, que já aconteceu (mesmo padrão do Asaas). */
  private async tryRefundOrCancelOrderPixViaMercadoPago(order: IOrder): Promise<void> {
    if (order.paymentMethod !== 'pix') return;
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment || payment.provider !== 'mercadopago' || !payment.externalReference) return;
    if (payment.status !== 'aprovado' && payment.status !== 'pendente') return;

    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.mercadoPagoAccessToken) {
      console.error(`[mercadopago] pedido ${order.id} cancelado com Pix do Mercado Pago, mas o restaurante não está mais vinculado — resolver manualmente`);
      if (payment.status === 'aprovado') await this.recordRefundFailure(order, 'Mercado Pago', new Error('restaurante não está mais vinculado ao Mercado Pago'));
      return;
    }

    const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);
    try {
      if (payment.status === 'aprovado') {
        await client.refundOrder(restaurant.mercadoPagoAccessToken, payment.externalReference);
        await this.paymentRepository.markAsRefunded(order.id);
      } else {
        await client.cancelOrder(restaurant.mercadoPagoAccessToken, payment.externalReference);
      }
    } catch (error) {
      const action = payment.status === 'aprovado' ? 'estornando' : 'cancelando a cobrança do';
      console.error(`[mercadopago] erro inesperado ${action} Pix do pedido ${order.id} — cancelamento já efetivado, resolver manualmente:`, error);
      if (payment.status === 'aprovado') await this.recordRefundFailure(order, 'Mercado Pago', error);
    }
  }

  /** specs/0226 REQ-B1 — mesmo switch que libera o cartão online; sem o repositório (testes antigos)
   * vale como ligado, mesmo comportamento do check do cartão em `POST /orders`. */
  private async isMercadoPagoIntegrationEnabled(): Promise<boolean> {
    if (!this.platformConfigRepository) return true;
    return this.platformConfigRepository.isMercadoPagoIntegrationEnabled();
  }

  /** specs/0101-integracao-asaas (fase 1, REQ-6) — estorna no Asaas um pedido cancelado cujo Pix
   * já tinha sido aprovado por lá. Fire-and-forget com log (mesmo padrão dos disparos de
   * WhatsApp): uma falha no estorno nunca desfaz o cancelamento em si, que já aconteceu — fica
   * pro operador resolver manualmente no painel do Asaas se isso acontecer. */
  private async tryRefundOrderPixViaAsaas(order: IOrder): Promise<void> {
    if (order.paymentMethod !== 'pix') return;
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment || payment.status !== 'aprovado' || !payment.externalReference) return;
    // specs/0226 REQ-B0a — só Pix cobrado pelo Asaas (antigos); o do Mercado Pago tem estorno próprio.
    if (payment.provider === 'mercadopago') return;

    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.asaasApiKey) {
      if (payment.provider === 'asaas') await this.recordRefundFailure(order, 'Asaas', new Error('restaurante não está mais vinculado ao Asaas'));
      return;
    }

    try {
      const client = new AsaasClient(restaurant.asaasApiKey, environment.asaas.baseUrl);
      await client.refundCharge(payment.externalReference);
      await this.paymentRepository.markAsRefunded(order.id);
    } catch (error) {
      console.error(`[asaas] erro inesperado estornando o Pix do pedido ${order.id} — cancelamento já efetivado, resolver manualmente:`, error);
      await this.recordRefundFailure(order, 'Asaas', error);
    }
  }

  /** specs/0090-integracao-ifood REQ-5 — confirmação do operador na retaguarda propagada pro
   * iFood; nunca bloqueia a confirmação local (mesmo raciocínio de `tryRefundOrderPixViaAsaas`:
   * falha aqui é logada e engolida, o pedido já confirmou do nosso lado). */
  /** specs/0235 REQ-1 — avisa o iFood que o pedido está pronto (`readyToPickup`) e, quando a entrega é
   * do próprio restaurante, que saiu (`dispatch`, sempre depois do "pronto"). Nunca bloqueia a mudança
   * local (mesmo padrão de `tryConfirmOrderViaIFood`). */
  private async tryNotifyIFoodOutForDelivery(order: IOrder): Promise<void> {
    if (order.source !== 'ifood') return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const credentials = resolveIFoodCredentials(restaurant);
    if (!credentials) return;
    try {
      const accessToken = await this.ifoodAuthService.getAccessToken(credentials.clientId, credentials.clientSecret);
      await this.ifoodClient.readyToPickup(accessToken, order.id);
      if (order.orderType === 'delivery' && order.ifoodDeliveredBy !== 'IFOOD') {
        await this.ifoodClient.dispatch(accessToken, order.id);
      }
    } catch (error) {
      console.error(`[ifood-integration] erro inesperado avisando pronto/despacho do pedido ${order.id} no iFood:`, error);
    }
  }

  private requirePendingIFoodDispute(order: IOrder): NonNullable<IOrder['ifoodDispute']> {
    if (order.source !== 'ifood' || !order.ifoodDispute || order.ifoodDispute.status !== 'pending') {
      throw new BadRequestError('Este pedido não tem pedido de cancelamento do iFood aguardando resposta');
    }
    return order.ifoodDispute;
  }

  private async callIFoodDispute(order: IOrder, call: (client: IFoodClient, accessToken: string) => Promise<void>): Promise<void> {
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const credentials = resolveIFoodCredentials(restaurant);
        if (!credentials) throw new BadRequestError('Restaurante não está vinculado ao iFood');
    try {
      const accessToken = await this.ifoodAuthService.getAccessToken(credentials.clientId, credentials.clientSecret);
      await call(this.ifoodClient, accessToken);
    } catch (error) {
      console.error(`[ifood-integration] erro respondendo a negociação do pedido ${order.id} no iFood:`, error);
      throw new ServiceUnavailableError('O iFood não aceitou a resposta agora (o prazo pode ter acabado). Confira o pedido no portal do iFood.');
    }
  }

  /**
   * specs/0235 REQ-5 — status mudou do lado do marketplace (ex.: evento `CAN`/`CFM`/`DSP`/`CON` do iFood):
   * leva o pedido local até `target` etapa por etapa (`transitionStatus` atômico + os mesmos efeitos de
   * uma mudança pela retaguarda), SEM chamar o marketplace de volta. Já no status (ou além), nada muda.
   */
  async applyMarketplaceStatus(orderId: string, target: OrderStatus, reason?: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.status === target || order.status === 'cancelado') return;

    if (target === 'cancelado') {
      if (order.status === 'entregue') return;
      const updated = await this.orderRepository.transitionStatus(order.id, order.status, 'cancelado', order.restaurantId, reason);
      if (!updated) return;
      if (order.items.some((item) => (item.stockReservations?.length ?? 0) > 0)) {
        await this.requireStockReservationService().releaseOrderReservations(order.restaurantId, order.id, order.items);
      }
      await this.tryReverseAutomaticCashEntry(order);
      await this.refundCashbackIfUsed(order);
      await this.cancelFiscalDocumentIfEmitted(order, reason ?? 'Cancelado no marketplace');
      void this.whatsAppNotificationService.sendOrderStatusUpdate(updated, reason).catch((error) => {
        console.error(`[whatsapp] erro inesperado enviando atualização de status do pedido ${updated.id}:`, error);
      });
      return;
    }

    let current = order;
    for (let step = 0; step < 4 && current.status !== target; step++) {
      const next = nextOrderStatus(current.status);
      if (!next || next === 'cancelado') return;
      const updated = await this.orderRepository.transitionStatus(current.id, current.status, next, current.restaurantId);
      if (!updated) return;
      await this.handleStatusChangeSideEffects(updated, next);
      current = updated;
      if (next === target) return;
    }
  }

  private async tryConfirmOrderViaIFood(order: IOrder): Promise<void> {
    if (order.source !== 'ifood') return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const credentials = resolveIFoodCredentials(restaurant);
    if (!credentials) return;

    try {
      const accessToken = await this.ifoodAuthService.getAccessToken(credentials.clientId, credentials.clientSecret);
      await this.ifoodClient.confirmOrder(accessToken, order.id);
    } catch (error) {
      console.error(`[ifood-integration] erro inesperado confirmando o pedido ${order.id} no iFood:`, error);
    }
  }

  /** specs/0090-integracao-ifood REQ-6 — mesmo raciocínio de `tryConfirmOrderViaIFood` acima,
   * pro cancelamento (com motivo). */
  private async tryCancelOrderViaIFood(order: IOrder, reason: string, cancellationCode?: string): Promise<void> {
    if (order.source !== 'ifood') return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    const credentials = resolveIFoodCredentials(restaurant);
    if (!credentials) return;
    // specs/0090 T017 — o iFood exige o código do motivo; sem ele (ex. a lista do iFood não carregou
    // na retaguarda) não adianta chamar: o cancelamento fica só local e é preciso cancelar no portal.
    if (!cancellationCode) {
      console.error(`[ifood-integration] pedido ${order.id} cancelado sem motivo do iFood — cancelamento só local, cancelar também no portal do iFood`);
      return;
    }

    try {
      const accessToken = await this.ifoodAuthService.getAccessToken(credentials.clientId, credentials.clientSecret);
      await this.ifoodClient.requestCancellation(accessToken, order.id, reason, cancellationCode);
    } catch (error) {
      console.error(`[ifood-integration] erro inesperado cancelando o pedido ${order.id} no iFood:`, error);
    }
  }

  /** specs/0122-integracao-99food REQ-5 — mesmo raciocínio de `tryConfirmOrderViaIFood`
   * (nunca bloqueia a confirmação local), mas usa `order.ninetyNineFoodOrderId` — NUNCA
   * `order.id` (ver `plan.md`, "Risco real encontrado no código existente" sobre o equivalente
   * do iFood). */
  private async tryConfirmOrderVia99Food(order: IOrder): Promise<void> {
    if (order.source !== '99food' || !order.ninetyNineFoodOrderId) return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.ninetyNineFoodAppShopId || !restaurant.ninetyNineFoodAuthToken) return;

    try {
      const authToken = await this.ensureFresh99FoodAuthToken(restaurant);
      await this.ninetyNineFoodClient.confirmOrder(authToken, order.ninetyNineFoodOrderId);
    } catch (error) {
      console.error(`[99food-integration] erro inesperado confirmando o pedido ${order.ninetyNineFoodOrderId} no 99Food:`, error);
    }
  }

  /** specs/0122-integracao-99food REQ-5 — mesmo raciocínio de `tryCancelOrderViaIFood`.
   * `reason_id` sempre `1080` ("Other reason") com o texto do operador em `reason` — a 99Food
   * exige descrição nesse caso (doc oficial); não há correspondência confiável entre o texto
   * livre digitado na retaguarda e a lista fixa de `reason_id` deles (`plan.md`). */
  private async tryCancelOrderVia99Food(order: IOrder, reason: string): Promise<void> {
    if (order.source !== '99food' || !order.ninetyNineFoodOrderId) return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.ninetyNineFoodAppShopId || !restaurant.ninetyNineFoodAuthToken) return;

    try {
      const authToken = await this.ensureFresh99FoodAuthToken(restaurant);
      await this.ninetyNineFoodClient.cancelOrder(authToken, order.ninetyNineFoodOrderId, 1080, reason);
    } catch (error) {
      console.error(`[99food-integration] erro inesperado cancelando o pedido ${order.ninetyNineFoodOrderId} no 99Food:`, error);
    }
  }

  /** Renova o `auth_token` da loja se estiver perto de expirar, persistindo o resultado — ver
   * `NinetyNineFoodAuthService.ensureFreshAuthToken`. */
  private async ensureFresh99FoodAuthToken(restaurant: IRestaurant): Promise<string> {
    const { authToken, refreshed } = await this.ninetyNineFoodAuthService.ensureFreshAuthToken(restaurant.ninetyNineFoodAppShopId!, {
      authToken: restaurant.ninetyNineFoodAuthToken!,
      tokenExpiresAt: restaurant.ninetyNineFoodTokenExpiresAt,
    });
    if (refreshed) {
      await this.restaurantRepository.saveNinetyNineFoodBinding(restaurant.id, {
        appShopId: restaurant.ninetyNineFoodAppShopId!,
        authToken: refreshed.authToken,
        tokenExpiresAt: refreshed.tokenExpiresAt,
      });
    }
    return authToken;
  }

  /** specs/0212-integracao-keeta REQ-5 — mesmo raciocínio de `tryConfirmOrderViaIFood`/
   * `tryConfirmOrderVia99Food` (nunca bloqueia a confirmação local), usa
   * `order.keetaOrderViewId` — NUNCA `order.id` (mesmo cuidado documentado pro 99Food). */
  private async tryConfirmOrderViaKeeta(order: IOrder): Promise<void> {
    if (order.source !== 'keeta' || !order.keetaOrderViewId) return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.keetaShopId || !restaurant.keetaAccessToken || !restaurant.keetaRefreshToken) return;

    try {
      const accessToken = await this.ensureFreshKeetaAccessToken(restaurant);
      await this.keetaClient.confirmOrder(accessToken, restaurant.keetaShopId, order.keetaOrderViewId);
    } catch (error) {
      console.error(`[keeta-integration] erro inesperado confirmando o pedido ${order.keetaOrderViewId} na Keeta:`, error);
    }
  }

  /** specs/0212-integracao-keeta REQ-5 — mesmo raciocínio de `tryCancelOrderVia99Food`.
   * `cancelCode` sempre `"500000"` (único com `cancelReason` livre documentado, `plan.md`) com o
   * texto do operador — os outros 3 códigos fixos não têm texto confirmado publicamente ainda
   * (ver "Ambiguidades em aberto"). */
  private async tryCancelOrderViaKeeta(order: IOrder, reason: string): Promise<void> {
    if (order.source !== 'keeta' || !order.keetaOrderViewId) return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.keetaShopId || !restaurant.keetaAccessToken || !restaurant.keetaRefreshToken) return;

    try {
      const accessToken = await this.ensureFreshKeetaAccessToken(restaurant);
      await this.keetaClient.cancelOrder(accessToken, restaurant.keetaShopId, order.keetaOrderViewId, '500000', reason);
    } catch (error) {
      console.error(`[keeta-integration] erro inesperado cancelando o pedido ${order.keetaOrderViewId} na Keeta:`, error);
    }
  }

  /** specs/0212-integracao-keeta REQ-8 — sem equivalente em iFood/99Food: a Keeta exige avisar
   * explicitamente quando um pedido de retirada está pronto, antes de `/order/collect`. */
  private async tryMarkReadyViaKeeta(order: IOrder): Promise<void> {
    if (order.source !== 'keeta' || order.orderType !== 'pickup' || !order.keetaOrderViewId) return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.keetaShopId || !restaurant.keetaAccessToken || !restaurant.keetaRefreshToken) return;

    try {
      const accessToken = await this.ensureFreshKeetaAccessToken(restaurant);
      await this.keetaClient.markReadyForPickup(accessToken, restaurant.keetaShopId, order.keetaOrderViewId);
    } catch (error) {
      console.error(`[keeta-integration] erro inesperado marcando pronto o pedido ${order.keetaOrderViewId} na Keeta:`, error);
    }
  }

  /** specs/0308-integracao-rappi REQ-6 — `take` na Rappi. Erro que não seja de transição (`400`,
   * ex.: pedido já expirado — não repetir) tenta de novo até 3 vezes com espera crescente. */
  private async tryConfirmOrderViaRappi(order: IOrder): Promise<void> {
    if (order.source !== 'rappi' || !order.rappiOrderId || !this.rappiAuthService.isConfigured()) return;
    const rappiOrderId = order.rappiOrderId;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.rappiAuthService.withToken((token) => this.rappiClient.takeOrder(token, rappiOrderId));
        return;
      } catch (error) {
        if (error instanceof RappiInvalidTransitionError || attempt === 3) {
          console.error(`[rappi-integration] não foi possível aceitar o pedido ${rappiOrderId} na Rappi:`, error);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, this.rappiRetryDelayMs * attempt));
      }
    }
  }

  /** specs/0308-integracao-rappi REQ-7 — `reject` com o `cancel_type` escolhido. */
  private async tryRejectOrderViaRappi(order: IOrder, cancelType: RappiRejectType, reason: string): Promise<void> {
    if (order.source !== 'rappi' || !order.rappiOrderId || !this.rappiAuthService.isConfigured()) return;
    const rappiOrderId = order.rappiOrderId;
    try {
      await this.rappiAuthService.withToken((token) => this.rappiClient.rejectOrder(token, rappiOrderId, cancelType, reason || RAPPI_REJECT_TYPES[cancelType]));
    } catch (error) {
      console.error(`[rappi-integration] erro recusando o pedido ${rappiOrderId} na Rappi:`, error);
    }
  }

  /** specs/0308-integracao-rappi REQ-8 — `ready-for-pickup` no máximo uma vez por pedido (a Rappi trata
   * chamadas repetidas como uso indevido). `400` = a Rappi já fez a transição (modo automático, Q-7). */
  private async tryMarkReadyViaRappi(order: IOrder): Promise<void> {
    if (order.source !== 'rappi' || !order.rappiOrderId || order.rappiReadyNotifiedAt || !this.rappiAuthService.isConfigured()) return;
    if (!(await this.orderRepository.markRappiReadyNotified(order.id))) return;
    const rappiOrderId = order.rappiOrderId;
    try {
      await this.rappiAuthService.withToken((token) => this.rappiClient.readyForPickup(token, rappiOrderId));
    } catch (error) {
      if (error instanceof RappiInvalidTransitionError) {
        console.info(`[rappi-integration] pedido ${rappiOrderId} já estava pronto na Rappi.`);
        return;
      }
      console.error(`[rappi-integration] erro avisando a Rappi que o pedido ${rappiOrderId} está pronto:`, error);
    }
  }

  /** Renova o `accessToken` da loja se estiver perto de expirar, persistindo o resultado — ver
   * `KeetaAuthService.ensureFreshAccessToken`. */
  private async ensureFreshKeetaAccessToken(restaurant: IRestaurant): Promise<string> {
    const { accessToken, refreshed } = await this.keetaAuthService.ensureFreshAccessToken({
      accessToken: restaurant.keetaAccessToken!,
      refreshToken: restaurant.keetaRefreshToken!,
      tokenExpiresAt: restaurant.keetaTokenExpiresAt,
    });
    if (refreshed) {
      await this.restaurantRepository.saveKeetaBinding(restaurant.id, {
        shopId: restaurant.keetaShopId!,
        brandId: restaurant.keetaBrandId,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        tokenExpiresAt: refreshed.tokenExpiresAt,
      });
    }
    return accessToken;
  }

  /** specs/0170-integracao-mercado-pago (REQ-2) — cria a preferência de Checkout Pro em nome do
   * restaurante (`accessToken` DELE, não nosso) e persiste `checkoutUrl`/`externalReference` no
   * `Payment` já criado. Qualquer falha (token expirado, rede, API do Mercado Pago fora) é
   * logada e engolida — nunca propaga: o pedido já foi criado, e SEM fallback local (diferente
   * do Pix) — `checkoutUrl` simplesmente fica ausente, cabendo ao app reportar ao cliente. */
  private async tryCreateMercadoPagoPreference(order: IOrder, restaurant: IRestaurant): Promise<void> {
    try {
      const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);
      const trackingUrl = `${environment.publicApp.baseUrl}/${restaurant.slug}/pedidos/${order.id}`;
      const preference = await client.createPreference(restaurant.mercadoPagoAccessToken!, {
        orderId: order.id,
        // specs/0226 REQ-A1 — um único item com o TOTAL do pedido (itens + entrega − descontos −
        // cashback). Antes mandava os itens um a um, e taxa de entrega/descontos ficavam de fora.
        // specs/0226 REQ-A17 — código, descrição e categoria do item (ações pendentes da
        // "Qualidade da integração"). `others`: a lista oficial do Mercado Pago não tem comida.
        items: [
          {
            id: `pedido-${order.orderNumber}`,
            title: `Pedido #${order.orderNumber} - ${restaurant.name}`,
            description: describeOrderItemsForMercadoPago(order),
            categoryId: 'others',
            quantity: 1,
            unitPrice: order.total,
          },
        ],
        notificationUrl: `${environment.server.publicBaseUrl}/webhooks/mercadopago`,
        backUrls: { success: trackingUrl, failure: trackingUrl, pending: trackingUrl },
      });

      await this.paymentRepository.setMercadoPagoCheckoutDetails(order.id, { externalReference: preference.id, checkoutUrl: preference.initPoint });
    } catch (error) {
      console.error(`[mercadopago] erro inesperado criando a preferência de checkout do pedido ${order.id}:`, error);
    }
  }

  /** specs/0101-integracao-asaas (fase 2) — estorna no Asaas um pedido cancelado cujo cartão
   * online (via checkout hospedado) já tinha sido aprovado por lá. `payment.externalReference`
   * já foi trocado do id do checkout pro id do pagamento real pelo webhook no momento da
   * confirmação (`AsaasWebhookController`) — se isso nunca aconteceu (pagamento nunca confirmado
   * por aqui), não há o que estornar. */
  private async tryRefundOrderCardOnlineViaAsaas(order: IOrder): Promise<void> {
    if (order.paymentMethod !== 'creditCardOnline') return;
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment || payment.status !== 'aprovado' || !payment.externalReference) return;

    // specs/0226 REQ-A5 — quem cobrou decide pra quem vai o estorno. Pagamento anterior ao campo
    // `provider` segue a regra antiga (Mercado Pago tem prioridade se o restaurante tiver os dois).
    if (payment.provider === 'mercadopago') return;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.asaasApiKey) {
      if (payment.provider === 'asaas') await this.recordRefundFailure(order, 'Asaas', new Error('restaurante não está mais vinculado ao Asaas'));
      return;
    }
    if (!payment.provider && restaurant.mercadoPagoAccessToken) return;

    try {
      const client = new AsaasClient(restaurant.asaasApiKey, environment.asaas.baseUrl);
      await client.refundCharge(payment.externalReference);
      await this.paymentRepository.markAsRefunded(order.id);
    } catch (error) {
      console.error(`[asaas] erro inesperado estornando o cartão online do pedido ${order.id} — cancelamento já efetivado, resolver manualmente:`, error);
      await this.recordRefundFailure(order, 'Asaas', error);
    }
  }

  /** specs/0170-integracao-mercado-pago (REQ-7) — estorna no Mercado Pago um pedido cancelado
   * cujo cartão online já tinha sido aprovado por lá. Mesmo padrão de `tryRefundOrderPixViaAsaas`. */
  private async tryRefundOrderCardOnlineViaMercadoPago(order: IOrder): Promise<void> {
    if (order.paymentMethod !== 'creditCardOnline') return;
    const payment = await this.paymentRepository.findByOrderId(order.id);
    if (!payment || payment.status !== 'aprovado' || !payment.externalReference) return;
    // specs/0226 REQ-A5 — quem cobrou decide pra quem vai o estorno (não o vínculo atual).
    if (payment.provider === 'asaas') return;

    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    if (!restaurant?.mercadoPagoAccessToken) {
      // specs/0226 T022 — loja desvinculada: ninguém vai estornar sozinho, então avisa (o Pix já avisava).
      if (payment.provider === 'mercadopago') {
        await this.recordRefundFailure(order, 'Mercado Pago', new Error('restaurante não está mais vinculado ao Mercado Pago'));
      }
      return;
    }

    try {
      const client = new MercadoPagoClient(environment.mercadoPago.clientId ?? '', environment.mercadoPago.clientSecret ?? '', environment.mercadoPago.baseUrl);
      await client.refundPayment(restaurant.mercadoPagoAccessToken, payment.externalReference);
      await this.paymentRepository.markAsRefunded(order.id);
    } catch (error) {
      console.error(`[mercadopago] erro inesperado estornando o cartão online do pedido ${order.id} — cancelamento já efetivado, resolver manualmente:`, error);
      await this.recordRefundFailure(order, 'Mercado Pago', error);
    }
  }

  /** specs/0020-pix-no-app T006 — usado nas listagens (`GET /restaurants/me/orders`): só `payment.status`, sem `pixCode` (fica só no detalhe, REQ-2). */
  /** specs/0156-filtro-idade-impressao-automatica REQ-3 (+ specs/0164: só conta pedido já confirmado, janela desde a confirmação) — calculado na hora de responder, nunca
   * gravado no banco: sempre consistente com `autoPrintMaxAgeMinutes` vigente, mesmo que o
   * restaurante reconfigure esse valor depois (um valor persistido ficaria preso à config antiga). */
  // Pedido explícito do usuário (16/11/2026) — mesmo padrão acima, pro cupom fiscal (ver
  // `isFiscalPrintMissed`).
  private attachFiscalPrintMissed<T extends IOrder>(orders: T[]): (T & { fiscalPrintMissed: boolean })[] {
    return orders.map((order) => ({ ...order, fiscalPrintMissed: isFiscalPrintMissed(order) }));
  }

  // Pedido explícito do usuário (17/11/2026) — lógica movida pra `isAutoPrintMissed` (compartilhada
  // com `TableServiceController`, que precisa da mesma checagem pra mesa/balcão).
  private attachAutoPrintMissed<T extends IOrder>(orders: T[], restaurant: IRestaurant): (T & { autoPrintMissed: boolean })[] {
    const maxAgeMinutes = restaurant.autoPrintMaxAgeMinutes ?? 5;
    return orders.map((order) => ({ ...order, autoPrintMissed: isAutoPrintMissed(order, maxAgeMinutes) }));
  }

  /**
   * specs/0187-kds-cozinha REQ-9/REQ-10/REQ-11/REQ-20 — vista do pedido pra `GET
   * /restaurants/me/kitchen/orders`: deliberadamente SEM `total`/`subtotal`/`deliveryFee`/
   * `discount`/`paymentMethod`/`payment`/`deliveryAddress`/`customer` (REQ-20 — nada fora do
   * necessário pro preparo). `kitchenStation` de cada item é resolvido ao vivo contra o `Product`
   * atual (`stationByProductId`, `plan.md` ADR) — produto sem `kitchenStation`/removido do
   * catálogo cai em `undefined` (REQ-1 da decisão de design: "praça Geral"/sem filtro).
   */
  /**
   * specs/0339 REQ-1/REQ-2/REQ-3 — soma as vendas de balcão fechadas nas últimas `KITCHEN_COUNTER_WINDOW_HOURS` e tira
   * da lista o balcão já marcado "Pronto" e o balcão aberto aguardando o Pix do PDV (`Payment` pendente, specs/0337).
   */
  private async withKitchenCounterOrders(restaurantId: string, activeOrders: IOrder[]): Promise<IOrder[]> {
    const closedSince = new Date(Date.now() - KITCHEN_COUNTER_WINDOW_HOURS * 3_600_000).toISOString();
    const closedCounters = await this.orderRepository.findRecentClosedCounterOrders(restaurantId, closedSince);
    const openCounterIds = activeOrders.filter(isCounterOrder).map((order) => order.id);
    const pendingPayments = openCounterIds.length ? await this.paymentRepository.findManyByOrderIds(openCounterIds) : [];
    const awaitingPayment = new Set(pendingPayments.filter((payment) => payment.status === 'pendente').map((payment) => payment.orderId));
    return [
      ...activeOrders.filter((order) => !isCounterOrder(order) || (!order.kitchenReadyAt && !awaitingPayment.has(order.id))),
      ...closedCounters.filter((order) => !order.kitchenReadyAt),
    ];
  }

  private toKitchenView(order: IOrder, stationByProductId: Map<string, string | undefined>) {
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      orderType: order.orderType,
      status: order.status,
      statusHistory: order.statusHistory,
      // specs/0360 REQ-23 — agendado entra na fila da cozinha na liberação, não na confirmação (pode ter sido ontem).
      confirmedAt: order.kitchenReleaseAt ?? order.statusHistory.find((history) => history.status === 'confirmado')?.changedAt,
      ...(order.scheduledFor ? { scheduledFor: order.scheduledFor } : {}),
      // specs/0379 REQ-32 — prato pesado (self-service) não vai para a cozinha: o cliente já se serviu.
      items: order.items.filter((item) => !item.soldByWeight).map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        notes: item.notes,
        kitchenStation: stationByProductId.get(item.productId),
        selections: (item.selections ?? []).map((selection) => ({ groupName: selection.groupName, optionName: selection.optionName })),
      })),
    };
  }

  private async attachPaymentSummaries(orders: IOrder[]): Promise<(IOrder & { payment?: Pick<IPayment, 'method' | 'status' | 'provider'> })[]> {
    const payments = await this.paymentRepository.findManyByOrderIds(orders.map((order) => order.id));
    const paymentByOrderId = new Map(payments.map((payment) => [payment.orderId, payment]));
    const withoutPixCode = await this.findOrderIdsWithoutPixCode(orders, paymentByOrderId);

    return orders.map((order) => {
      const payment = paymentByOrderId.get(order.id);
      if (!payment) return order;
      return { ...order, payment: { ...this.toPaymentSummary(payment), ...(withoutPixCode.has(order.id) ? { pixCodeMissing: true } : {}) } };
    });
  }

  /** specs/0226 T027 (QA B10) — pedidos do app com Pix a pagar em que o cliente não recebeu código nenhum (nem do
   * Mercado Pago nem da chave manual): mesma conta de `attachPaymentDetails`, que decide o que o app mostra. Só busca o
   * restaurante quando existe algum pedido assim, uma vez por restaurante. Pedido recém-criado fica de fora: o código do
   * Mercado Pago ainda pode estar sendo buscado (`waitForPixCode`). */
  private async findOrderIdsWithoutPixCode(orders: IOrder[], paymentByOrderId: Map<string, IPayment>): Promise<Set<string>> {
    const createdBefore = Date.now() - 30_000;
    const candidates = orders.filter((order) => {
      if (new Date(order.createdAt).getTime() > createdBefore) return false;
      const payment = paymentByOrderId.get(order.id);
      return order.paymentMethod === 'pix' && !order.source && order.status !== 'cancelado' && payment?.status === 'pendente' && !payment.pixPayload;
    });
    const restaurantIds = [...new Set(candidates.map((order) => order.restaurantId))];
    const restaurants = await Promise.all(restaurantIds.map((id) => this.restaurantRepository.findById(id)));
    const restaurantById = new Map(restaurants.flatMap((restaurant) => (restaurant ? [[restaurant.id, restaurant] as const] : [])));
    return new Set(candidates
      .filter((order) => {
        const restaurant = restaurantById.get(order.restaurantId);
        return restaurant !== undefined && !buildOrderPixCode(restaurant, order);
      })
      .map((order) => order.id));
  }

  /** specs/0066 REQ-4 — nome/telefone do cliente pra retaguarda mostrar nos pedidos em andamento
   * (`IOrder` só guarda `customerId`).
   *
   * Achado de performance da auditoria pré-produção (31/10/2026) — antes, uma query por
   * cliente único e uma por motoboy (`findById` em loop, N+1), em vez de uma única consulta
   * `$in` por lote (mesmo padrão já usado ao lado em `attachPaymentSummaries`, nunca
   * reaproveitado aqui). Em pico (dezenas/centenas de pedidos ativos), multiplicado pelo poll
   * de 15s do quadro de pedidos e por todos os restaurantes simultâneos, era tráfego de banco
   * evitável. */
  private async attachCustomers<T extends IOrder>(orders: T[]): Promise<(T & { customer?: { name: string; phone?: string } })[]> {
    const customerIds = [...new Set(orders.map((order) => order.customerId))];
    const customers = await this.customerRepository.findManyByIds(customerIds);
    const customerById = new Map(customers.map((customer) => [customer.id, customer]));
    const motoboyIds = [...new Set(orders.flatMap((order) => order.deliveryMotoboy ? [order.deliveryMotoboy.id] : []))];
    const motoboys = await this.restaurantOperatorRepository.findManyByIds(motoboyIds);
    const motoboyById = new Map(motoboys.map((motoboy) => [motoboy.id, motoboy]));

    return orders.map((order) => {
      const found = customerById.get(order.customerId);
      // specs/0361 REQ-13 — venda lançada pela loja com o telefone de um cadastro que não é dela: só o nome digitado.
      const customer = found && customerForOrderView(found, order);
      const motoboy = order.deliveryMotoboy && motoboyById.get(order.deliveryMotoboy.id);
      return {
        ...order,
        ...(customer ? { customer: { name: customer.name, phone: customer.phone } } : {}),
        ...(motoboy?.restaurantId === order.restaurantId && motoboy.whatsapp
          ? { deliveryMotoboy: { ...order.deliveryMotoboy, whatsapp: motoboy.whatsapp } }
          : {}),
      };
    });
  }

  private toPublicView(order: IOrder) {
    return {
      orderNumber: order.orderNumber,
      items: order.items,
      orderType: order.orderType,
      status: order.status,
      statusHistory: order.statusHistory,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      discount: order.discount,
      // specs/0249 S41 — sem o cashback usado, subtotal e total não fecham no acompanhamento.
      cashbackUsed: order.cashbackUsed ?? 0,
      total: order.total,
      createdAt: order.createdAt,
      estimatedDeliveryAt: order.estimatedDeliveryAt,
      // specs/0360 REQ-10.
      scheduledFor: order.scheduledFor,
      // Pedido explícito do usuário (follow-up) — a página pública de acompanhamento passa a
      // mostrar itens/fotos/observação iguais ao detalhe autenticado; observação do pedido não
      // identifica o cliente, segura de expor aqui (diferente de `deliveryAddress`, que continua
      // omitido de propósito).
      notes: order.notes,
    };
  }
}

/**
 * Taxa de entrega do pedido, decidida no BFF (nunca aceita do app).
 * `export` — specs/0174-pdv-extensao-chrome-lateral reaproveita esta mesma função pro checkout de
 * operador (delivery/retirada/balcão pela extensão/PDV web), nunca uma reimplementação paralela
 * do cálculo de taxa (mesmo cuidado já aplicado a `computeOrderPricing`/`resolveInitialOrderStatus`).
 */
export function resolveDeliveryFee(
  restaurant: { deliveryFeeMode: string; deliveryFeeCents: number; deliveryFeeZones: { neighborhood: string; feeCents: number }[]; deliveryFeeOtherNeighborhoodsCents?: number },
  payload: { orderType: string; deliveryNeighborhood?: string },
): number {
  if (payload.orderType !== 'delivery' || restaurant.deliveryFeeMode === 'free') return 0;
  if (restaurant.deliveryFeeMode !== 'byNeighborhood') return restaurant.deliveryFeeCents;
  // specs/0275 REQ-2 — bairro fora da tabela usa a "taxa dos demais bairros", quando configurada.
  const feeCents = resolveNeighborhoodFeeCents(restaurant, payload.deliveryNeighborhood);
  if (feeCents === undefined) throw new BadRequestError('Não há taxa de entrega cadastrada para este bairro');
  // A zona guarda a taxa em centavos (o web grava R$ x 100); o pedido e o app trabalham em reais.
  return feeCents / 100;
}
