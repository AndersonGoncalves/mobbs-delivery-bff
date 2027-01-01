import type { Request, Response, Server } from 'restify';
import type { OrderPixChargeService } from '../../orders/domain/services/order-pix-charge.service';
import type { IPlatformConfigRepository } from '../../platform-config/domain/platform-config.repository.interface';

import { IAddressRepository } from '../../customers/domain/repositories/address.repository.interface';
import { ICustomerRepository } from '../../customers/domain/repositories/customer.repository.interface';
import { IBlockedCustomerRepository } from '../../customer-blocking/domain/repositories/blocked-customer.repository.interface';
import { ICouponRepository } from '../../coupons/domain/repositories/coupon.repository.interface';
import { IProductRepository } from '../../catalog/domain/repositories/product.repository.interface';
import { IOrderRepository } from '../../orders/domain/repositories/order.repository.interface';
import { IRestaurantRepository } from '../../restaurants/domain/repositories/restaurant.repository.interface';
import { IRawMaterialRepository } from '../../raw-materials/domain/repositories/raw-material.repository.interface';
import { IStockMovementRepository } from '../../raw-materials/domain/repositories/stock-movement.repository.interface';
import { IRestaurantTableRepository } from '../../table-service/domain/repositories/table.repository.interface';
import { ITableWaiterRepository } from '../../table-service/domain/repositories/waiter.repository.interface';
import { ITableMapLayoutRepository } from '../../table-service/domain/repositories/table-map-layout.repository.interface';
import { IRestaurantOperatorRepository } from '../../restaurant-operators/domain/repositories/restaurant-operator.repository.interface';
import { ICashRegisterService } from '../../financeiro/domain/services/i-cash-register.service';
import { FiscalEmissionService } from '../../fiscal-integration/domain/services/fiscal-emission.service';
import { IOperatorDraft, OperatorDraftPatch, emptyDraftPatch } from '../domain/entities/operator-draft.entity';
import { FinalizeClaim, IOperatorDraftRepository, OperatorDraftWriteResult } from '../domain/repositories/operator-draft.repository.interface';
import { OperatorDraftsController } from './operator-drafts.controller';
import { getSuccessLogMark } from '../../../shared/http/request-log';
import { IEncomendaRepository } from '../../encomendas/domain/repositories/encomenda.repository.interface';

type FakeRequest = Partial<Pick<Request, 'params' | 'body' | 'query'>> & {
  restaurantId?: string;
  operatorId?: string;
  operatorRole?: Request['operatorRole'];
};
type FakeResponse = Pick<Response, 'json'>;
type RouteHandler = (req: FakeRequest, res: FakeResponse) => Promise<void>;

function buildFakeApplication() {
  const routes: Record<string, RouteHandler[]> = {};
  const application = {
    get: (path: string, ...handlers: RouteHandler[]) => { routes[`GET ${path}`] = handlers; },
    put: (path: string, ...handlers: RouteHandler[]) => { routes[`PUT ${path}`] = handlers; },
    del: (path: string, ...handlers: RouteHandler[]) => { routes[`DELETE ${path}`] = handlers; },
    post: (path: string, ...handlers: RouteHandler[]) => { routes[`POST ${path}`] = handlers; },
  };
  return { application: application as unknown as Server, routes };
}

// Pula firebaseAuthMiddleware + restaurantOperatorMiddleware + requireOperatorRole (3 primeiros) —
// mesmo padrão de `table-service.controller.spec.ts`/`totem.controller.spec.ts`.
async function runOperatorChain(handlers: RouteHandler[], req: FakeRequest, res: FakeResponse): Promise<void> {
  for (const handler of handlers.slice(3)) await handler(req, res);
}

/**
 * Fake em memória com a MESMA semântica atômica do `OperatorDraftMongooseRepository` real
 * (filtro por revisão/status antes de aceitar a escrita) — permite testar concorrência de verdade
 * (REQ-11/REQ-23) sem precisar de um Mongo real no teste unitário.
 */
class FakeOperatorDraftRepository implements IOperatorDraftRepository {
  private byKey = new Map<string, IOperatorDraft>();
  private seq = 0;

  private key(restaurantId: string, operatorId: string, slot: 1 | 2): string {
    return `${restaurantId}:${operatorId}:${slot}`;
  }

  async findOrCreate(restaurantId: string, operatorId: string, slot: 1 | 2): Promise<IOperatorDraft> {
    const key = this.key(restaurantId, operatorId, slot);
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const created: IOperatorDraft = {
      id: `d-${++this.seq}`,
      restaurantId,
      operatorId,
      slot,
      revision: 0,
      status: 'draft',
      updatedAt: new Date().toISOString(),
      ...emptyDraftPatch(),
    };
    this.byKey.set(key, created);
    return created;
  }

  async findBySlot(restaurantId: string, operatorId: string, slot: 1 | 2): Promise<IOperatorDraft | null> {
    return this.byKey.get(this.key(restaurantId, operatorId, slot)) ?? null;
  }

  // Leitura+checagem+escrita SEMPRE síncronas (sem `await` entre elas) nos quatro métodos abaixo
  // — é o que faz este fake reproduzir de verdade a atomicidade do `findOneAndUpdate` do Mongo
  // (ver `operator-draft.mongoose.repository.ts`) sob concorrência real (`Promise.all` nos
  // testes); usar `await this.findOrCreate(...)` aqui dentro reabriria a mesma janela de corrida
  // que estes métodos existem pra eliminar (bug encontrado escrevendo este teste).
  private readSync(restaurantId: string, operatorId: string, slot: 1 | 2): IOperatorDraft {
    const key = this.key(restaurantId, operatorId, slot);
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const created: IOperatorDraft = {
      id: `d-${++this.seq}`,
      restaurantId,
      operatorId,
      slot,
      revision: 0,
      status: 'draft',
      updatedAt: new Date().toISOString(),
      ...emptyDraftPatch(),
    };
    this.byKey.set(key, created);
    return created;
  }

  async save(restaurantId: string, operatorId: string, slot: 1 | 2, expectedRevision: number, patch: OperatorDraftPatch): Promise<OperatorDraftWriteResult> {
    const key = this.key(restaurantId, operatorId, slot);
    const current = this.readSync(restaurantId, operatorId, slot);
    if (current.status !== 'draft' || current.revision !== expectedRevision) return { ok: false, draft: current };
    const updated: IOperatorDraft = { ...current, ...patch, revision: expectedRevision + 1, updatedAt: new Date().toISOString() };
    this.byKey.set(key, updated);
    return { ok: true, draft: updated };
  }

  async clear(restaurantId: string, operatorId: string, slot: 1 | 2, expectedRevision: number): Promise<OperatorDraftWriteResult> {
    const key = this.key(restaurantId, operatorId, slot);
    const current = this.readSync(restaurantId, operatorId, slot);
    if (current.revision !== expectedRevision || current.status === 'finalizing') return { ok: false, draft: current };
    const updated: IOperatorDraft = {
      ...current,
      ...emptyDraftPatch(),
      status: 'draft',
      claimedOrderId: undefined,
      claimedClientRequestId: undefined,
      encomendaId: undefined,
      revision: expectedRevision + 1,
      updatedAt: new Date().toISOString(),
    };
    this.byKey.set(key, updated);
    return { ok: true, draft: updated };
  }

  async tryClaimForFinalize(restaurantId: string, operatorId: string, slot: 1 | 2, expectedRevision: number, claim: FinalizeClaim): Promise<OperatorDraftWriteResult> {
    const key = this.key(restaurantId, operatorId, slot);
    const current = this.readSync(restaurantId, operatorId, slot);
    if (current.status !== 'draft' || current.revision !== expectedRevision) return { ok: false, draft: current };
    const updated: IOperatorDraft = { ...current, status: 'finalizing', claimedOrderId: claim.orderId, claimedClientRequestId: claim.clientRequestId, revision: expectedRevision + 1, updatedAt: new Date().toISOString() };
    this.byKey.set(key, updated);
    return { ok: true, draft: updated };
  }

  /** Só pros testes: põe o rascunho num estado qualquer. */
  seed(patch: Partial<IOperatorDraft>): void {
    this.byKey.set(this.key('r-1', 'op-1', 1), { ...this.readSync('r-1', 'op-1', 1), ...patch });
  }

  private release(current: IOperatorDraft, patch: Partial<IOperatorDraft>): IOperatorDraft {
    const updated: IOperatorDraft = {
      id: current.id,
      restaurantId: current.restaurantId,
      operatorId: current.operatorId,
      slot: current.slot,
      ...emptyDraftPatch(),
      status: 'draft',
      orderId: current.orderId,
      finalizedClientRequestId: current.finalizedClientRequestId,
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
      ...patch,
    };
    this.byKey.set(this.key(current.restaurantId, current.operatorId, current.slot), updated);
    return updated;
  }

  async releaseClaim(restaurantId: string, operatorId: string, slot: 1 | 2, claim: FinalizeClaim): Promise<IOperatorDraft> {
    const current = this.readSync(restaurantId, operatorId, slot);
    if (current.status !== 'finalizing' || current.claimedOrderId !== claim.orderId) return current;
    return this.release(current, { orderId: claim.orderId, finalizedClientRequestId: claim.clientRequestId });
  }

  async releaseFinalized(restaurantId: string, operatorId: string, slot: 1 | 2): Promise<IOperatorDraft> {
    const current = this.readSync(restaurantId, operatorId, slot);
    return current.status === 'finalized' ? this.release(current, {}) : current;
  }

  async rollbackClaim(restaurantId: string, operatorId: string, slot: 1 | 2, claimedOrderId?: string): Promise<IOperatorDraft> {
    const current = this.readSync(restaurantId, operatorId, slot);
    if (current.status !== 'finalizing' || (claimedOrderId && current.claimedOrderId !== claimedOrderId)) return current;
    const updated: IOperatorDraft = {
      ...current, status: 'draft', claimedOrderId: undefined, claimedClientRequestId: undefined, updatedAt: new Date().toISOString(),
    };
    this.byKey.set(this.key(restaurantId, operatorId, slot), updated);
    return updated;
  }
}

function buildRestaurant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r-1',
    acceptedPaymentMethods: ['cash', 'pix', 'creditCard'],
    deliveryFeeMode: 'fixed',
    deliveryFeeCents: 500,
    deliveryFeeZones: [],
    stockControlEnabled: false,
    autoConfirmPaymentMethods: [],
    ...overrides,
  };
}

function buildItem(overrides: Record<string, unknown> = {}) {
  return { id: 'i-1', productId: 'p-1', productName: 'Produto', quantity: 1, unitPrice: 20, selections: [], ...overrides };
}

function buildController(overrides: {
  operatorDraftRepository?: IOperatorDraftRepository;
  orderRepository?: Partial<IOrderRepository>;
  restaurantRepository?: Partial<IRestaurantRepository>;
  blockedCustomerRepository?: Partial<IBlockedCustomerRepository>;
  customerRepository?: Partial<ICustomerRepository>;
  productRepository?: Partial<IProductRepository>;
  // Pedido explícito do usuário (16/11/2026) — balcão fecha sozinho no PDV
  // (`TableOrderService.closeOrder`, ver `OperatorDraftsController`). `enableTableOrderService`
  // injeta o mínimo necessário pra isso existir de verdade (sem ele, o controller se comporta
  // exatamente como antes desta feature — nunca fecha sozinho).
  enableTableOrderService?: boolean;
  fiscalEmissionService?: Partial<FiscalEmissionService>;
  cashRegisterService?: Partial<ICashRegisterService>;
  encomendaRepository?: Partial<IEncomendaRepository>;
  orderPixChargeService?: { charge: jest.Mock };
  platformConfigRepository?: { isMercadoPagoIntegrationEnabled: jest.Mock };
  pendingPixCanceller?: { cancel: jest.Mock; hasPendingPix: jest.Mock };
} = {}) {
  const operatorDraftRepository = overrides.operatorDraftRepository ?? new FakeOperatorDraftRepository();
  const createdOrders = new Map<string, Record<string, unknown>>();
  const orderRepository: Partial<IOrderRepository> = {
    create: jest.fn().mockImplementation(async (input) => {
      const order = { orderNumber: createdOrders.size + 1, trackingToken: 'tok', ...input };
      createdOrders.set(order.id, order);
      return order;
    }),
    countByCustomerAndCoupon: jest.fn().mockResolvedValue(0),
    findById: jest.fn().mockImplementation(async (id: string) => createdOrders.get(id) ?? null),
    findManyByCustomerAndRestaurant: jest.fn().mockResolvedValue([]),
    // Pedido explícito do usuário (16/11/2026) — usado por `TableOrderService.closeOrder` (fechar
    // o balcão sozinho no PDV, ver `enableTableOrderService` acima); muta o pedido guardado aqui
    // igual o Mongoose faria de verdade, pra `findById` depois devolver o pedido já fechado.
    closeTableOrder: jest.fn().mockImplementation(async (id: string, _restaurantId: string, input: { payments: unknown; closedAt: string; clientRequestId: string }) => {
      const existing = createdOrders.get(id);
      if (!existing) return null;
      const closed = { ...existing, status: 'entregue', tableClosedAt: input.closedAt, tablePayments: input.payments, tableCloseClientRequestId: input.clientRequestId };
      createdOrders.set(id, closed);
      return closed;
    }),
    ...overrides.orderRepository,
  };
  const restaurantRepository: Partial<IRestaurantRepository> = {
    findById: jest.fn().mockResolvedValue(buildRestaurant()),
    ...overrides.restaurantRepository,
  };
  const customerRepository: Partial<ICustomerRepository> = {
    findByPhone: jest.fn().mockResolvedValue(null),
    findById: jest.fn().mockResolvedValue(null),
    createStandalone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Cliente', phone: '5511999999999' }),
    createByRestaurant: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Cliente', phone: '5511999999999', createdByRestaurantId: 'r-1' }),
    ...overrides.customerRepository,
  };
  const addressRepository: Partial<IAddressRepository> = { listByCustomer: jest.fn().mockResolvedValue([]) };
  const blockedCustomerRepository: Partial<IBlockedCustomerRepository> = {
    isBlocked: jest.fn().mockResolvedValue(false),
    ...overrides.blockedCustomerRepository,
  };
  const couponRepository: Partial<ICouponRepository> = { findByCode: jest.fn().mockResolvedValue(null) };

  // Achado de auditoria (2026-10-31) — opcional (`undefined` por default) pra não quebrar os
  // testes acima que não têm nada a ver com preço: sem `productRepository`,
  // `rejeitaPriceMismatches` nem roda (mesmo padrão do `stockReservationService` logo abaixo).
  const productRepository: Partial<IProductRepository> | undefined = overrides.productRepository;

  // Pedido explícito do usuário (16/11/2026) — mínimo necessário pra `TableOrderService` existir
  // de verdade no controller (ver docstring do campo `enableTableOrderService` acima); nenhum dos
  // métodos de mesa/garçom/layout é chamado por `closeOrder`, só precisam existir como objeto.
  const tableRepository = { releaseFromOrder: jest.fn().mockResolvedValue(true) };
  const waiterRepository = {};
  const layoutRepository = {};
  const restaurantOperatorRepository = {};
  const fiscalEmissionService = overrides.fiscalEmissionService
    ? { emitForOrder: jest.fn().mockResolvedValue(undefined), ...overrides.fiscalEmissionService }
    : undefined;
  const cashRegisterService = overrides.cashRegisterService
    ? { addAutomaticEntry: jest.fn().mockResolvedValue(undefined), ...overrides.cashRegisterService }
    : undefined;

  const { application, routes } = buildFakeApplication();
  const noopMiddleware = async () => {};
  new OperatorDraftsController(
    operatorDraftRepository,
    orderRepository as IOrderRepository,
    restaurantRepository as IRestaurantRepository,
    customerRepository as ICustomerRepository,
    addressRepository as IAddressRepository,
    blockedCustomerRepository as IBlockedCustomerRepository,
    couponRepository as ICouponRepository,
    noopMiddleware,
    overrides.enableTableOrderService ? ({} as IStockMovementRepository) : undefined,
    overrides.enableTableOrderService ? ({} as IRawMaterialRepository) : undefined,
    (productRepository ?? (overrides.enableTableOrderService ? { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 20, additionalGroups: [] }) } : undefined)) as IProductRepository | undefined,
    overrides.enableTableOrderService ? (tableRepository as unknown as IRestaurantTableRepository) : undefined,
    overrides.enableTableOrderService ? (waiterRepository as unknown as ITableWaiterRepository) : undefined,
    overrides.enableTableOrderService ? (layoutRepository as unknown as ITableMapLayoutRepository) : undefined,
    overrides.enableTableOrderService ? (restaurantOperatorRepository as unknown as IRestaurantOperatorRepository) : undefined,
    cashRegisterService as ICashRegisterService | undefined,
    fiscalEmissionService as FiscalEmissionService | undefined,
    overrides.encomendaRepository as IEncomendaRepository | undefined,
    overrides.orderPixChargeService as unknown as OrderPixChargeService | undefined,
    overrides.platformConfigRepository as unknown as IPlatformConfigRepository | undefined,
    overrides.pendingPixCanceller,
  ).initializeRoutes(application);

  return { routes, operatorDraftRepository, orderRepository, restaurantRepository, customerRepository, blockedCustomerRepository, fiscalEmissionService, cashRegisterService, tableRepository, addressRepository };
}

describe('OperatorDraftsController (specs/0174-pdv-extensao-chrome-lateral)', () => {
  const baseReq = { restaurantId: 'r-1', operatorId: 'op-1' };

  describe('REQ-5 — restrição de papel', () => {
    it('permite dono/gerente/financeiro e rejeita garcom/motoboy', async () => {
      const { routes } = buildController();
      const response = { json: jest.fn() };
      await expect(routes['GET /restaurants/me/operator-drafts/:slot'][2]({ operatorRole: 'financeiro' as const }, response)).resolves.toBeUndefined();
      await expect(routes['GET /restaurants/me/operator-drafts/:slot'][2]({ operatorRole: 'garcom' as const }, response)).rejects.toMatchObject({ statusCode: 403 });
      await expect(routes['GET /restaurants/me/operator-drafts/:slot'][2]({ operatorRole: 'motoboy' as const }, response)).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  describe('GET — primeira leitura nunca é 404', () => {
    it('cria um rascunho vazio (revision 0) se ainda não existir', async () => {
      const { routes } = buildController();
      const response = { json: jest.fn() };
      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/:slot'], { ...baseReq, params: { slot: '1' } }, response);
      expect(response.json).toHaveBeenCalledWith(200, expect.objectContaining({ revision: 0, status: 'draft', slot: 1 }));
    });
  });

  describe('PUT — REQ-9/REQ-11 concorrência otimista', () => {
    it('AC-8: duas edições na mesma revisão — só uma é aceita, a outra recebe 409 com o estado atual', async () => {
      const { routes } = buildController();
      const resA = { json: jest.fn() };
      const resB = { json: jest.fn() };
      const bodyA = { revision: 0, modality: 'counter', items: [buildItem()], origin: 'web' };
      const bodyB = { revision: 0, modality: 'counter', items: [buildItem({ id: 'i-2' })], origin: 'extensao' };

      await runOperatorChain(routes['PUT /restaurants/me/operator-drafts/:slot'], { ...baseReq, params: { slot: '1' }, body: bodyA }, resA);
      await runOperatorChain(routes['PUT /restaurants/me/operator-drafts/:slot'], { ...baseReq, params: { slot: '1' }, body: bodyB }, resB);

      expect(resA.json).toHaveBeenCalledWith(200, expect.objectContaining({ revision: 1 }));
      expect(resB.json).toHaveBeenCalledWith(409, expect.objectContaining({ revision: 1, items: [expect.objectContaining({ id: 'i-1' })] }));
    });
  });

  describe('POST .../finalize — REQ-23 idempotência e concorrência', () => {
    function financeiroReq(slot: string, body: Record<string, unknown>) {
      return { ...baseReq, params: { slot }, body };
    }

    it('AC-16: clientRequestId repetido devolve o MESMO pedido, sem criar um segundo', async () => {
      const { routes, orderRepository } = buildController();
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
        putRes,
      );

      const res1 = { json: jest.fn() };
      const res2 = { json: jest.fn() };
      const body = { revision: 1, clientRequestId: 'req-abc' };
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', body), res1);
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', body), res2);

      expect(orderRepository.create).toHaveBeenCalledTimes(1);
      const firstCallOrderId = (res1.json as jest.Mock).mock.calls[0][1].order.id;
      const secondCallOrderId = (res2.json as jest.Mock).mock.calls[0][1].order.id;
      expect(secondCallOrderId).toBe(firstCallOrderId);
    });

    // specs/0249 S09 — só a finalização que CRIA o pedido marca a linha de log; a repetição (mesmo clientRequestId) não.
    it('S09: finalizar marca a linha de log "pedido criado"; a repetição não marca outra', async () => {
      const { routes } = buildController();
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
        { json: jest.fn() },
      );
      const body = { revision: 1, clientRequestId: 'req-s09' };
      const first = financeiroReq('1', body);
      const repeated = financeiroReq('1', body);
      const res1 = { json: jest.fn() };

      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], first, res1);
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], repeated, { json: jest.fn() });

      const createdOrder = (res1.json as jest.Mock).mock.calls[0][1].order;
      expect(getSuccessLogMark(first)).toEqual(expect.objectContaining({ event: 'pedido criado', orderId: createdOrder.id, restaurantId: createdOrder.restaurantId }));
      expect(getSuccessLogMark(repeated)).toBeUndefined();
    });

    // specs/0250 REQ-8/AC-8 — rascunho vindo de uma encomenda: criar o pedido marca a encomenda.
    it('specs/0250 AC-8: finalizar rascunho de encomenda marca a encomenda como convertida com o número do pedido', async () => {
      const operatorDraftRepository = new FakeOperatorDraftRepository();
      await operatorDraftRepository.save('r-1', 'op-1', 1, 0, { modality: 'counter', items: [buildItem()], paymentMethod: 'cash', encomendaId: 'enc-1' });
      const encomendaRepository = { markConverted: jest.fn().mockResolvedValue(undefined) };
      const { routes } = buildController({ operatorDraftRepository, encomendaRepository });
      const res = { json: jest.fn() };

      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'req-enc' }), res);

      const order = (res.json as jest.Mock).mock.calls[0][1].order;
      expect(encomendaRepository.markConverted).toHaveBeenCalledWith('r-1', 'enc-1', { orderId: order.id, orderNumber: order.orderNumber });
      expect((res.json as jest.Mock).mock.calls[0][1].draft.encomendaId).toBeUndefined();
    });

    it('specs/0250 REQ-8: falha ao marcar a encomenda não falha a finalização', async () => {
      const operatorDraftRepository = new FakeOperatorDraftRepository();
      await operatorDraftRepository.save('r-1', 'op-1', 1, 0, { modality: 'counter', items: [buildItem()], paymentMethod: 'cash', encomendaId: 'enc-1' });
      const encomendaRepository = { markConverted: jest.fn().mockRejectedValue(new Error('mongo fora')) };
      const { routes } = buildController({ operatorDraftRepository, encomendaRepository });
      const res = { json: jest.fn() };
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'req-enc' }), res);

      expect(res.json).toHaveBeenCalledWith(201, expect.objectContaining({ order: expect.any(Object) }));
      consoleError.mockRestore();
    });

    it('specs/0250 AC-10: limpar o rascunho da encomenda solta o vínculo — o próximo pedido não converte a encomenda', async () => {
      const operatorDraftRepository = new FakeOperatorDraftRepository();
      await operatorDraftRepository.save('r-1', 'op-1', 1, 0, { modality: 'counter', items: [buildItem()], encomendaId: 'enc-1' });
      const encomendaRepository = { markConverted: jest.fn().mockResolvedValue(undefined) };
      const { routes } = buildController({ operatorDraftRepository, encomendaRepository });

      await runOperatorChain(routes['DELETE /restaurants/me/operator-drafts/:slot'], financeiroReq('1', { revision: 1 }), { json: jest.fn() });
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 2, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
        { json: jest.fn() },
      );
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 3, clientRequestId: 'req-2' }), { json: jest.fn() });

      expect(encomendaRepository.markConverted).not.toHaveBeenCalled();
    });

    it('AC-16: finalização concorrente (duas chamadas, mesma revisão, client-request-id diferentes) cria no máximo um pedido', async () => {
      const { routes, orderRepository } = buildController();
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
        putRes,
      );

      const resWeb = { json: jest.fn() };
      const resExtensao = { json: jest.fn() };
      await Promise.all([
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'web-1', origin: 'web' }), resWeb),
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'ext-1', origin: 'extensao' }), resExtensao),
      ]);

      expect(orderRepository.create).toHaveBeenCalledTimes(1);
    });

    describe('T032/T033: espaço liberado ao criar o pedido e destravamento', () => {
      const FINALIZE = 'POST /restaurants/me/operator-drafts/:slot/finalize';
      const GET = 'GET /restaurants/me/operator-drafts/:slot';
      const run = async (routes: Record<string, RouteHandler[]>, route: string, body: Record<string, unknown> = {}) => {
        const res = { json: jest.fn() };
        await runOperatorChain(routes[route], financeiroReq('1', body), res);
        const [status, responseBody] = (res.json as jest.Mock).mock.calls[0];
        return { status, body: responseBody };
      };
      const ready = { modality: 'counter' as const, items: [buildItem()], paymentMethod: 'cash' as const };
      const oldDate = () => new Date(Date.now() - 3 * 60 * 1000).toISOString();
      const setup = (seed: Partial<IOperatorDraft>, overrides: Parameters<typeof buildController>[0] = {}) => {
        const drafts = new FakeOperatorDraftRepository();
        drafts.seed({ revision: 1, ...ready, ...seed } as Partial<IOperatorDraft>);
        return { drafts, ...buildController({ operatorDraftRepository: drafts, ...overrides }) };
      };

      it('pedido criado: espaço volta vazio e aceita outro pedido igual, com outro envio', async () => {
        const { routes, orderRepository, drafts } = setup({});
        const first = await run(routes, FINALIZE, { revision: 1, clientRequestId: 'a' });
        expect(first.status).toBe(201);
        expect(first.body.draft).toEqual(expect.objectContaining({ status: 'draft', items: [], revision: 3, finalizedClientRequestId: 'a' }));

        drafts.seed({ ...ready, revision: 4 } as Partial<IOperatorDraft>);
        const second = await run(routes, FINALIZE, { revision: 4, clientRequestId: 'b' });
        expect(second.status).toBe(201);
        expect(second.body.order.id).not.toBe(first.body.order.id);
        expect(orderRepository.create).toHaveBeenCalledTimes(2);
      });

      it('envio diferente com a revisão antiga: 409 com o espaço vazio, sem novo pedido', async () => {
        const { routes, orderRepository } = setup({});
        await run(routes, FINALIZE, { revision: 1, clientRequestId: 'a' });
        const other = await run(routes, FINALIZE, { revision: 1, clientRequestId: 'b' });
        expect(other.status).toBe(409);
        expect(other.body.draft.items).toEqual([]);
        expect(orderRepository.create).toHaveBeenCalledTimes(1);
        // specs/0249 S26 — o 409 diz qual pedido já saiu deste espaço.
        expect(other.body.lastOrderNumber).toBe(1);
      });

      it('specs/0249 S26: PUT com a revisão antiga depois da finalização — 409 com o espaço vazio e o número do pedido', async () => {
        const { routes } = setup({});
        await run(routes, FINALIZE, { revision: 1, clientRequestId: 'a' });
        const res = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 1, modality: 'counter', items: [buildItem({ id: 'i-9' })] }),
          res,
        );
        const [status, body] = (res.json as jest.Mock).mock.calls[0];
        expect(status).toBe(409);
        expect(body).toEqual(expect.objectContaining({ items: [], lastOrderNumber: 1 }));
      });

      it('specs/0249 S26: conflito comum (sem pedido criado) não manda lastOrderNumber', async () => {
        const { routes } = setup({});
        const res = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem({ id: 'i-9' })] }),
          res,
        );
        const [status, body] = (res.json as jest.Mock).mock.calls[0];
        expect(status).toBe(409);
        expect(body.lastOrderNumber).toBeUndefined();
      });

      it('rascunho "finalized" antigo é liberado ao abrir', async () => {
        const { routes } = setup({ status: 'finalized', orderId: 'o-1', finalizedClientRequestId: 'a' });
        const { body } = await run(routes, GET);
        expect(body).toEqual(expect.objectContaining({ status: 'draft', items: [], orderId: 'o-1' }));
      });

      it('finalização interrompida sem pedido: volta pra edição com os itens', async () => {
        const { routes } = setup({ status: 'finalizing', claimedOrderId: 'o-x', claimedClientRequestId: 'a', updatedAt: oldDate() });
        const { body } = await run(routes, GET);
        expect(body.status).toBe('draft');
        expect(body.items).toHaveLength(1);
      });

      it('finalização interrompida com pedido criado: libera e o mesmo envio devolve o pedido', async () => {
        const findById = jest.fn().mockResolvedValue({ id: 'o-x', restaurantId: 'r-1', status: 'entregue' });
        const { routes, orderRepository } = setup(
          { status: 'finalizing', claimedOrderId: 'o-x', claimedClientRequestId: 'a', updatedAt: oldDate() },
          { orderRepository: { findById } },
        );
        const retry = await run(routes, FINALIZE, { revision: 1, clientRequestId: 'a' });
        expect(retry.status).toBe(200);
        expect(retry.body.order.id).toBe('o-x');
        expect(retry.body.draft.items).toEqual([]);
        expect(orderRepository.create).not.toHaveBeenCalled();
      });

      it.each([
        ['com chave Pix (aguarda o "Já recebi")', 'pix@exemplo.com', false],
        ['sem chave Pix (fecha como antes)', undefined, true],
      ])('specs/0337 AC-6: finalização interrompida de balcão com Pix sem Mercado Pago, %s', async (_label, pixKey, closes) => {
        const findById = jest.fn().mockResolvedValue({ id: 'o-x', restaurantId: 'r-1', orderType: 'table', status: 'aguardandoConfirmacao', paymentMethod: 'pix', total: 20, items: [], tablePayments: [] });
        const { routes, orderRepository } = setup(
          { status: 'finalizing', claimedOrderId: 'o-x', claimedClientRequestId: 'a', updatedAt: oldDate(), paymentMethod: 'pix' },
          { orderRepository: { findById }, enableTableOrderService: true, restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ name: 'Pizzaria Teste', pixKey })) } },
        );
        expect((await run(routes, GET)).body.status).toBe('draft');
        expect(orderRepository.closeTableOrder).toHaveBeenCalledTimes(closes ? 1 : 0);
      });

      it('finalização recente (menos de 2 min) não é mexida', async () => {
        const { routes } = setup({ status: 'finalizing', claimedOrderId: 'o-x', updatedAt: new Date().toISOString() });
        expect((await run(routes, GET)).body.status).toBe('finalizing');
      });

      it('falha ao liberar depois de criar o pedido não devolve os itens pra edição', async () => {
        const { routes, drafts, orderRepository } = setup({});
        jest.spyOn(drafts, 'releaseClaim').mockRejectedValueOnce(new Error('Mongo indisponível'));
        await expect(run(routes, FINALIZE, { revision: 1, clientRequestId: 'a' })).rejects.toThrow('Mongo indisponível');
        expect((await run(routes, FINALIZE, { revision: 2, clientRequestId: 'b' })).status).toBe(202);
        expect(orderRepository.create).toHaveBeenCalledTimes(1);
      });
    });

    describe('T034-T036: adicionais no finalize', () => {
      const group = {
        id: 'g', productId: 'p-1', name: 'Tamanho', type: 'adicionar', required: true, minSelections: 1, maxSelections: 1,
        options: [{ id: 'o', groupId: 'g', name: 'Grande', priceDelta: 5, rawMaterialId: 'rm-1' }],
      };
      const product = { id: 'p-1', restaurantId: 'r-1', name: 'Nome do catálogo', price: 20, additionalGroups: [group] };
      const finalize = async (item: Record<string, unknown>, productOverrides: Record<string, unknown> = {}) => {
        const built = buildController({ productRepository: { findById: jest.fn().mockResolvedValue({ ...product, ...productOverrides }) } });
        const put = { json: jest.fn() };
        await runOperatorChain(
          built.routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem(item)], paymentMethod: 'cash' }),
          put,
        );
        const res = { json: jest.fn() };
        const run = runOperatorChain(
          built.routes['POST /restaurants/me/operator-drafts/:slot/finalize'],
          financeiroReq('1', { revision: 1, clientRequestId: 'a' }),
          res,
        );
        return { run, res, orderRepository: built.orderRepository };
      };

      it('adicional obrigatório sem escolha é recusado com o nome do grupo', async () => {
        const { run, orderRepository } = await finalize({});
        await expect(run).rejects.toThrow('Escolha 1 opção em "Tamanho"');
        expect(orderRepository.create).not.toHaveBeenCalled();
      });

      it('com a escolha: cria com o adicional, o preço somado e o vínculo de estoque', async () => {
        const { run, orderRepository } = await finalize({
          unitPrice: 25, notes: 'sem cebola', selections: [{ groupName: 'Tamanho', optionName: 'Grande', priceDelta: 5 }],
        });
        await run;
        const created = (orderRepository.create as jest.Mock).mock.calls[0][0];
        expect(created.total).toBe(25);
        expect(created.items[0]).toEqual(expect.objectContaining({
          notes: 'sem cebola',
          productName: 'Nome do catálogo', // specs/0354 AC-1
          selections: [expect.objectContaining({ optionName: 'Grande', rawMaterialId: 'rm-1' })],
        }));
      });

      it('produto em promoção é aceito pelo preço promocional', async () => {
        const { run, orderRepository } = await finalize({ unitPrice: 15 }, { additionalGroups: [], promotionalPrice: 15 });
        await run;
        expect((orderRepository.create as jest.Mock).mock.calls[0][0].total).toBe(15);
      });
    });

    it('AC-8: revisão desatualizada não finaliza — devolve 409 preservando o rascunho atual', async () => {
      const { routes } = buildController();
      const res = { json: jest.fn() };
      await runOperatorChain(
        routes['POST /restaurants/me/operator-drafts/:slot/finalize'],
        financeiroReq('1', { revision: 99, clientRequestId: 'req-x' }),
        res,
      );
      expect(res.json).toHaveBeenCalledWith(409, expect.anything());
    });

    it('AC-9: balcão (counter) finaliza sem cliente identificado', async () => {
      const { routes, orderRepository } = buildController();
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('2', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
        putRes,
      );
      const res = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('2', { revision: 1, clientRequestId: 'r-1' }), res);
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ orderType: 'table', source: 'operador-web' }));
    });

    // Pedido explícito do usuário (16/11/2026) — balcão fecha sozinho no próprio PDV, sem
    // precisar visitar Atendimento de mesas: dispara o mesmíssimo `TableOrderService.closeOrder`
    // que uma mesa fechada manualmente usa.
    describe('balcão fecha sozinho no PDV (sem precisar de Atendimento de mesas)', () => {
      it('finaliza balcão já fechado (entregue, tableClosedAt), com nota fiscal emitida e caixa lançado', async () => {
        const { routes, fiscalEmissionService, cashRegisterService } = buildController({
          enableTableOrderService: true,
          fiscalEmissionService: {},
          cashRegisterService: {},
        });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem({ unitPrice: 20, quantity: 1 })], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-balcao-1' }), res);

        const { order } = (res.json as jest.Mock).mock.calls[0][1];
        expect(order.status).toBe('entregue');
        expect(order.tableClosedAt).toBeDefined();
        expect(fiscalEmissionService!.emitForOrder).toHaveBeenCalledWith(expect.objectContaining({ id: order.id, status: 'entregue' }));
        expect(cashRegisterService!.addAutomaticEntry).toHaveBeenCalledWith(expect.objectContaining({ orderId: order.id, amount: 20, paymentMethod: 'cash' }));
      });

      it.each(['delivery', 'pickup'])('delivery/retirada (%s) NUNCA fecha sozinho — continua "aguardandoConfirmacao" pro fluxo normal do kanban', async (modality) => {
        const { routes, fiscalEmissionService } = buildController({ enableTableOrderService: true, fiscalEmissionService: {} });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', {
            revision: 0, modality, items: [buildItem()], paymentMethod: 'cash',
            customerName: 'Ana', customerPhone: '5585999999999', deliveryAddress: 'Rua A, 1',
          }),
          putRes,
        );

        const res = { json: jest.fn() };
        await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: `r-${modality}-1` }), res);

        const { order } = (res.json as jest.Mock).mock.calls[0][1];
        expect(order.status).not.toBe('entregue');
        expect(order.tableClosedAt).toBeUndefined();
        expect(fiscalEmissionService!.emitForOrder).not.toHaveBeenCalled();
      });

      it('falha ao fechar sozinho nunca derruba a finalização — pedido criado continua na resposta (fecha manualmente em Atendimento de mesas depois)', async () => {
        const { routes, orderRepository } = buildController({
          enableTableOrderService: true,
          orderRepository: { closeTableOrder: jest.fn().mockRejectedValue(new Error('Mongo indisponível')) },
        });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-balcao-fail-1' }), res);

        expect(res.json).toHaveBeenCalledWith(201, expect.objectContaining({ order: expect.objectContaining({ orderType: 'table' }) }));
        expect(orderRepository.create).toHaveBeenCalledTimes(1);
      });

      it('sem TableOrderService configurado (defesa de composição), comporta-se como antes — balcão não fecha sozinho', async () => {
        const { routes } = buildController();
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-balcao-sem-service' }), res);

        const { order } = (res.json as jest.Mock).mock.calls[0][1];
        expect(order.status).not.toBe('entregue');
        expect(order.tableClosedAt).toBeUndefined();
      });
    });

    it('AC-14: troco menor que o total é rejeitado (400), sem criar pedido', async () => {
      const { routes, orderRepository } = buildController();
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem({ unitPrice: 45, quantity: 1 })], paymentMethod: 'cash', cashChangeFor: 40 }),
        putRes,
      );
      const res = { json: jest.fn() };
      await expect(
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-3' }), res),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    // Achado crítico da auditoria pré-produção (31/10/2026) — "preço do pedido nunca é
    // revalidado contra o catálogo real": diferente de `OrdersController`/`TotemController`, o
    // PDV não tinha `productRepository` nenhum antes (ver construtor). `productRepository` é
    // opcional (os testes acima não passam, e continuam passando sem essa checagem — mesmo
    // padrão de `stockReservationService`); só quando é passado (como aqui) a validação roda.
    describe('achado de auditoria (2026-10-31): revalidação de preço contra o catálogo real', () => {
      it('rejeita (400) quando unitPrice do rascunho não bate com o preço real do produto, sem criar pedido', async () => {
        const { routes, orderRepository } = buildController({
          productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 20, additionalGroups: [] }) },
        });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem({ unitPrice: 1 })], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await expect(
          runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-preco-1' }), res),
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(orderRepository.create).not.toHaveBeenCalled();
      });

      it('rejeita (400) quando productId do rascunho é de outro restaurante, mesmo com unitPrice "correto"', async () => {
        const { routes, orderRepository } = buildController({
          productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'outro-restaurante', price: 20, additionalGroups: [] }) },
        });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await expect(
          runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-preco-2' }), res),
        ).rejects.toMatchObject({ statusCode: 400 });
        expect(orderRepository.create).not.toHaveBeenCalled();
      });

      it('finaliza normalmente quando unitPrice bate com o preço real do produto', async () => {
        const { routes, orderRepository } = buildController({
          productRepository: { findById: jest.fn().mockResolvedValue({ id: 'p-1', restaurantId: 'r-1', price: 20, additionalGroups: [] }) },
        });
        const putRes = { json: jest.fn() };
        await runOperatorChain(
          routes['PUT /restaurants/me/operator-drafts/:slot'],
          financeiroReq('1', { revision: 0, modality: 'counter', items: [buildItem()], paymentMethod: 'cash' }),
          putRes,
        );

        const res = { json: jest.fn() };
        await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-preco-3' }), res);

        expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ subtotal: 20 }));
      });
    });

    it('AC-9: retirada sem telefone é rejeitada (400) antes de criar pedido', async () => {
      const { routes, orderRepository } = buildController();
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'cash', customerName: 'Ana' }),
        putRes,
      );
      const res = { json: jest.fn() };
      await expect(
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-2' }), res),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    // Pedido explícito do usuário (achado real) — "O bloqueio de clientes está desabilitado" na
    // retaguarda (`customerBlockingEnabled: false`) não impedia a finalização no PDV mesmo pra um
    // telefone individualmente bloqueado; mesmo raciocínio do checkout do app (`OrdersController`).
    it('cliente bloqueado finaliza normalmente quando customerBlockingEnabled está desligado', async () => {
      const { routes, orderRepository } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: false })) },
        blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
      });
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'cash', customerName: 'Ana', customerPhone: '5511999999999' }),
        putRes,
      );
      const res = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-4' }), res);
      expect(orderRepository.create).toHaveBeenCalled();
    });

    it('cliente bloqueado é rejeitado (403) quando customerBlockingEnabled está ligado', async () => {
      const { routes, orderRepository } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: true })) },
        blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
      });
      const putRes = { json: jest.fn() };
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'cash', customerName: 'Ana', customerPhone: '5511999999999' }),
        putRes,
      );
      const res = { json: jest.fn() };
      await expect(
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-5' }), res),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(orderRepository.create).not.toHaveBeenCalled();
    });

    // specs/0361 REQ-13 — venda no PDV com o telefone de um cliente de outra loja: usa o mesmo cadastro,
    // mas não sobrescreve nome/CPF/e-mail dele; só cria o vínculo com o nome digitado.
    it('venda com telefone de cliente de outra loja: vincula com o nome digitado e não mexe no cadastro', async () => {
      const otherStoreCustomer = { id: 'c-outra', name: 'Nome Real', email: 'real@x.com', phone: '5511999999999', document: '11144477735', createdByRestaurantId: 'r-outra' };
      const { routes, orderRepository, customerRepository } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue(otherStoreCustomer),
          createByRestaurant: jest.fn().mockResolvedValue({ ...otherStoreCustomer, linkedRestaurantIds: ['r-1'], linkedRestaurantNames: { 'r-1': 'Ana' } }),
          upsertProfile: jest.fn(),
          updateContactByRestaurant: jest.fn(),
        },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        financeiroReq('1', { revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'cash', customerName: 'Ana', customerPhone: '5511999999999' }),
        { json: jest.fn() },
      );
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], financeiroReq('1', { revision: 1, clientRequestId: 'r-0361' }), { json: jest.fn() });

      expect(customerRepository.createByRestaurant).toHaveBeenCalledWith('r-1', 'Ana', '5511999999999');
      expect(customerRepository.upsertProfile).not.toHaveBeenCalled();
      expect(customerRepository.updateContactByRestaurant).not.toHaveBeenCalled();
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'c-outra', source: expect.stringMatching(/^operador-/) }));
    });
  });

  // Pedido explícito do usuário (achado real) — mesmo bug do finalize acima, mas na busca por
  // telefone: a flag `blocked` devolvida pro PDV não podia ignorar `customerBlockingEnabled`.
  // specs/0271 REQ-1/REQ-4 — Pix do Mercado Pago no PDV (delivery/retirada, decisões D1/D2).
  describe('POST .../finalize — specs/0271 Pix do Mercado Pago', () => {
    function req(body: Record<string, unknown>) {
      return { ...baseReq, params: { slot: '1' }, body };
    }

    async function finalize(
      modality: 'pickup' | 'counter',
      options: { charge?: jest.Mock; mercadoPagoAccessToken?: string; integrationEnabled?: boolean; paymentMethod?: string; pixKey?: string } = {},
    ) {
      const charge = options.charge ?? jest.fn().mockResolvedValue('000201-pix-mp');
      const isMercadoPagoIntegrationEnabled = jest.fn().mockResolvedValue(options.integrationEnabled ?? true);
      const { routes } = buildController({
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({ name: 'Pizzaria Teste', pixKey: options.pixKey, mercadoPagoAccessToken: 'mercadoPagoAccessToken' in options ? options.mercadoPagoAccessToken : 'token-loja' })),
        },
        orderPixChargeService: { charge },
        platformConfigRepository: { isMercadoPagoIntegrationEnabled },
      });
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        req({ revision: 0, modality, items: [buildItem()], paymentMethod: options.paymentMethod ?? 'pix', customerName: 'APRO Ana', customerPhone: '5511999999999' }),
        { json: jest.fn() },
      );
      const res = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], req({ revision: 1, clientRequestId: 'req-pix' }), res);
      return { body: (res.json as jest.Mock).mock.calls[0][1], charge };
    }

    it('specs/0271 AC-1: retirada com Pix e Mercado Pago conectado gera a cobrança e devolve o copia e cola', async () => {
      const before = Date.now();
      const { body, charge } = await finalize('pickup');

      expect(charge).toHaveBeenCalledWith(expect.objectContaining({ id: body.order.id, paymentMethod: 'pix' }), expect.objectContaining({ id: 'r-1' }));
      expect(body.pix.code).toBe('000201-pix-mp');
      expect(new Date(body.pix.expiresAt).getTime()).toBeGreaterThanOrEqual(before + 30 * 60_000);
    });

    it('specs/0271 AC-4: Mercado Pago falhou — o pedido é criado e a resposta avisa (pix.error)', async () => {
      const { body } = await finalize('pickup', { charge: jest.fn().mockResolvedValue(undefined) });

      expect(body.order.id).toEqual(expect.any(String));
      expect(body.pix).toEqual({ error: true });
    });

    it.each([
      ['sem Mercado Pago', 'pickup' as const, { mercadoPagoAccessToken: undefined }],
      ['integração desligada na plataforma', 'pickup' as const, { integrationEnabled: false }],
      ['outra forma de pagamento', 'pickup' as const, { paymentMethod: 'cash' }],
    ])('specs/0271 REQ-4: %s não gera Pix e a resposta segue como antes', async (_label, modality, options) => {
      const { body, charge } = await finalize(modality, options);

      expect(charge).not.toHaveBeenCalled();
      expect(body.pix).toBeUndefined();
    });
  });

  // specs/0337 REQ-8 — delivery/retirada sem Mercado Pago: QR da chave manual (confirma pelo "Pix recebido").
  describe('POST .../finalize — specs/0337 REQ-8 Pix da chave manual na retirada', () => {
    function req(body: Record<string, unknown>) {
      return { ...baseReq, params: { slot: '1' }, body };
    }
    it.each<[string, { mercadoPagoAccessToken?: string; integrationEnabled?: boolean }]>([
      ['sem Mercado Pago', { mercadoPagoAccessToken: undefined }],
      ['integração desligada na plataforma', { integrationEnabled: false }],
    ])('specs/0337 AC-6: retirada com Pix, %s e chave Pix — devolve o Pix manual', async (_label, options) => {
      const { routes } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ name: 'Pizzaria Teste', pixKey: 'pix@exemplo.com', mercadoPagoAccessToken: 'mercadoPagoAccessToken' in options ? options.mercadoPagoAccessToken : 'token-loja' })) },
        orderPixChargeService: { charge: jest.fn() },
        platformConfigRepository: { isMercadoPagoIntegrationEnabled: jest.fn().mockResolvedValue(options.integrationEnabled ?? true) },
      });
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        req({ revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'pix', customerName: 'Ana', customerPhone: '5511999999999' }),
        { json: jest.fn() },
      );
      const res = { json: jest.fn() };
      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], req({ revision: 1, clientRequestId: 'req-manual' }), res);
      expect((res.json as jest.Mock).mock.calls[0][1].pix).toEqual({ code: expect.stringContaining('pix@exemplo.com'), manual: true });
    });
  });

  // specs/0337 — Pix do Mercado Pago no balcão: a venda espera o pagamento em vez de fechar na hora.
  describe('POST .../finalize — specs/0337 Pix no balcão', () => {
    function req(body: Record<string, unknown>) {
      return { ...baseReq, params: { slot: '1' }, body };
    }

    async function finalizeCounter(options: { charge?: jest.Mock; mercadoPagoAccessToken?: string; paymentMethod?: string; pixKey?: string } = {}) {
      const charge = options.charge ?? jest.fn().mockResolvedValue('000201-pix-balcao');
      const pendingPixCanceller = { cancel: jest.fn().mockResolvedValue(undefined), hasPendingPix: jest.fn().mockResolvedValue(false) };
      const built = buildController({
        enableTableOrderService: true,
        restaurantRepository: {
          findById: jest.fn().mockResolvedValue(buildRestaurant({ name: 'Pizzaria Teste', pixKey: options.pixKey, mercadoPagoAccessToken: 'mercadoPagoAccessToken' in options ? options.mercadoPagoAccessToken : 'token-loja' })),
        },
        orderPixChargeService: { charge },
        platformConfigRepository: { isMercadoPagoIntegrationEnabled: jest.fn().mockResolvedValue(true) },
        pendingPixCanceller,
      });
      await runOperatorChain(
        built.routes['PUT /restaurants/me/operator-drafts/:slot'],
        req({ revision: 0, modality: 'counter', items: [buildItem({ unitPrice: 20 })], paymentMethod: options.paymentMethod ?? 'pix' }),
        { json: jest.fn() },
      );
      const res = { json: jest.fn() };
      await runOperatorChain(built.routes['POST /restaurants/me/operator-drafts/:slot/finalize'], req({ revision: 1, clientRequestId: 'req-balcao' }), res);
      return { ...built, body: (res.json as jest.Mock).mock.calls[0][1], charge, pendingPixCanceller };
    }

    it('specs/0337 AC-1: balcão com Pix e Mercado Pago gera o Pix, cria o Payment e NÃO fecha a venda', async () => {
      const { body, charge, orderRepository } = await finalizeCounter();

      expect(charge).toHaveBeenCalled();
      expect(body.pix.code).toBe('000201-pix-balcao');
      expect(body.order.status).not.toBe('entregue');
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ orderType: 'table', trackPayment: true }));
      expect(orderRepository.closeTableOrder).not.toHaveBeenCalled();
    });

    it('specs/0337 AC-1/REQ-6: o Pix falhou — fecha na hora como antes e avisa (pix.error)', async () => {
      const { body, orderRepository, pendingPixCanceller } = await finalizeCounter({ charge: jest.fn().mockResolvedValue(undefined) });

      expect(body.pix).toEqual({ error: true });
      expect(body.order.status).toBe('entregue');
      expect(orderRepository.closeTableOrder).toHaveBeenCalled();
      // o fechamento cancela o Payment pendente e a cobrança que tenha ficado no Mercado Pago (REQ-5)
      expect(pendingPixCanceller.cancel).toHaveBeenCalled();
    });

    it('specs/0337 REQ-6: sem Mercado Pago o balcão fecha na hora, sem Pix nem Payment', async () => {
      const { body, charge, orderRepository } = await finalizeCounter({ mercadoPagoAccessToken: undefined });

      expect(charge).not.toHaveBeenCalled();
      expect(body.pix).toBeUndefined();
      expect(body.order.status).toBe('entregue');
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ trackPayment: false }));
    });

    it('specs/0337 AC-6/REQ-8: sem Mercado Pago, com chave Pix — devolve o Pix da chave manual e NÃO fecha a venda', async () => {
      const { body, charge, orderRepository } = await finalizeCounter({ mercadoPagoAccessToken: undefined, pixKey: 'pix@exemplo.com' });

      expect(charge).not.toHaveBeenCalled();
      expect(body.pix).toEqual({ code: expect.stringContaining('pix@exemplo.com'), manual: true });
      expect(body.order.status).not.toBe('entregue');
      expect(orderRepository.create).toHaveBeenCalledWith(expect.objectContaining({ trackPayment: false }));
      expect(orderRepository.closeTableOrder).not.toHaveBeenCalled();
    });

    it('specs/0337 AC-6: Mercado Pago conectado continua com o Pix dele mesmo tendo chave manual', async () => {
      const { body } = await finalizeCounter({ pixKey: 'pix@exemplo.com' });

      expect(body.pix.code).toBe('000201-pix-balcao');
      expect(body.pix.manual).toBeUndefined();
    });

    it('specs/0337 AC-3: "Cancelar venda" cancela o balcão aberto e a cobrança pendente', async () => {
      const { body, routes, orderRepository, pendingPixCanceller } = await finalizeCounter();
      (orderRepository as { transitionStatus?: jest.Mock }).transitionStatus = jest.fn().mockResolvedValue({ ...body.order, status: 'cancelado' });
      const res = { json: jest.fn() };

      await runOperatorChain(routes['POST /restaurants/me/operator-drafts/counter-orders/:id/cancel'], { ...baseReq, params: { id: body.order.id }, body: {} }, res);

      // specs/0361 REQ-14 — [id, status atual, 'cancelado', operador, motivo].
      const [id, , to, by, reason] = (orderRepository.transitionStatus as jest.Mock).mock.calls[0];
      expect([id, to, by, reason]).toEqual([body.order.id, 'cancelado', 'op-1', 'Cliente desistiu do Pix no balcão']);
      expect(pendingPixCanceller.cancel).toHaveBeenCalledWith(expect.objectContaining({ id: body.order.id }));
      expect((res.json as jest.Mock).mock.calls[0][1].status).toBe('cancelado');
    });

    it('specs/0337 REQ-4: "Cancelar venda" recusa pedido que não é balcão aberto', async () => {
      const { routes, orderRepository } = await finalizeCounter();
      (orderRepository.findById as jest.Mock).mockResolvedValueOnce({ id: 'o-x', restaurantId: 'r-1', orderType: 'pickup', source: 'operador-web', status: 'aguardandoConfirmacao' });

      await expect(
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/counter-orders/:id/cancel'], { ...baseReq, params: { id: 'o-x' }, body: {} }, { json: jest.fn() }),
      ).rejects.toThrow('Venda de balcão aberta não encontrada');
    });
  });

  // specs/0272 REQ-1 — cartão de crédito online não existe no PDV (só o cliente, no app, digita o cartão).
  describe('POST .../finalize — specs/0272 cartão online fora do PDV', () => {
    it('specs/0272 AC-2: recusa finalizar com creditCardOnline mesmo aceito pelo restaurante, sem criar pedido', async () => {
      const create = jest.fn();
      const { routes } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ acceptedPaymentMethods: ['cash', 'pix', 'creditCardOnline'] })) },
      });
      const req = (body: Record<string, unknown>) => ({ ...baseReq, params: { slot: '1' }, body });
      await runOperatorChain(
        routes['PUT /restaurants/me/operator-drafts/:slot'],
        req({ revision: 0, modality: 'pickup', items: [buildItem()], paymentMethod: 'creditCardOnline', customerName: 'Ana', customerPhone: '5511999999999' }),
        { json: jest.fn() },
      );
      const res = { json: create };

      await expect(
        runOperatorChain(routes['POST /restaurants/me/operator-drafts/:slot/finalize'], req({ revision: 1, clientRequestId: 'req-cc' }), res),
      ).rejects.toThrow('Cartão de crédito online não está disponível no PDV');
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('GET .../operator-drafts/customers — REQ-14/REQ-15', () => {
    it('não marca "blocked" quando customerBlockingEnabled está desligado, mesmo com o telefone na lista', async () => {
      const { routes } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: false })) },
        blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
      });
      const res = { json: jest.fn() };
      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);
      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ blocked: false }));
    });

    it('marca "blocked" quando customerBlockingEnabled está ligado e o telefone está na lista', async () => {
      const { routes } = buildController({
        restaurantRepository: { findById: jest.fn().mockResolvedValue(buildRestaurant({ customerBlockingEnabled: true })) },
        blockedCustomerRepository: { isBlocked: jest.fn().mockResolvedValue(true) },
      });
      const res = { json: jest.fn() };
      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);
      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ blocked: true }));
    });

    // Achado crítico de auditoria (31/10/2026) — "findByPhone global permite correlação de PII
    // entre restaurantes": cliente existe (achado por `findByPhone`, busca GLOBAL), mas nunca
    // pediu neste restaurante nem foi cadastrado manualmente aqui — nunca revela nome/telefone.
    it('cliente existe globalmente mas nunca pediu/foi cadastrado neste restaurante: nunca revela o nome (trata como não encontrado)', async () => {
      const { routes, orderRepository } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ id: 'c-outro', name: 'Fulano de Outro Restaurante', phone: '5511999999999' }),
        },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, { customer: null, addresses: [], blocked: false });
    });

    it('cliente já pediu neste restaurante: revela nome e endereços normalmente', async () => {
      const { routes, orderRepository } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Maria', phone: '5511999999999' }),
        },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([{ id: 'o-1' }]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: { id: 'c-1', name: 'Maria', phone: '5511999999999' } }));
    });

    it('cliente foi cadastrado manualmente por este restaurante (sem pedido ainda): revela o nome', async () => {
      const { routes } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Maria', phone: '5511999999999', createdByRestaurantId: 'r-1' }),
        },
      });
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: { id: 'c-1', name: 'Maria', phone: '5511999999999' } }));
    });

    // T019 (specs/0174) — pré-requisito pra UI filtrar a lista de pagamento pelo cliente
    // (interseção com `restaurant.acceptedPaymentMethods`, mesma regra do finalize).
    it('devolve allowedPaymentMethods do cliente, quando configurado', async () => {
      const { routes } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({
            id: 'c-1',
            name: 'Maria',
            phone: '5511999999999',
            createdByRestaurantId: 'r-1',
            allowedPaymentMethods: ['cash', 'pix'],
          }),
        },
      });
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(
        200,
        expect.objectContaining({ customer: expect.objectContaining({ allowedPaymentMethods: ['cash', 'pix'] }) }),
      );
    });
  });

  // specs/0361 REQ-13 — vincular (digitar o telefone no cadastro rápido) não dá acesso aos dados do cadastro.
  describe('specs/0361 REQ-13 — busca por telefone de cliente só vinculado', () => {
    const linkedCustomer = {
      id: 'c-app',
      name: 'Nome Real do App',
      phone: '5511999999999',
      linkedRestaurantIds: ['r-1'],
      linkedRestaurantNames: { 'r-1': 'Nome digitado aqui' },
    };

    it('GET: devolve o nome que a loja digitou e nenhum endereço do cadastro', async () => {
      const { routes, orderRepository, addressRepository } = buildController({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(linkedCustomer) },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: expect.objectContaining({ id: 'c-app', name: 'Nome digitado aqui' }), addresses: [] }));
      expect(JSON.stringify(res.json.mock.calls[0][1])).not.toContain('Nome Real do App');
      expect(addressRepository.listByCustomer).not.toHaveBeenCalled();
    });

    it('POST (cadastro rápido de novo): devolve o nome digitado antes, nunca o do cadastro', async () => {
      const { routes, orderRepository } = buildController({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(linkedCustomer) },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      const res = { json: jest.fn() };

      await runOperatorChain(
        routes['POST /restaurants/me/operator-drafts/customers'],
        { ...baseReq, body: { name: 'Outro nome', phone: '5511999999999' } },
        res,
      );

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ id: 'c-app', name: 'Nome digitado aqui' }));
    });

    it('GET: cliente só vinculado que depois pediu aqui volta a mostrar o nome e os endereços do cadastro', async () => {
      const { routes, orderRepository, addressRepository } = buildController({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(linkedCustomer) },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([{ id: 'o-1' }]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: expect.objectContaining({ name: 'Nome Real do App' }) }));
      expect(addressRepository.listByCustomer).toHaveBeenCalledWith('c-app');
    });
  });

  describe('specs/0361 REQ-13 — venda lançada pela loja não libera os dados do cadastro', () => {
    const otherStoreCustomer = { id: 'c-outra', name: 'Nome Real', phone: '5511999999999', createdByRestaurantId: 'r-outra', linkedRestaurantNames: { 'r-1': 'Ana' } };

    it('GET: só com venda no PDV aqui, mostra o nome digitado e nenhum endereço', async () => {
      const { routes, orderRepository, addressRepository } = buildController({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(otherStoreCustomer) },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([{ id: 'o-1', source: 'operador-web', operatorId: 'op-1', orderType: 'delivery' }]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: expect.objectContaining({ name: 'Ana' }), addresses: [] }));
      expect(addressRepository.listByCustomer).not.toHaveBeenCalled();
    });

    it('GET: com pedido feito pelo próprio cliente no app, mostra o nome e os endereços do cadastro', async () => {
      const { routes, orderRepository, addressRepository } = buildController({
        customerRepository: { findByPhone: jest.fn().mockResolvedValue(otherStoreCustomer) },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([{ id: 'o-app', orderType: 'delivery' }]);
      const res = { json: jest.fn() };

      await runOperatorChain(routes['GET /restaurants/me/operator-drafts/customers'], { ...baseReq, query: { phone: '5511999999999' } }, res);

      expect(res.json).toHaveBeenCalledWith(200, expect.objectContaining({ customer: expect.objectContaining({ name: 'Nome Real' }) }));
      expect(addressRepository.listByCustomer).toHaveBeenCalledWith('c-outra');
    });
  });

  describe('POST .../operator-drafts/customers (cadastro rápido)', () => {
    it('telefone desconhecido: cria um cliente avulso novo', async () => {
      const { routes, customerRepository } = buildController();
      const res = { json: jest.fn() };

      await runOperatorChain(
        routes['POST /restaurants/me/operator-drafts/customers'],
        { ...baseReq, body: { name: 'Ana', phone: '5511999999999' } },
        res,
      );

      expect(customerRepository.createStandalone).toHaveBeenCalledWith('Ana', '5511999999999', 'r-1');
      expect(res.json).toHaveBeenCalledWith(201, { id: 'c-1', name: 'Cliente', phone: '5511999999999' });
    });

    it('telefone já tem relação com este restaurante: reaproveita o cliente existente', async () => {
      const { routes, orderRepository } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Ana', phone: '5511999999999', createdByRestaurantId: 'r-1' }),
        },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      const res = { json: jest.fn() };

      await runOperatorChain(
        routes['POST /restaurants/me/operator-drafts/customers'],
        { ...baseReq, body: { name: 'Nome digitado agora', phone: '5511999999999' } },
        res,
      );

      expect(res.json).toHaveBeenCalledWith(200, { id: 'c-1', name: 'Ana', phone: '5511999999999' });
    });

    // Achado crítico de auditoria (31/10/2026) — mesmo raciocínio do GET acima: telefone já
    // existe globalmente (outro restaurante/app), mas nunca teve relação com ESTE restaurante —
    // nunca devolve o nome real de outro contexto, só o que o operador digitou agora.
    it('telefone existe globalmente mas sem relação com este restaurante: estabelece a relação agora e devolve o nome digitado pelo operador, nunca o de outro contexto', async () => {
      const { routes, customerRepository, orderRepository } = buildController({
        customerRepository: {
          findByPhone: jest.fn().mockResolvedValue({ id: 'c-outro', name: 'Fulano de Outro Restaurante', phone: '5511999999999' }),
          createByRestaurant: jest.fn().mockResolvedValue({ id: 'c-outro', name: 'Fulano de Outro Restaurante', phone: '5511999999999', createdByRestaurantId: 'r-1' }),
        },
      });
      orderRepository.findManyByCustomerAndRestaurant = jest.fn().mockResolvedValue([]);
      const res = { json: jest.fn() };

      await runOperatorChain(
        routes['POST /restaurants/me/operator-drafts/customers'],
        { ...baseReq, body: { name: 'Nome digitado agora', phone: '5511999999999' } },
        res,
      );

      expect(customerRepository.createByRestaurant).toHaveBeenCalledWith('r-1', 'Nome digitado agora', '5511999999999');
      expect(res.json).toHaveBeenCalledWith(200, { id: 'c-outro', name: 'Nome digitado agora', phone: '5511999999999' });
    });
  });
});
