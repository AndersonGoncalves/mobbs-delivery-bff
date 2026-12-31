import type { PendingMercadoPagoPixCanceller } from '../../orders/domain/services/pending-mercado-pago-pix-canceller';
import { recordAudit } from '../../audit-log/domain/audit-recorder';
import { formatKg } from '../../orders/domain/format-order-item-quantity';
import {
  canSeeCustomerData,
  customerNameForRestaurant,
  hasOrderPlacedByCustomer,
  isLinkedToRestaurant,
} from '../../customers/domain/customer-restaurant-link';
import { randomUUID } from 'crypto';
import type { Request, Response, Server } from 'restify';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from 'restify-errors';

import { assertRestaurantNotBlocked } from '../../../shared/http/billing-blocked.error';
import { BaseRouter } from '../../../shared/router/base.router';
import { parseBody } from '../../../shared/http/validate';
import { firebaseAuthMiddleware } from '../../../shared/http/firebase-auth.middleware';
import { requireOperatorRole } from '../../../shared/http/require-operator-role.middleware';
import { markSuccessLog } from '../../../shared/http/request-log';
import { normalizePhoneNumber } from '../../../shared/utils/normalize-phone-number';
import { IAddressRepository } from '../../customers/domain/repositories/address.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IBlockedCustomerRepository } from '../../customer-blocking/domain/repositories/blocked-customer.repository.interface';
import { ICouponRepository } from '../../coupons/domain/repositories/coupon.repository.interface';
import { validateCoupon } from '../../coupons/domain/services/coupon-validator';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { computeOrderPricing } from '../../orders/domain/compute-order-pricing';
import { resolveInitialOrderStatus } from '../../orders/domain/resolve-initial-order-status';
import { findOrderItemPriceMismatches } from '../../orders/domain/validate-order-item-price';
import { findInvalidSelectionGroup, selectionRuleMessage } from '../../orders/domain/find-invalid-selection-group';
import { resolveOrderItemFromCatalog } from '../../orders/domain/resolve-order-item-linked-products';
import { assertOrderItemQuantities } from '../../orders/domain/order-item-quantity';
import { IProduct } from '../../catalog/domain/entities/product.entity';
import { IOrder, IOrderItem, OrderType, PaymentMethod } from '../../orders/domain/entities/order.entity';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { StockReservationService } from '../../orders/domain/services/stock-reservation.service';
import { resolveDeliveryFee } from '../../orders/presentation/orders.controller';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IRestaurant } from '../../restaurants/domain/entities/restaurant.entity';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IRestaurantTableRepository } from '../../table-service/domain/repositories/table.repository.interface';
import { ITableWaiterRepository } from '../../table-service/domain/repositories/waiter.repository.interface';
import { ITableMapLayoutRepository } from '../../table-service/domain/repositories/table-map-layout.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { ICashRegisterService } from '../../financeiro/domain/services/i-cash-register.service';
import { FiscalEmissionService } from '../../fiscal-integration/domain/services/fiscal-emission.service';
import { TableOrderService } from '../../table-service/domain/services/table-order.service';
import { IEncomendaRepository } from '../../encomendas/domain/repositories/encomenda.repository.interface';
import { applyManualAdjustment } from '../domain/apply-manual-adjustment';
import { IOperatorDraft, OperatorDraftModality } from '../domain/entities/operator-draft.entity';
import { validateDraftForFinalize } from '../domain/validate-draft-for-finalize';
import { ORDER_PIX_EXPIRATION_MINUTES, OrderPixChargeService } from '../../orders/domain/services/order-pix-charge.service';
import { buildOrderPixCode } from '../../orders/domain/build-order-pix-code';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';
import { IOperatorDraftRepository } from '../domain/repositories/operator-draft.repository.interface';
import {
  clearOperatorDraftSchema,
  customerByPhoneQuerySchema,
  finalizeOperatorDraftSchema,
  parseSlotParam,
  quickCreateCustomerSchema,
  saveOperatorDraftSchema,
} from './operator-drafts.schemas';
import { cashMovementOperatorFrom } from '../../financeiro/domain/cash-movement-operator';
import type { CashMovementOperator } from '../../financeiro/domain/repositories/cash-register.repository.interface';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;

/** T033 — acima disso uma finalização em andamento é dada como interrompida. */
const STALE_CLAIM_MS = 2 * 60 * 1000;

const MODALITY_TO_ORDER_TYPE: Record<OperatorDraftModality, OrderType> = {
  delivery: 'delivery',
  pickup: 'pickup',
  counter: 'table',
};

/**
 * specs/0174-pdv-extensao-chrome-lateral — "dois rascunhos sincronizados entre a extensão e o PDV
 * web" (REQ-8/REQ-9/REQ-10/REQ-11), autorização restrita a Dono/Gerente/Caixa (REQ-5, nunca
 * Garçom/Motoboy) e finalização idempotente/concorrente segura (REQ-23, plan.md §6: o "claim"
 * atômico `tryClaimForFinalize` é a barreira real, não um botão desabilitado na tela).
 *
 * Sincronização em si é **poll curto** (REQ-10, aproximação deliberada e documentada em
 * `plan.md` — este ecossistema não tem infraestrutura de WebSocket em nenhum outro lugar): tanto
 * a extensão quanto o PDV web chamam `GET .../operator-drafts/:slot` a cada ~2s enquanto visíveis,
 * e usam a `revision` devolvida pra decidir se precisam re-renderizar.
 */
export class OperatorDraftsController extends BaseRouter {
  private readonly stockReservationService?: StockReservationService;
  /** Pedido explícito do usuário (16/11/2026) — balcão fecha automaticamente no próprio PDV
   * (ver `handleFinalize`), sem precisar visitar Atendimento de mesas: reaproveita o mesmíssimo
   * `TableOrderService.closeOrder` (emissão fiscal, caixa automático, idempotência) que uma mesa
   * fechada manualmente usa — mesmo padrão de composição de `TableServiceController`. `undefined`
   * quando alguma dependência de mesa não foi injetada (nunca deveria em produção, só defesa de
   * teste/composição): nesse caso o balcão simplesmente não fecha sozinho, mesmo comportamento de
   * antes desta mudança (precisa fechar em Atendimento de mesas). */
  private readonly tableOrderService?: TableOrderService;

  constructor(
    private readonly operatorDraftRepository: IOperatorDraftRepository,
    private readonly orderRepository: IOrderRepository,
    private readonly restaurantRepository: IRestaurantRepository,
    private readonly customerRepository: ICustomerRepository,
    private readonly addressRepository: IAddressRepository,
    private readonly blockedCustomerRepository: IBlockedCustomerRepository,
    private readonly couponRepository: ICouponRepository,
    private readonly restaurantOperatorMiddleware: AsyncHandler,
    stockMovementRepository?: IStockMovementRepository,
    rawMaterialRepository?: IRawMaterialRepository,
    private readonly productRepository?: IProductRepository,
    tableRepository?: IRestaurantTableRepository,
    waiterRepository?: ITableWaiterRepository,
    layoutRepository?: ITableMapLayoutRepository,
    restaurantOperatorRepository?: IRestaurantOperatorRepository,
    cashRegisterService?: ICashRegisterService,
    fiscalEmissionService?: FiscalEmissionService,
    // specs/0250 REQ-8 — encomenda levada ao PDV vira `convertida` quando o pedido é criado.
    private readonly encomendaRepository?: IEncomendaRepository,
    // specs/0271 REQ-1 — Pix do Mercado Pago em delivery/retirada (o mesmo serviço do app).
    private readonly orderPixChargeService?: OrderPixChargeService,
    private readonly platformConfigRepository?: IPlatformConfigRepository,
    // specs/0337 REQ-4/REQ-5 — cancelar/fechar balcão com Pix do Mercado Pago pendente cancela a cobrança.
    private readonly pendingPixCanceller?: Pick<PendingMercadoPagoPixCanceller, 'cancel' | 'hasPendingPix'>,
  ) {
    super();
    if (productRepository && rawMaterialRepository && stockMovementRepository) {
      this.stockReservationService = new StockReservationService(productRepository, rawMaterialRepository, stockMovementRepository);
    }
    if (tableRepository && waiterRepository && layoutRepository && restaurantOperatorRepository && this.stockReservationService) {
      this.tableOrderService = new TableOrderService(
        orderRepository, tableRepository, waiterRepository, layoutRepository, productRepository!, customerRepository,
        restaurantRepository, this.stockReservationService, restaurantOperatorRepository, cashRegisterService,
        fiscalEmissionService, pendingPixCanceller,
      );
    }
  }

  initializeRoutes(application: Server): void {
    // REQ-5 — Dono, Gerente e Caixa (`financeiro`); explicitamente NUNCA Garçom/Motoboy/Cozinha.
    const authenticated: AsyncHandler[] = [
      firebaseAuthMiddleware,
      this.restaurantOperatorMiddleware,
      requireOperatorRole('dono', 'gerente', 'financeiro'),
    ];

    // REQ-4/REQ-8 — primeira leitura de um slot nunca é 404: cria vazio na hora.
    application.get('/restaurants/me/operator-drafts/:slot', ...authenticated, async (req: Request, res: Response) => {
      const slot = parseSlotParam(req.params);
      res.json(200, await this.loadDraft(req.restaurantId!, req.operatorId!, slot));
    });

    // REQ-9/REQ-11 — escrita otimista; 409 com o estado atual do servidor em conflito.
    application.put('/restaurants/me/operator-drafts/:slot', ...authenticated, async (req: Request, res: Response) => {
      const slot = parseSlotParam(req.params);
      const payload = parseBody(saveOperatorDraftSchema, req.body);
      const { revision, origin, ...patch } = payload;
      const result = await this.operatorDraftRepository.save(req.restaurantId!, req.operatorId!, slot, revision, {
        ...patch,
        lastEditedFrom: origin,
      });
      if (result.ok) {
        res.json(200, result.draft);
        return;
      }
      // specs/0249 S26 — além do estado atual, o número do último pedido criado neste espaço
      // (`lastOrderNumber`, campo extra e opcional: clientes antigos ignoram), pra tela explicar
      // "Este pedido já foi finalizado como #N" quando o conflito veio de uma finalização.
      const current = await this.loadDraft(req.restaurantId!, req.operatorId!, slot);
      res.json(409, { ...current, ...(await this.lastOrderNumber(current)) });
    });

    // REQ-12 — limpar exige confirmação já feita no client; aqui só a concorrência otimista
    // protege contra limpar uma revisão que o operador não viu (mesmo raciocínio de `save`).
    application.del('/restaurants/me/operator-drafts/:slot', ...authenticated, async (req: Request, res: Response) => {
      const slot = parseSlotParam(req.params);
      const payload = parseBody(clearOperatorDraftSchema, req.body ?? {});
      const result = await this.operatorDraftRepository.clear(req.restaurantId!, req.operatorId!, slot, payload.revision);
      res.json(result.ok ? 200 : 409, result.draft);
    });

    // REQ-22/REQ-23 — ver cabeçalho da classe; plan.md §6 documenta o desenho do claim atômico.
    application.post('/restaurants/me/operator-drafts/:slot/finalize', ...authenticated, async (req: Request, res: Response) => {
      const slot = parseSlotParam(req.params);
      const payload = parseBody(finalizeOperatorDraftSchema, req.body);
      await this.handleFinalize(req, res, slot, payload);
    });

    // specs/0337 REQ-4 — "Cancelar venda" na tela do Pix do balcão (cliente desistiu): mesmos papéis do PDV (o
    // cancelamento de Atendimento de mesas é só dono/gerente). Só balcão aberto criado pelo PDV; cancela também a cobrança.
    application.post('/restaurants/me/operator-drafts/counter-orders/:id/cancel', ...authenticated, async (req: Request, res: Response) => {
      const order = await this.orderRepository.findById(req.params.id);
      const isOpenCounter = !!order && order.restaurantId === req.restaurantId && order.orderType === 'table' && !order.tableId
        && (order.source === 'operador-web' || order.source === 'operador-extensao')
        && order.status !== 'entregue' && order.status !== 'cancelado';
      if (!isOpenCounter || !this.tableOrderService) throw new NotFoundError('Venda de balcão aberta não encontrada');
      res.json(200, await this.tableOrderService.cancelOrder(req.restaurantId!, order!.id, 'Cliente desistiu do Pix no balcão', req.operatorId!, cashMovementOperatorFrom(req)));
    });

    // REQ-14/REQ-15 — busca por telefone (normalizado, sem duplicar por formatação), escopada ao
    // restaurante do operador (nunca expõe cliente/endereço de outro restaurante — AC-10).
    application.get('/restaurants/me/operator-drafts/customers', ...authenticated, async (req: Request, res: Response) => {
      const { phone } = parseBody(customerByPhoneQuerySchema, req.query);
      const normalized = normalizePhoneNumber(phone);
      const customer = await this.customerRepository.findByPhone(normalized);
      // Pedido explícito do usuário (achado real) — mesmo raciocínio de `OrdersController`: o
      // liga/desliga do restaurante (`customerBlockingEnabled`) precisa governar se a lista de
      // bloqueados é sequer consultada também aqui no PDV, não só no checkout do app do cliente.
      const restaurant = await this.restaurantRepository.findById(req.restaurantId!);
      const blocked = !!restaurant?.customerBlockingEnabled
        && (await this.blockedCustomerRepository.isBlocked(req.restaurantId!, normalized));
      if (!customer) {
        res.json(200, { customer: null, addresses: [], blocked });
        return;
      }
      // REQ-15 — só mostra endereços de um cliente que já pediu neste restaurante (mesmo
      // raciocínio de isolamento de `CustomersSummaryController`), nunca de qualquer `customerId`.
      const ownOrders = await this.orderRepository.findManyByCustomerAndRestaurant(customer.id, req.restaurantId!);
      // Achado crítico de auditoria (31/10/2026) — "findByPhone global permite correlação de PII
      // entre restaurantes": `customer` vem de uma busca GLOBAL por telefone — sem a guarda de
      // relação abaixo, o nome/telefone de QUALQUER pessoa cadastrada (inclusive só pelo app, em
      // outro restaurante) aparecia pra um operador que nunca atendeu esse cliente, só por digitar
      // o número. Sem relação própria (nenhum pedido aqui nem cadastro manual aqui), trata como
      // "não encontrado" — mesmo efeito que já existia só pros endereços, agora também pro nome.
      const hasRelationship = ownOrders.length > 0 || isLinkedToRestaurant(customer, req.restaurantId!);
      if (!hasRelationship) {
        res.json(200, { customer: null, addresses: [], blocked });
        return;
      }
      // specs/0361 REQ-13 — só VINCULADO ou só com venda lançada pela loja (sem pedido feito pelo
      // próprio cliente nem cadastro desta loja): o nome que a loja digitou e nenhum endereço; nome e
      // endereços do cadastro são de outra loja/do app.
      const hasOrdersHere = hasOrderPlacedByCustomer(ownOrders);
      const addresses = canSeeCustomerData(customer, req.restaurantId!, hasOrdersHere)
        ? await this.addressRepository.listByCustomer(customer.id)
        : [];
      res.json(200, {
        // T019 (specs/0174) — `allowedPaymentMethods` exposto aqui pela primeira vez: a UI
        // (web/extensão) precisa dele pra pré-filtrar a lista de formas de pagamento mostrada
        // (interseção com `restaurant.acceptedPaymentMethods`), mesma regra já aplicada no
        // servidor em `resolveAllowedPaymentMethods` no finalize — isso é só UX, a validação real
        // continua sendo a do servidor.
        customer: {
          id: customer.id,
          name: customerNameForRestaurant(customer, req.restaurantId!, hasOrdersHere),
          phone: customer.phone,
          allowedPaymentMethods: customer.allowedPaymentMethods,
        },
        addresses,
        blocked,
      });
    });

    // REQ-14 — cadastro rápido quando a busca por telefone não encontra ninguém; nunca duplica
    // (resolve pelo telefone normalizado de novo antes de criar, mesmo cuidado de
    // `TotemController.createStandalone`).
    application.post('/restaurants/me/operator-drafts/customers', ...authenticated, async (req: Request, res: Response) => {
      const payload = parseBody(quickCreateCustomerSchema, req.body);
      const normalized = normalizePhoneNumber(payload.phone);
      const existing = await this.customerRepository.findByPhone(normalized);
      if (existing) {
        const ownOrders = await this.orderRepository.findManyByCustomerAndRestaurant(existing.id, req.restaurantId!);
        const hasRelationship = ownOrders.length > 0 || isLinkedToRestaurant(existing, req.restaurantId!);
        if (hasRelationship) {
          // specs/0361 REQ-13 — só vinculado: o nome que esta loja digitou antes, nunca o do cadastro.
          const name = customerNameForRestaurant(existing, req.restaurantId!, hasOrderPlacedByCustomer(ownOrders));
          res.json(200, { id: existing.id, name, phone: existing.phone, allowedPaymentMethods: existing.allowedPaymentMethods });
          return;
        }
        // Achado crítico de auditoria (31/10/2026) — "findByPhone global permite correlação de
        // PII entre restaurantes": mesmo telefone já existe globalmente (outro restaurante ou só
        // o app), mas nunca teve relação com ESTE restaurante — nunca devolve o nome real
        // cadastrado em outro lugar. Reaproveita o mesmo `id` (telefone é o identificador real da
        // pessoa, evita duplicar o cliente), estabelece a relação com este restaurante agora, mas
        // devolve o nome que o próprio operador digitou, nunca o de outro contexto.
        const linked = await this.customerRepository.createByRestaurant(req.restaurantId!, payload.name, normalized);
        res.json(200, { id: linked.id, name: payload.name, phone: linked.phone });
        return;
      }
      // specs/0361 REQ-13 — o avulso nasce como cadastro desta loja.
      const created = await this.customerRepository.createStandalone(payload.name, normalized, req.restaurantId!);
      res.json(201, { id: created.id, name: created.name, phone: created.phone });
    });
  }

  /**
   * specs/0271 REQ-1/REQ-4 (decisões D1/D2) — delivery ou retirada com Pix e Mercado Pago conectado (e a integração
   * ligada na plataforma): gera o Pix na conta da loja, como o app. Devolve o copia e cola (`code`) ou `error: true`
   * quando o Mercado Pago falhou; `undefined` quando não se aplica (balcão, outra forma de pagamento, sem Mercado
   * Pago) — aí tudo segue como antes ("Pix recebido"). Nunca derruba o finalize: o pedido já foi criado.
   */
  private async tryChargePix(
    order: IOrder,
    restaurant: IRestaurant,
  ): Promise<{ code: string; expiresAt: string } | { error: true } | undefined> {
    if (order.paymentMethod !== 'pix' || !this.orderPixChargeService) return undefined;
    if (!(await this.canChargePix(restaurant))) return undefined;
    try {
      const code = await this.orderPixChargeService.charge(order, restaurant);
      if (!code) return { error: true };
      return { code, expiresAt: new Date(Date.now() + ORDER_PIX_EXPIRATION_MINUTES * 60_000).toISOString() };
    } catch (error) {
      console.error(`[mercadopago] erro gerando o Pix do pedido ${order.id} no PDV:`, error);
      return { error: true };
    }
  }

  /**
   * specs/0337 REQ-8 — loja sem Mercado Pago, com chave Pix: copia e cola da chave manual com o valor do pedido (o mesmo
   * BR Code do app e do WhatsApp). Não confirma sozinho (`manual: true`, sem validade). `undefined` sem chave ou se o
   * código não puder ser montado — nunca derruba o finalize.
   */
  private manualPix(order: IOrder, restaurant: IRestaurant): { code: string; manual: true } | undefined {
    try {
      const code = buildOrderPixCode(restaurant, order);
      return code ? { code, manual: true } : undefined;
    } catch (error) {
      console.error(`[operator-drafts] erro montando o Pix da chave manual do pedido ${order.id}:`, error);
      return undefined;
    }
  }

  /** specs/0271 REQ-1 / specs/0337 REQ-1 — loja com Mercado Pago conectado e a integração ligada na plataforma. */
  private async canChargePix(restaurant: IRestaurant): Promise<boolean> {
    if (!this.orderPixChargeService || !restaurant.mercadoPagoAccessToken) return false;
    try {
      return !this.platformConfigRepository || (await this.platformConfigRepository.isMercadoPagoIntegrationEnabled());
    } catch (error) {
      console.error('[mercadopago] erro consultando se a integração do Mercado Pago está ligada (PDV):', error);
      return false;
    }
  }

  private async handleFinalize(
    req: Request,
    res: Response,
    slot: 1 | 2,
    payload: { revision: number; clientRequestId: string; origin?: 'web' | 'extensao' },
  ): Promise<void> {
    const restaurantId = req.restaurantId!;
    const operatorId = req.operatorId!;

    const current = await this.loadDraft(restaurantId, operatorId, slot);

    // REQ-23/T032 — o MESMO envio repetido (clique duplo, nova tentativa após queda) devolve o mesmo
    // pedido. Outro envio com a revisão antiga cai no 409 abaixo, com o espaço já vazio.
    if (current.orderId && current.finalizedClientRequestId === payload.clientRequestId) {
      const order = await this.orderRepository.findById(current.orderId);
      res.json(200, { order, draft: current });
      return;
    }
    // REQ-23 — uma finalização já está em andamento (claim de outra requisição concorrente);
    // "Verificando envio" — o client deve consultar de novo em vez de tentar criar outro pedido.
    if (current.status === 'finalizing') {
      res.json(202, { status: 'verificando', draft: current });
      return;
    }
    if (current.revision !== payload.revision) {
      // specs/0249 S26 — ver `lastOrderNumber`.
      res.json(409, { draft: current, ...(await this.lastOrderNumber(current)) });
      return;
    }

    const restaurant = await this.restaurantRepository.findById(restaurantId);
    if (!restaurant) throw new NotFoundError('Restaurante não encontrado');
    assertRestaurantNotBlocked(restaurant);

    validateDraftForFinalize({
      modality: current.modality,
      items: current.items,
      customerName: current.customerName,
      customerPhone: current.customerPhone,
      deliveryAddress: current.deliveryAddress,
      paymentMethod: current.paymentMethod,
    });

    // Achado crítico da auditoria pré-produção (31/10/2026) — "preço do pedido nunca é
    // revalidado contra o catálogo real": diferente de `OrdersController`/`TotemController`, o
    // PDV salva o rascunho livremente via PUT (tela de montagem, sem essa checagem — não há
    // dinheiro em jogo ainda) e só valida de verdade aqui no finalize, pouco antes do claim
    // atômico. `productRepository` é opcional só pra não quebrar testes que não o passam
    // (mesmo padrão já usado acima pro `StockReservationService`); em produção (`main.ts`) é
    // sempre injetado, então esta checagem sempre roda de verdade.
    const orderItems = this.productRepository ? await this.resolveItems(restaurantId, current.items) : current.items;

    // Pedido explícito do usuário (achado real) — mesmo raciocínio do GET .../customers acima:
    // sem `customerBlockingEnabled`, nem consulta a lista de bloqueados.
    if (restaurant.customerBlockingEnabled && current.customerPhone) {
      const normalizedPhone = normalizePhoneNumber(current.customerPhone);
      if (await this.blockedCustomerRepository.isBlocked(restaurantId, normalizedPhone)) {
        throw new ForbiddenError('Cliente bloqueado neste restaurante');
      }
    }

    // specs/0272 REQ-1 — cartão de crédito online só existe no app do cliente (ele digita o cartão);
    // no PDV/extensão não há como cobrar, então o finalize recusa mesmo que o restaurante aceite.
    if (current.paymentMethod === 'creditCardOnline') {
      throw new BadRequestError('Cartão de crédito online não está disponível no PDV — escolha outra forma de pagamento');
    }

    // REQ-20 — só as formas efetivamente permitidas (restaurante ∩ cliente, specs/0171), nunca a
    // UI sozinha decidindo.
    const customer = current.customerId ? await this.customerRepository.findById(current.customerId) : null;
    const allowedMethods = this.resolveAllowedPaymentMethods(restaurant, customer?.allowedPaymentMethods);
    if (!allowedMethods.includes(current.paymentMethod!)) {
      throw new BadRequestError('Forma de pagamento não disponível para este cliente/restaurante');
    }

    // Claim atômico — só depois dele é seguro criar o pedido (plan.md §6).
    const orderId = randomUUID();
    const finalizeClaim = { orderId, clientRequestId: payload.clientRequestId };
    const claim = await this.operatorDraftRepository.tryClaimForFinalize(restaurantId, operatorId, slot, payload.revision, finalizeClaim);
    if (!claim.ok) {
      if (claim.draft.orderId && claim.draft.finalizedClientRequestId === payload.clientRequestId) {
        const order = await this.orderRepository.findById(claim.draft.orderId);
        res.json(200, { order, draft: claim.draft });
        return;
      }
      if (claim.draft.status === 'finalizing') {
        res.json(202, { draft: claim.draft });
        return;
      }
      res.json(409, { draft: claim.draft, ...(await this.lastOrderNumber(claim.draft)) });
      return;
    }

    try {
      const orderType = MODALITY_TO_ORDER_TYPE[current.modality];
      const { subtotal } = computeOrderPricing({ items: orderItems, deliveryFee: 0, discount: 0, cashbackUsed: 0 });
      const deliveryFee = resolveDeliveryFee(restaurant, { orderType, deliveryNeighborhood: current.deliveryNeighborhood });

      let discount = 0;
      let couponCode: string | undefined;
      if (current.couponCode) {
        const normalizedCode = current.couponCode.trim().toUpperCase();
        const coupon = await this.couponRepository.findByCode(restaurantId, normalizedCode);
        const usageCount = coupon && customer ? await this.orderRepository.countByCustomerAndCoupon(restaurantId, customer.id, coupon.code) : 0;
        const result = validateCoupon({ coupon, orderSubtotal: subtotal, now: new Date(), customerUsageCount: usageCount });
        if (result.valid === false) throw new BadRequestError(result.reason);
        const incremented = await this.couponRepository.incrementUsageIfWithinLimit(coupon!.id);
        if (!incremented) throw new ConflictError('Cupom atingiu o limite de uso');
        discount = result.discountAmount;
        couponCode = coupon!.code;
      }

      const { total: totalBeforeAdjustment } = computeOrderPricing({ items: orderItems, deliveryFee, discount, cashbackUsed: 0 });
      const total = applyManualAdjustment(totalBeforeAdjustment, current.adjustment);

      // REQ-21/AC-14 — "R$ 40,00 é rejeitado" quando o total é R$ 45,00: troco informado nunca
      // pode ser menor que o total, validado no servidor (nunca só no client).
      if (current.paymentMethod === 'cash' && current.cashChangeFor !== undefined && current.cashChangeFor < total) {
        throw new BadRequestError('O valor do troco não pode ser menor que o total do pedido');
      }

      // REQ-22 — nunca o operador "virando" cliente: resolve/cria um `Customer` real (balcão usa
      // o mesmo padrão de cliente avulso do totem, specs/0155 REQ-16a) e carimba `operatorId`.
      const resolvedCustomer = customer ?? (await this.resolveOrCreateCustomer(restaurantId, current.modality, current.customerName, current.customerPhone));

      let items = orderItems;
      if (restaurant.stockControlEnabled && this.stockReservationService) {
        items = await this.stockReservationService.reserveOrderItems(
          restaurantId,
          orderItems,
          true,
          orderId,
          `operator-draft:${operatorId}:${slot}:${payload.clientRequestId}`,
        );
      }

      const initialStatus = resolveInitialOrderStatus(current.paymentMethod!, restaurant);
      // specs/0337 REQ-1 — balcão com Pix e Mercado Pago: a venda espera o pagamento (precisa do `Payment` para o Pix).
      const counterAwaitsPix = current.modality === 'counter' && current.paymentMethod === 'pix' && (await this.canChargePix(restaurant));
      // specs/0337 REQ-8 — sem Mercado Pago, com chave Pix: o balcão também espera ("Já recebi o pagamento" fecha).
      const counterAwaitsManualPix = current.modality === 'counter' && current.paymentMethod === 'pix' && !counterAwaitsPix && !!restaurant.pixKey;
      const order = await this.orderRepository.create({
        id: orderId,
        idempotencyKey: payload.clientRequestId,
        customerId: resolvedCustomer.id,
        restaurantId,
        items,
        orderType,
        source: payload.origin === 'extensao' ? 'operador-extensao' : 'operador-web',
        operatorId,
        deliveryAddress: current.modality === 'delivery' ? current.deliveryAddress : undefined,
        notes: current.notes,
        subtotal,
        deliveryFee,
        discount,
        total,
        paymentMethod: current.paymentMethod!,
        cashChangeFor: current.cashChangeFor,
        couponCode,
        initialStatus,
        trackPayment: counterAwaitsPix,
      });

      // specs/0379 D3 — peso digitado à mão (balança desligada ou com defeito) fica no registro de atividades.
      const manualWeights = order.items.filter((item) => item.soldByWeight && item.weightSource === 'manual');
      if (manualWeights.length > 0) {
        recordAudit(req, {
          area: 'pedidos',
          action: 'order.item.weight_manual',
          description: `Digitou o peso à mão no pedido #${order.orderNumber}: ${manualWeights.map((item) => `${item.productName} ${formatKg(item.weighedKg ?? item.quantity)} kg`).join(', ')}`,
          target: { type: 'order', id: order.id, label: `Pedido #${order.orderNumber}` },
        });
      }

      // specs/0249 S44 — ver `StockReservationService.labelOrderReservations`.
      if (restaurant.stockControlEnabled && this.stockReservationService) {
        await this.stockReservationService.labelOrderReservations(restaurantId, orderId, order.orderNumber, order.items);
      }

      // Pedido explícito do usuário (16/11/2026) — balcão fecha sozinho aqui, sem precisar
      // visitar Atendimento de mesas: mesmo fechamento que uma mesa manual teria (emissão fiscal,
      // caixa automático), e o pedido já nasce na aba "Fechados" (`findClosedTableOrders`, que
      // não exige `tableId`). Nunca falha a resposta de finalizar: o pedido já foi criado e pago
      // de verdade — se o fechamento automático falhar por algum motivo, o operador ainda
      // consegue fechar manualmente em Atendimento de mesas, como já era antes desta mudança.
      // specs/0337 REQ-1/REQ-6 — balcão com Pix do Mercado Pago fica aberto aguardando o pagamento (o aviso do Mercado
      // Pago fecha, REQ-3); se o Pix não saiu, cancela o `Payment` e fecha na hora, como antes.
      let finalOrder = order;
      let pix: Awaited<ReturnType<OperatorDraftsController['tryChargePix']>> | ReturnType<OperatorDraftsController['manualPix']>;
      if (counterAwaitsManualPix) {
        pix = this.manualPix(order, restaurant);
        if (!pix) finalOrder = await this.closeCounterOrder(order, operatorId, payload.clientRequestId, cashMovementOperatorFrom(req));
      } else if (counterAwaitsPix) {
        pix = await this.tryChargePix(order, restaurant);
        if (!pix || 'error' in pix) {
          // `closeOrder` cancela o `Payment` pendente e a cobrança que tenha ficado no Mercado Pago (specs/0337 REQ-5).
          finalOrder = await this.closeCounterOrder(order, operatorId, payload.clientRequestId, cashMovementOperatorFrom(req));
          pix = { error: true };
        }
      } else {
        if (current.modality === 'counter') finalOrder = await this.closeCounterOrder(order, operatorId, payload.clientRequestId, cashMovementOperatorFrom(req));
        // specs/0337 REQ-8 — delivery/retirada sem Mercado Pago: QR da chave manual (confirma pelo "Pix recebido").
        pix = current.modality === 'counter' ? undefined : (await this.tryChargePix(order, restaurant)) ?? (order.paymentMethod === 'pix' && !(await this.canChargePix(restaurant)) ? this.manualPix(order, restaurant) : undefined);
      }
      await this.markEncomendaConverted(current, order);

      // T032 — só depois de fechar: se o servidor cair antes daqui, `loadDraft` termina o serviço.
      const releasedDraft = await this.operatorDraftRepository.releaseClaim(restaurantId, operatorId, slot, finalizeClaim);
      markSuccessLog(req, 'pedido criado', finalOrder); // specs/0249 S09
      res.json(201, { order: finalOrder, draft: releasedDraft, ...(pix ? { pix } : {}) });
    } catch (error) {
      // REQ-24 — falha antes da criação mantém o rascunho (nunca finalizado, nunca perdido):
      // desfaz o claim pra o operador poder tentar de novo com os mesmos dados.
      // Com o pedido já gravado (ou sem como confirmar que não foi), desfazer permitiria vendê-lo de
      // novo: fica em 'finalizing' e `loadDraft` resolve depois (T033).
      const orderExists = await this.orderRepository.findById(orderId).then(Boolean, () => true);
      if (!orderExists) await this.operatorDraftRepository.rollbackClaim(restaurantId, operatorId, slot, orderId);
      throw error;
    }
  }

  /** specs/0249 S26 — `{ lastOrderNumber }` do último pedido criado neste espaço (`draft.orderId`,
   * guardado desde o T032/B04), ou `{}` sem pedido/sem achar. Nunca falha o 409 por causa disso. */
  private async lastOrderNumber(draft: IOperatorDraft): Promise<{ lastOrderNumber?: number }> {
    if (!draft.orderId) return {};
    const order = await this.orderRepository.findById(draft.orderId).catch(() => null);
    return order?.orderNumber ? { lastOrderNumber: order.orderNumber } : {};
  }

  /** T032/T033 — rascunho pronto pra uso: libera os `'finalized'` antigos e destrava uma finalização
   * interrompida (servidor caiu no meio): pedido criado → termina e libera; não criado → volta a editar. */
  private async loadDraft(restaurantId: string, operatorId: string, slot: 1 | 2): Promise<IOperatorDraft> {
    const draft = await this.operatorDraftRepository.findOrCreate(restaurantId, operatorId, slot);
    if (draft.status === 'finalized') return this.operatorDraftRepository.releaseFinalized(restaurantId, operatorId, slot);
    if (draft.status !== 'finalizing' || Date.now() - new Date(draft.updatedAt).getTime() < STALE_CLAIM_MS) return draft;

    const order = draft.claimedOrderId ? await this.orderRepository.findById(draft.claimedOrderId) : null;
    if (!order) {
      console.warn(`[operator-drafts] finalização interrompida sem pedido criado (espaço ${slot}, operador ${operatorId}) — devolvida pra edição`);
      return this.operatorDraftRepository.rollbackClaim(restaurantId, operatorId, slot, draft.claimedOrderId);
    }
    console.warn(`[operator-drafts] finalização interrompida, pedido ${order.id} já criado — espaço liberado`);
    const clientRequestId = draft.claimedClientRequestId ?? order.id;
    // specs/0337 REQ-1 — balcão aguardando o Pix do Mercado Pago fica aberto: quem fecha é o aviso de pagamento.
    const awaitingPix = (!!this.pendingPixCanceller && (await this.pendingPixCanceller.hasPendingPix(order.id)))
      || (draft.modality === 'counter' && (await this.awaitsManualPix(order)));
    if (draft.modality === 'counter' && !awaitingPix && order.status !== 'entregue' && order.status !== 'cancelado') {
      await this.closeCounterOrder(order, operatorId, clientRequestId);
    }
    await this.markEncomendaConverted(draft, order);
    return this.operatorDraftRepository.releaseClaim(restaurantId, operatorId, slot, { orderId: order.id, clientRequestId });
  }

  /** specs/0337 REQ-8 — balcão com Pix da chave manual fica aberto: quem fecha é o "Já recebi o pagamento". */
  private async awaitsManualPix(order: IOrder): Promise<boolean> {
    if (order.paymentMethod !== 'pix') return false;
    const restaurant = await this.restaurantRepository.findById(order.restaurantId);
    return !!restaurant?.pixKey && !(await this.canChargePix(restaurant));
  }

  /** specs/0250 REQ-8 — nunca falha a finalização: o pedido já existe; no pior caso a encomenda
   * continua pendente e aparece na lista pra conferência. */
  private async markEncomendaConverted(draft: IOperatorDraft, order: IOrder): Promise<void> {
    if (!draft.encomendaId || !this.encomendaRepository) return;
    try {
      await this.encomendaRepository.markConverted(draft.restaurantId, draft.encomendaId, { orderId: order.id, orderNumber: order.orderNumber });
    } catch (error) {
      console.error(`[operator-drafts] erro marcando a encomenda ${draft.encomendaId} como convertida no pedido ${order.id}:`, error);
    }
  }

  private async closeCounterOrder(order: IOrder, operatorId: string, clientRequestId: string, cashOperator?: CashMovementOperator): Promise<IOrder> {
    if (!this.tableOrderService) return order;
    try {
      return await this.tableOrderService.closeOrder(
        order.restaurantId,
        order.id,
        [{ method: order.paymentMethod, amount: order.total }],
        operatorId,
        clientRequestId,
        // specs/0387 REQ-2 — quem finalizou a venda no PDV.
        cashOperator,
      );
    } catch (error) {
      console.error(`[operator-drafts] erro inesperado fechando automaticamente o pedido de balcão ${order.id}:`, error);
      return order;
    }
  }

  /** Mesmo papel de `OrdersController.resolveItemsLinkedProducts`/`TotemController` (ver
   * comentário gêmeo lá) — busca cada `Product` só uma vez e rejeita (400) se `unitPrice` de
   * algum item não bater com o preço recalculado do catálogo atual. Filtra por `restaurantId`
   * pelo mesmo motivo: `productRepository.findById` busca por id GLOBAL, sem isso um
   * `productId` de outro restaurante passaria como "real". T035/T036 (specs/0174) — também
   * confere mínimo/máximo dos adicionais e devolve os itens com os vínculos de estoque resolvidos. */
  private async resolveItems(restaurantId: string, items: IOrderItem[]): Promise<IOrderItem[]> {
    const productIds = [...new Set(items.map((item) => item.productId))];
    const products = await Promise.all(productIds.map((id) => this.productRepository!.findById(id)));
    const productsById = new Map<string, IProduct>(
      products.filter((product): product is IProduct => product !== null && product.restaurantId === restaurantId).map((product) => [product.id, product]),
    );

    const mismatches = findOrderItemPriceMismatches(items, productsById);
    if (mismatches.length > 0) {
      const description = mismatches.map((mismatch) => `${mismatch.productName} (enviado R$ ${mismatch.sentUnitPrice})`).join(', ');
      throw new BadRequestError(`Preço divergente do catálogo atual: ${description}`);
    }
    // specs/0379 REQ-11 — PDV (web e extensão) é o único canal que vende por peso.
    assertOrderItemQuantities(items, productsById, { allowWeighed: true });

    return items.map((item) => {
      const product = productsById.get(item.productId)!;
      const invalid = findInvalidSelectionGroup(product.additionalGroups ?? [], item.selections ?? []);
      if (invalid) {
        throw new BadRequestError(`${product.name}: ${selectionRuleMessage(invalid)}`);
      }
      // specs/0354 REQ-1 — nome e adicionais gravados são os do catálogo.
      return resolveOrderItemFromCatalog(item, product);
    });
  }

  private resolveAllowedPaymentMethods(restaurant: IRestaurant, customerAllowed?: PaymentMethod[] | null): PaymentMethod[] {
    const restaurantAccepted = restaurant.acceptedPaymentMethods ?? [];
    if (!customerAllowed || customerAllowed.length === 0) return restaurantAccepted;
    return restaurantAccepted.filter((method) => customerAllowed.includes(method));
  }

  private async resolveOrCreateCustomer(restaurantId: string, modality: OperatorDraftModality, name?: string, phone?: string) {
    if (modality === 'counter' && !phone) {
      // REQ-13/REQ-22 — balcão sem identificação ainda precisa de um `Customer` (todo `Order`
      // sempre tem um, `order.entity.ts`); mesmo padrão de cliente avulso de balcão (specs/0120).
      return this.customerRepository.createStandalone('Cliente balcão', undefined, restaurantId);
    }
    const normalizedPhone = normalizePhoneNumber(phone!);
    const existing = await this.customerRepository.findByPhone(normalizedPhone);
    if (existing) {
      // specs/0361 REQ-13 — telefone de um cadastro que não é desta loja: a venda usa o mesmo cliente
      // (cadastro único), mas nada do que a loja digitou sobrescreve nome/CPF/e-mail dele; só cria o
      // vínculo e guarda o nome digitado (`linkedRestaurantNames`), que é o que a loja passa a ver.
      const customerOrderedHere = hasOrderPlacedByCustomer(await this.orderRepository.findManyByCustomerAndRestaurant(existing.id, restaurantId));
      if (name?.trim() && !canSeeCustomerData(existing, restaurantId, customerOrderedHere)) {
        return this.customerRepository.createByRestaurant(restaurantId, name.trim(), normalizedPhone);
      }
      return existing;
    }
    return this.customerRepository.createStandalone(name ?? 'Cliente balcão', normalizedPhone, restaurantId);
  }
}
