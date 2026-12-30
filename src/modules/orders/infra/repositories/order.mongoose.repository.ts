import { randomBytes } from 'crypto';

import { INinetyNineFoodDeliveryAddress, IOrder, IOrderEntregaDelivery, IOrderFiscal, IOrderItem, IOrderIFoodDispute, IOrderLalamoveDelivery, IOrderUberDelivery, ISalesSummary, OrderStatus, OrderType, PaymentMethod } from '../../domain/entities/order.entity';
import { IOrderRepository, NewOrderInput } from '../../domain/repositories/order.repository.interface';
import { withFiscalRejectionHistory } from '../../domain/fiscal-rejection-history';
import { OrderCounterModel } from '../models/order-counter.mongoose.model';
import { OrderModel } from '../models/order.mongoose.model';
import { PaymentModel } from '../models/payment.mongoose.model';
import { initialPaymentStatus } from '../../domain/marketplace-order';

interface OrderLeanDocument {
  _id: string;
  orderNumber: number;
  trackingToken: string;
  idempotencyKey?: string;
  customerId: string;
  restaurantId: string;
  items: IOrderItem[];
  orderType: OrderType;
  source?: 'totem' | 'operador-web' | 'operador-extensao' | 'ifood' | 'comanda' | '99food' | 'keeta' | 'rappi';
  ninetyNineFoodOrderId?: string;
  ninetyNineFoodDeliveryAddress?: INinetyNineFoodDeliveryAddress;
  keetaOrderViewId?: string;
  rappiOrderId?: string;
  rappiStoreId?: string;
  rappiReadyNotifiedAt?: string;
  operatorId?: string;
  deliveryAddress?: string;
  deliveryMotoboy?: { id: string; name: string };
  tableId?: string;
  tableName?: string;
  comandaNumber?: number;
  comandaTable?: string;
  tableWaiter?: IOrder['tableWaiter'];
  serviceChargePercent?: number;
  serviceChargeAmount?: number;
  coverCharge?: number;
  tableAdjustment?: IOrder['tableAdjustment'];
  tablePeopleCount?: number;
  tablePayments?: IOrder['tablePayments'];
  tableClosedAt?: string;
  kitchenReadyAt?: string;
  scheduledFor?: Date;
  printReleaseAt?: Date;
  kitchenReleaseAt?: Date;
  tableCloseClientRequestId?: string;
  tableMergedIntoOrderId?: string;
  notes?: string;
  status: IOrder['status'];
  statusHistory: { status: IOrder['status']; changedAt: Date; changedBy?: string; reason?: string }[];
  subtotal: number;
  deliveryFee: number;
  discount: number;
  total: number;
  couponCode?: string;
  cashbackUsed?: number;
  paymentMethod: PaymentMethod;
  cashChangeFor?: number;
  createdAt: Date;
  estimatedDeliveryAt?: Date;
  autoPrintStatus?: 'printed';
  cancelNoticePrintStatus?: 'printed';
  fiscal?: IOrderFiscal;
  uberDelivery?: IOrderUberDelivery;
  entregaDelivery?: IOrderEntregaDelivery;
  lalamoveDelivery?: IOrderLalamoveDelivery;
  ifoodDeliveredBy?: string;
  ifoodDispute?: IOrderIFoodDispute;
}

function toEntity(doc: OrderLeanDocument): IOrder {
  return {
    id: doc._id,
    orderNumber: doc.orderNumber,
    trackingToken: doc.trackingToken,
    idempotencyKey: doc.idempotencyKey,
    customerId: doc.customerId,
    restaurantId: doc.restaurantId,
    items: doc.items ?? [],
    orderType: doc.orderType,
    source: doc.source,
    ninetyNineFoodOrderId: doc.ninetyNineFoodOrderId,
    ninetyNineFoodDeliveryAddress: doc.ninetyNineFoodDeliveryAddress,
    keetaOrderViewId: doc.keetaOrderViewId,
    rappiOrderId: doc.rappiOrderId,
    rappiStoreId: doc.rappiStoreId,
    rappiReadyNotifiedAt: doc.rappiReadyNotifiedAt,
    operatorId: doc.operatorId,
    deliveryAddress: doc.deliveryAddress,
    deliveryMotoboy: doc.deliveryMotoboy,
    tableId: doc.tableId,
    tableName: doc.tableName,
    ...(doc.comandaNumber !== undefined && doc.comandaNumber !== null ? { comandaNumber: doc.comandaNumber } : {}),
    ...(doc.comandaTable ? { comandaTable: doc.comandaTable } : {}),
    tableWaiter: doc.tableWaiter,
    serviceChargePercent: doc.serviceChargePercent,
    serviceChargeAmount: doc.serviceChargeAmount,
    coverCharge: doc.coverCharge,
    tableAdjustment: doc.tableAdjustment,
    tablePeopleCount: doc.tablePeopleCount,
    tablePayments: doc.tablePayments ?? [],
    tableClosedAt: doc.tableClosedAt,
    kitchenReadyAt: doc.kitchenReadyAt,
    scheduledFor: doc.scheduledFor?.toISOString(),
    printReleaseAt: doc.printReleaseAt?.toISOString(),
    kitchenReleaseAt: doc.kitchenReleaseAt?.toISOString(),
    tableCloseClientRequestId: doc.tableCloseClientRequestId,
    tableMergedIntoOrderId: doc.tableMergedIntoOrderId,
    notes: doc.notes,
    status: doc.status,
    statusHistory: (doc.statusHistory ?? []).map((entry) => ({
      status: entry.status,
      changedAt: entry.changedAt.toISOString(),
      changedBy: entry.changedBy,
      reason: entry.reason,
    })),
    subtotal: doc.subtotal,
    deliveryFee: doc.deliveryFee,
    discount: doc.discount,
    total: doc.total,
    couponCode: doc.couponCode,
    cashbackUsed: doc.cashbackUsed,
    paymentMethod: doc.paymentMethod,
    cashChangeFor: doc.cashChangeFor,
    createdAt: doc.createdAt.toISOString(),
    estimatedDeliveryAt: doc.estimatedDeliveryAt?.toISOString(),
    autoPrintStatus: doc.autoPrintStatus,
    cancelNoticePrintStatus: doc.cancelNoticePrintStatus,
    fiscal: doc.fiscal,
    uberDelivery: doc.uberDelivery,
    entregaDelivery: doc.entregaDelivery,
    lalamoveDelivery: doc.lalamoveDelivery,
    ifoodDeliveredBy: doc.ifoodDeliveredBy,
    ifoodDispute: doc.ifoodDispute,
  };
}

/**
 * Pedido que conta no faturamento do mês (faixa de cobrança, card "Faturamento do mês", painel da
 * plataforma, fechamento mensal): entregue, OU já pago antes da entrega (Pix / cartão online do
 * app — mesma regra de `isPaidBeforeDelivery` e do caixa, specs/0213/0234) a partir da
 * confirmação. Pedido de mesa segue só por "entregue" (fechamento da comanda); cancelado nunca entra.
 */
const BILLABLE_ORDER_FILTER = {
  $or: [
    { status: 'entregue' },
    {
      status: { $in: ['confirmado', 'emPreparo', 'saiuParaEntrega'] },
      orderType: { $ne: 'table' },
      $or: [{ paymentMethod: 'pix' }, { paymentMethod: 'creditCardOnline', source: { $in: [null] } }],
    },
  ],
};

export class OrderMongooseRepository implements IOrderRepository {
  async create(input: NewOrderInput): Promise<IOrder> {
    const orderNumber = await this.nextOrderNumber(input.restaurantId);
    const trackingToken = randomBytes(18).toString('hex');
    const now = new Date();

    const doc = await OrderModel.create({
      _id: input.id,
      orderNumber,
      trackingToken,
      idempotencyKey: input.idempotencyKey,
      customerId: input.customerId,
      restaurantId: input.restaurantId,
      items: input.items,
      orderType: input.orderType,
      source: input.source,
      ninetyNineFoodOrderId: input.ninetyNineFoodOrderId,
      ifoodDeliveredBy: input.ifoodDeliveredBy,
      ninetyNineFoodDeliveryAddress: input.ninetyNineFoodDeliveryAddress,
      keetaOrderViewId: input.keetaOrderViewId,
      rappiOrderId: input.rappiOrderId,
      rappiStoreId: input.rappiStoreId,
      operatorId: input.operatorId,
      deliveryAddress: input.deliveryAddress,
      notes: input.notes,
      status: input.initialStatus ?? 'aguardandoConfirmacao',
      statusHistory: [{ status: input.initialStatus ?? 'aguardandoConfirmacao', changedAt: now, changedBy: undefined }],
      subtotal: input.subtotal,
      deliveryFee: input.deliveryFee,
      discount: input.discount,
      total: input.total,
      couponCode: input.couponCode,
      cashbackUsed: input.cashbackUsed,
      paymentMethod: input.paymentMethod,
      cashChangeFor: input.cashChangeFor,
      scheduledFor: input.scheduledFor,
      tableId: input.tableId,
      tableName: input.tableName,
      comandaNumber: input.comandaNumber,
      tableWaiter: input.tableWaiter,
      serviceChargePercent: input.serviceChargePercent,
      serviceChargeAmount: input.serviceChargeAmount,
      coverCharge: input.coverCharge,
      tableAdjustment: input.tableAdjustment,
      tablePeopleCount: input.tablePeopleCount,
      tablePayments: input.tablePayments ?? [],
      tableClosedAt: input.tableClosedAt,
    });

    // docs/architecture/data-model.md §Payment — registro separado, usado por
    // specs/0008-acompanhamento-vendas mais adiante; não retornado nesta resposta (o cliente não
    // precisa dele de volta, só o BFF/retaguarda).
    if (input.orderType !== 'table' || input.trackPayment) {
      await PaymentModel.create({
        orderId: doc.id,
        method: input.paymentMethod,
        cardBrand: input.cardBrand,
        // specs/0090 T016 — pedido de marketplace (iFood/99Food/Keeta) já chega pago pela plataforma.
        status: initialPaymentStatus(input),
        amount: input.total,
      });
    }

    return toEntity(doc.toObject() as OrderLeanDocument);
  }

  private async nextOrderNumber(restaurantId: string): Promise<number> {
    const counter = await OrderCounterModel.findByIdAndUpdate(
      restaurantId,
      { $inc: { seq: 1 } },
      { upsert: true, new: true },
    );
    return counter!.seq;
  }

  /** REQ-1 (`specs/0006-acompanhamento-pedido`) — mais recente primeiro. */
  async findManyByCustomer(customerId: string): Promise<IOrder[]> {
    const docs = await OrderModel.find({ customerId }).sort({ createdAt: -1 }).lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  /**
   * specs/0016-clientes-retaguarda REQ-3 — mesmo filtro de `findManyByCustomer`, com
   * `restaurantId` adicional pra nunca vazar pedidos do mesmo cliente feitos em outro
   * restaurante; mais recente primeiro.
   */
  async findManyByCustomerAndRestaurant(customerId: string, restaurantId: string): Promise<IOrder[]> {
    const docs = await OrderModel.find({ customerId, restaurantId }).sort({ createdAt: -1 }).lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<IOrder | null> {
    const doc = await OrderModel.findById(id).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findSourcesByIds(restaurantId: string, ids: string[]): Promise<Array<Pick<IOrder, 'id' | 'source'>>> {
    if (ids.length === 0) return [];
    const docs = await OrderModel.find({ _id: { $in: ids }, restaurantId }).select({ source: 1 })
      .lean<Array<{ _id: string; source?: IOrder['source'] }>>();
    return docs.map((doc) => ({ id: doc._id, source: doc.source }));
  }

  async findByIdempotencyKey(restaurantId: string, customerId: string, idempotencyKey: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ restaurantId, customerId, idempotencyKey }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findByTrackingToken(token: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ trackingToken: token }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async updateStatus(id: string, status: OrderStatus, changedBy?: string, reason?: string): Promise<IOrder> {
    const doc = await OrderModel.findByIdAndUpdate(
      id,
      { $set: { status }, $push: { statusHistory: { status, changedAt: new Date(), changedBy, reason } } },
      { new: true },
    ).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async transitionStatus(id: string, from: OrderStatus, to: OrderStatus, changedBy?: string, reason?: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOneAndUpdate(
      { _id: id, status: from },
      { $set: { status: to }, $push: { statusHistory: { status: to, changedAt: new Date(), changedBy, reason } } },
      { new: true },
    ).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async assignDeliveryMotoboy(id: string, motoboy?: { id: string; name: string }): Promise<IOrder> {
    const update = motoboy ? { $set: { deliveryMotoboy: motoboy } } : { $unset: { deliveryMotoboy: 1 } };
    const doc = await OrderModel.findByIdAndUpdate(id, update, { new: true }).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async updateFiscal(id: string, fiscal: IOrderFiscal): Promise<IOrder> {
    // specs/0249 REQ-77 — preserva (e acrescenta) o histórico de rejeições, que a substituição inteira apagaria.
    const current = await OrderModel.findById(id).select('fiscal').lean<{ fiscal?: IOrderFiscal }>();
    const nextFiscal = withFiscalRejectionHistory(current?.fiscal, fiscal, new Date());
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: { fiscal: nextFiscal } }, { new: true }).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async updateIFoodDispute(id: string, ifoodDispute: IOrderIFoodDispute): Promise<IOrder | null> {
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: { ifoodDispute } }, { new: true }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async updateUberDelivery(id: string, uberDelivery: IOrderUberDelivery): Promise<IOrder> {
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: { uberDelivery } }, { new: true }).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async findByUberDeliveryId(restaurantId: string, deliveryId: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ restaurantId, 'uberDelivery.deliveryId': deliveryId }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0130-integracao-99-entrega — mesmo molde de `updateUberDelivery`/`findByUberDeliveryId`
  // acima.
  async updateEntregaDelivery(id: string, entregaDelivery: IOrderEntregaDelivery): Promise<IOrder> {
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: { entregaDelivery } }, { new: true }).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async findByNinetyNineFoodOrderId(orderId: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ ninetyNineFoodOrderId: orderId }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0212-integracao-keeta — mesmo molde de `findByNinetyNineFoodOrderId` acima.
  async findByKeetaOrderViewId(orderViewId: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ keetaOrderViewId: orderViewId }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0307-integracao-lalamove — mesmo molde de `updateUberDelivery`/`findByUberDeliveryId`.
  async updateLalamoveDelivery(id: string, lalamoveDelivery: IOrderLalamoveDelivery): Promise<IOrder> {
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: { lalamoveDelivery } }, { new: true }).lean<OrderLeanDocument>();
    return toEntity(doc as OrderLeanDocument);
  }

  async findByLalamoveOrderId(restaurantId: string, lalamoveOrderId: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({
      restaurantId,
      $or: [{ 'lalamoveDelivery.orderId': lalamoveOrderId }, { 'lalamoveDelivery.previousOrderIds': lalamoveOrderId }],
    }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0308-integracao-rappi — mesmo molde de `findByKeetaOrderViewId`.
  async findByRappiOrderId(rappiOrderId: string): Promise<IOrder | null> {
    const doc = await OrderModel.findOne({ rappiOrderId }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async markRappiReadyNotified(id: string): Promise<boolean> {
    const result = await OrderModel.updateOne(
      { _id: id, rappiReadyNotifiedAt: { $exists: false } },
      { $set: { rappiReadyNotifiedAt: new Date().toISOString() } },
    );
    return result.modifiedCount === 1;
  }

  async findActiveTableOrder(restaurantId: string, tableId?: string): Promise<IOrder | null> {
    const tableFilter = tableId ? { tableId } : { tableId: { $exists: false } };
    const doc = await OrderModel.findOne({ restaurantId, orderType: 'table', status: { $nin: ['entregue', 'cancelado'] }, ...tableFilter })
      .sort({ createdAt: -1 })
      .lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findClosedTableOrders(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      orderType: 'table',
      status: 'entregue',
      tableMergedIntoOrderId: { $exists: false },
      tableClosedAt: { $gte: from.toISOString(), $lt: to.toISOString() },
    })
      .sort({ tableClosedAt: -1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findCancelledTableOrders(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      orderType: 'table',
      status: 'cancelado',
      tableMergedIntoOrderId: { $exists: false },
      statusHistory: { $elemMatch: { status: 'cancelado', changedAt: { $gte: from, $lt: to } } },
    })
      .sort({ createdAt: -1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async updateTableOrder(id: string, restaurantId: string, patch: Partial<IOrder>): Promise<IOrder | null> {
    const doc = await OrderModel.findOneAndUpdate(
      { _id: id, restaurantId, orderType: 'table', status: { $nin: ['entregue', 'cancelado'] } },
      { $set: patch },
      { new: true },
    ).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0249 S29 — diferente de `updateTableOrder`, casa também pedido de mesa já fechado (`entregue`): o dono corrige
  // o garçom depois do fechamento e o repasse (calculado na hora a partir de `tableWaiter`) já sai com a atribuição nova.
  async setTableWaiter(id: string, restaurantId: string, waiter: { id: string; name: string }): Promise<IOrder | null> {
    const doc = await OrderModel.findOneAndUpdate(
      { _id: id, restaurantId, orderType: 'table', status: { $ne: 'cancelado' } },
      { $set: { tableWaiter: waiter } },
      { new: true },
    ).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async addTablePayment(id: string, restaurantId: string, payment: NonNullable<IOrder['tablePayments']>[number]): Promise<IOrder | null> {
    const doc = await OrderModel.findOneAndUpdate(
      { _id: id, restaurantId, orderType: 'table', status: { $nin: ['entregue', 'cancelado'] } },
      { $push: { tablePayments: payment } },
      { new: true },
    ).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  /**
   * Achado crítico da auditoria pré-produção (31/10/2026) — "fechar comanda ... idempotência
   * certa desde o início": pagamentos + `tableClosedAt` + `status: 'entregue'` + histórico, TUDO
   * num único `findOneAndUpdate` atômico (o filtro `status: $nin [...]` só casa pro primeiro a
   * chegar) — nunca a sequência de escritas separadas que deixava uma janela entre "pagamento
   * aplicado" e "status fechado" onde uma segunda chamada concorrente podia duplicar.
   */
  async closeTableOrder(
    id: string,
    restaurantId: string,
    input: { payments: NonNullable<IOrder['tablePayments']>; closedAt: string; clientRequestId: string; changedBy: string },
  ): Promise<IOrder | null> {
    const doc = await OrderModel.findOneAndUpdate(
      { _id: id, restaurantId, orderType: 'table', status: { $nin: ['entregue', 'cancelado'] } },
      {
        $push: {
          ...(input.payments.length > 0 ? { tablePayments: { $each: input.payments } } : {}),
          statusHistory: { status: 'entregue', changedAt: new Date(), changedBy: input.changedBy },
        },
        $set: { status: 'entregue', tableClosedAt: input.closedAt, tableCloseClientRequestId: input.clientRequestId },
      },
      { new: true },
    ).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  /**
   * specs/0008-acompanhamento-vendas REQ-1 — mais antigo primeiro (fila de atendimento).
   * `$nin` exclui `entregue`/`cancelado`, que já saíram do fluxo de acompanhamento ativo.
   */
  async findLastDeliveredAt(restaurantId: string): Promise<Date | null> {
    const doc = await OrderModel.findOne({ restaurantId, status: 'entregue' }, { createdAt: 1 }).sort({ createdAt: -1 }).lean<{ createdAt: Date }>();
    return doc ? doc.createdAt : null;
  }

  // Achado crítico de auditoria pré-produção (31/10/2026) — "painel da plataforma: 1 query
  // completa por restaurante + soma em JS": agregação ÚNICA pra TODOS os restaurantes, em vez
  // de `findBillableByRestaurantBetween` chamada uma vez por restaurante só pra somar `total`
  // em JS (`PlatformController.buildRow`/`buildRows`). `$round` arredonda cada pedido pra
  // centavos ANTES do `$sum` — mesmo papel de `Math.round` por pedido em `sumRevenueCents`
  // (`billing.ts`), nunca soma os `total` crus e arredonda só no final.
  async getMonthlyRevenueCentsByRestaurant(start: Date, end: Date): Promise<Map<string, number>> {
    const results = await OrderModel.aggregate<{ _id: string; revenueCents: number }>([
      { $match: { ...BILLABLE_ORDER_FILTER, createdAt: { $gte: start, $lt: end } } },
      { $group: { _id: '$restaurantId', revenueCents: { $sum: { $round: [{ $multiply: ['$total', 100] }, 0] } } } },
    ]);
    return new Map(results.map((result) => [result._id, result.revenueCents]));
  }

  // Mesmo raciocínio de `getMonthlyRevenueCentsByRestaurant` acima — `findLastDeliveredAt`
  // chamada uma vez por restaurante, agora numa única agregação pra todos.
  async getLastDeliveredAtByRestaurant(): Promise<Map<string, Date>> {
    const results = await OrderModel.aggregate<{ _id: string; lastDeliveredAt: Date }>([
      { $match: { status: 'entregue' } },
      { $group: { _id: '$restaurantId', lastDeliveredAt: { $max: '$createdAt' } } },
    ]);
    return new Map(results.map((result) => [result._id, result.lastDeliveredAt]));
  }

  async findBillableByRestaurantBetween(restaurantId: string, start: Date, end: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({ restaurantId, ...BILLABLE_ORDER_FILTER, createdAt: { $gte: start, $lt: end } })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findDeliveredByRestaurantCompletedBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      orderType: 'delivery',
      status: 'entregue',
      statusHistory: { $elemMatch: { status: 'entregue', changedAt: { $gte: from, $lt: to } } },
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findActiveByRestaurant(restaurantId: string): Promise<IOrder[]> {
    const docs = await OrderModel.find({ restaurantId, status: { $nin: ['entregue', 'cancelado'] } })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async setScheduledRelease(id: string, release: { printReleaseAt: Date; kitchenReleaseAt: Date }): Promise<IOrder | null> {
    const doc = await OrderModel.findByIdAndUpdate(id, { $set: release }, { new: true }).lean<OrderLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async countPendingScheduled(restaurantId: string): Promise<number> {
    return OrderModel.countDocuments({ restaurantId, scheduledFor: { $type: 'date' }, status: { $nin: ['entregue', 'cancelado'] } });
  }

  async findScheduledBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({ restaurantId, scheduledFor: { $gte: from, $lt: to }, status: { $ne: 'cancelado' } })
      .sort({ scheduledFor: 1, orderNumber: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  // specs/0339 REQ-1 — vendas de balcão (mesa sem `tableId`) fechadas desde `closedSince` e ainda sem "Pronto".
  async findRecentClosedCounterOrders(restaurantId: string, closedSince: string): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      orderType: 'table',
      tableId: { $in: [null] },
      // specs/0379 REQ-31 — comanda não é balcão (o KDS do balcão não a lista).
      comandaNumber: { $in: [null] },
      status: 'entregue',
      tableClosedAt: { $gte: closedSince },
      kitchenReadyAt: { $in: [null] },
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  // specs/0339 REQ-2 — idempotente: só grava a primeira vez.
  async markKitchenReady(id: string, restaurantId: string, readyAt: string): Promise<void> {
    await OrderModel.updateOne({ _id: id, restaurantId, kitchenReadyAt: { $in: [null] } }, { $set: { kitchenReadyAt: readyAt } });
  }

  async findDistinctMotoboyIdsByStatus(restaurantId: string, status: OrderStatus): Promise<string[]> {
    return OrderModel.distinct('deliveryMotoboy.id', { restaurantId, status, 'deliveryMotoboy.id': { $ne: null } });
  }

  /**
   * specs/0164-impressao-automatica-so-confirmado REQ-1/REQ-2 (revisa specs/0143) — gatilho volta a
   * ser o pedido **confirmado**: só entra na fila quem tem `confirmado` no `statusHistory` e não
   * está cancelado. Pix não precisa de checagem à parte: o pedido Pix só chega a `confirmado`
   * depois do pagamento (confirmação manual do operador ou automática, specs/0151).
   */
  async findPendingAutoPrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]> {
    // specs/0164 REQ-3 (revisa specs/0156 REQ-1) — a janela de idade conta desde a CONFIRMAÇÃO, não
    // desde `createdAt`: senão um pedido confirmado manualmente depois da janela nunca imprimiria.
    const cutoff = new Date(Date.now() - maxAgeMinutes * 60_000);
    // Pedido explícito do usuário (17/11/2026) — mesa/balcão entra pelo mesmo mecanismo, mas com
    // janela de idade contada a partir de `tableClosedAt` (fechamento), nunca de `confirmado` —
    // mesa não passa por esse status e fica aberta por horas; contar da confirmação/criação faria
    // o ticket chegar "velho demais" e nunca ser impresso (achado real, mesma armadilha que
    // `findPendingFiscalPrint` já evita com `fiscal.emittedAt`).
    const docs = await OrderModel.find({
      restaurantId,
      autoPrintStatus: { $ne: 'printed' },
      $or: [
        {
          orderType: { $in: ['delivery', 'pickup'] },
          status: { $ne: 'cancelado' },
          statusHistory: { $elemMatch: { status: 'confirmado', changedAt: { $gte: cutoff } } },
          // specs/0360 REQ-22 — agendado com liberação gravada segue a regra abaixo, não a da confirmação.
          printReleaseAt: { $in: [null] },
        },
        // specs/0360 REQ-22 — agendado: imprime a partir da liberação ("ou quando a impressora ligar", por isso a janela
        // é de um dia e não `maxAgeMinutes`), enquanto o pedido não saiu nem foi concluído.
        {
          orderType: { $in: ['delivery', 'pickup'] },
          status: { $in: ['confirmado', 'emPreparo'] },
          printReleaseAt: { $lte: new Date(), $gte: new Date(Date.now() - 24 * 60 * 60_000) },
        },
        {
          orderType: 'table',
          status: 'entregue',
          tableClosedAt: { $gte: cutoff.toISOString() },
        },
      ],
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  // specs/0139-impressao-automatica-bridge REQ-3 — idempotente (`updateOne` sem match não dá erro).
  async markAutoPrinted(id: string, restaurantId: string): Promise<void> {
    await OrderModel.updateOne({ _id: id, restaurantId }, { $set: { autoPrintStatus: 'printed' } });
  }

  // Pedido explícito do usuário (16/11/2026) — mesmo padrão de `findPendingAutoPrint`, pro cupom
  // fiscal: qualquer pedido com nota emitida e ainda não impressa, de qualquer orderType (mesa,
  // balcão, delivery, retirada todos emitem nota). Achado da revisão (16/11/2026) — faltava a
  // mesma janela de idade do ticket normal (`maxAgeMinutes`, desde `fiscal.emittedAt`): sem isso,
  // a bridge reconectando depois de ficar offline tentaria imprimir TODAS as notas represadas de
  // uma vez, exatamente o problema que a janela do ticket normal já existe pra evitar.
  async findPendingFiscalPrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]> {
    const cutoff = new Date(Date.now() - maxAgeMinutes * 60_000).toISOString();
    const docs = await OrderModel.find({
      restaurantId,
      'fiscal.status': 'emitido',
      'fiscal.emittedAt': { $gte: cutoff },
      fiscalPrintStatus: { $ne: 'printed' },
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  // Pedido explícito do usuário (16/11/2026) — idempotente, mesmo padrão de `markAutoPrinted`.
  async markFiscalPrinted(id: string, restaurantId: string): Promise<void> {
    await OrderModel.updateOne({ _id: id, restaurantId }, { $set: { fiscalPrintStatus: 'printed' } });
  }

  // specs/0249 S68 (REQ-68) — pedido que já saiu na impressora e foi cancelado depois, com o cancelamento dentro da
  // mesma janela de idade das outras filas (bridge que volta depois de horas offline não imprime avisos velhos).
  // Cancelado antes de imprimir nunca entra: `autoPrintStatus` continua ausente.
  async findPendingCancelNoticePrint(restaurantId: string, maxAgeMinutes: number): Promise<IOrder[]> {
    const cutoff = new Date(Date.now() - maxAgeMinutes * 60_000);
    const docs = await OrderModel.find({
      restaurantId,
      status: 'cancelado',
      autoPrintStatus: 'printed',
      cancelNoticePrintStatus: { $ne: 'printed' },
      statusHistory: { $elemMatch: { status: 'cancelado', changedAt: { $gte: cutoff } } },
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  // specs/0249 S68 — idempotente, mesmo padrão de `markAutoPrinted`.
  async markCancelNoticePrinted(id: string, restaurantId: string): Promise<void> {
    await OrderModel.updateOne({ _id: id, restaurantId }, { $set: { cancelNoticePrintStatus: 'printed' } });
  }

  // Pedido explícito do usuário (16/11/2026) — ver docstring da interface.
  async resetFiscalPrintStatus(id: string): Promise<void> {
    await OrderModel.updateOne({ _id: id }, { $unset: { fiscalPrintStatus: 1 } });
  }

  // specs/0137-papeis-garcom-motoboy REQ-3.
  async findActiveByRestaurantAndMotoboy(restaurantId: string, motoboyId: string): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      status: { $nin: ['entregue', 'cancelado'] },
      'deliveryMotoboy.id': motoboyId,
    })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findByRestaurantBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({ restaurantId, createdAt: { $gte: from, $lt: to } })
      .sort({ createdAt: 1 })
      .lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  /** REQ-4 — `totalRevenue` conta só pedidos `entregue` (receita realizada). */
  async getSalesSummary(restaurantId: string, periodStart: Date, periodEnd: Date): Promise<ISalesSummary> {
    const [result] = await OrderModel.aggregate<{
      totalOrders: number;
      totalRevenue: number;
      tableRevenue: number;
      cancelledOrders: number;
    }>([
      { $match: { restaurantId, createdAt: { $gte: periodStart, $lte: periodEnd } } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: { $cond: [{ $eq: ['$status', 'entregue'] }, '$total', 0] } },
          tableRevenue: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'entregue'] }, { $eq: ['$orderType', 'table'] }] }, '$total', 0] } },
          cancelledOrders: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'cancelado'] }, { $eq: [{ $ifNull: ['$tableMergedIntoOrderId', null] }, null] }] }, 1, 0] } },
        },
      },
    ]);

    return {
      restaurantId,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      totalOrders: result?.totalOrders ?? 0,
      totalRevenue: result?.totalRevenue ?? 0,
      tableRevenue: result?.tableRevenue ?? 0,
      cancelledOrders: result?.cancelledOrders ?? 0,
    };
  }

  async getTableSalesBetween(restaurantId: string, from: Date, to: Date): Promise<number> {
    const [result] = await OrderModel.aggregate<{ total: number }>([
      { $match: {
        restaurantId,
        orderType: 'table',
        tableMergedIntoOrderId: { $exists: false },
        'tablePayments.paidAt': { $gte: from.toISOString(), $lt: to.toISOString() },
      } },
      { $unwind: '$tablePayments' },
      { $match: { 'tablePayments.paidAt': { $gte: from.toISOString(), $lt: to.toISOString() } } },
      { $group: { _id: null, total: { $sum: '$tablePayments.amount' } } },
    ]);
    return result?.total ?? 0;
  }

  // (achado real, pedido explícito do usuário) — mesmo raciocínio de `getTableSalesBetween`
  // acima, espelhando o corte de `findReceivedSalesBetween` pro lado delivery/retirada: soma
  // `total` dos pedidos marcados "entregue" dentro do período (via `statusHistory`, não a data de
  // criação — um pedido criado antes mas entregue dentro da janela ainda conta).
  async getDeliverySalesBetween(restaurantId: string, from: Date, to: Date): Promise<number> {
    const [result] = await OrderModel.aggregate<{ total: number }>([
      { $match: {
        restaurantId,
        orderType: { $ne: 'table' },
        status: 'entregue',
        statusHistory: { $elemMatch: { status: 'entregue', changedAt: { $gte: from, $lt: to } } },
      } },
      { $group: { _id: null, total: { $sum: '$total' } } },
    ]);
    return result?.total ?? 0;
  }

  async findReceivedSalesBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const fromIso = from.toISOString();
    const toIso = to.toISOString();
    const docs = await OrderModel.find({
      restaurantId,
      tableMergedIntoOrderId: { $exists: false },
      $or: [
        {
          orderType: { $ne: 'table' },
          status: 'entregue',
          statusHistory: { $elemMatch: { status: 'entregue', changedAt: { $gte: from, $lt: to } } },
        },
        {
          orderType: 'table',
          'tablePayments.paidAt': { $gte: fromIso, $lt: toIso },
        },
      ],
    }).lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  /**
   * specs/0213-caixa-pix-na-confirmacao REQ-6/REQ-7 — mesmo padrão de `findReceivedSalesBetween`,
   * mas pro gatilho de caixa do Pix, que agora é "confirmado" (não "entregue"). NÃO exige que o
   * status atual seja `'confirmado'` — o pedido pode já ter avançado (`emPreparo`/
   * `saiuParaEntrega`/`entregue`) ou sido cancelado depois; quem consome decide o que fazer com
   * cada caso a partir do `status` atual devolvido.
   */
  async findPaidBeforeDeliverySalesBetween(restaurantId: string, from: Date, to: Date): Promise<IOrder[]> {
    const docs = await OrderModel.find({
      restaurantId,
      orderType: { $ne: 'table' },
      // specs/0234 — mesma regra de `isPaidBeforeDelivery`: Pix, ou cartão online do app (sem `source`).
      $or: [{ paymentMethod: 'pix' }, { paymentMethod: 'creditCardOnline', source: { $in: [null] } }],
      statusHistory: { $elemMatch: { status: 'confirmado', changedAt: { $gte: from, $lt: to } } },
    }).lean<OrderLeanDocument[]>();
    return docs.map(toEntity);
  }

  /** specs/0022-cupons-desconto REQ-6. */
  async countByCustomerAndCoupon(restaurantId: string, customerId: string, couponCode: string): Promise<number> {
    return OrderModel.countDocuments({ restaurantId, customerId, couponCode });
  }

  async countByProduct(restaurantId: string, productId: string): Promise<number> {
    return OrderModel.countDocuments({ restaurantId, 'items.productId': productId });
  }

  /**
   * specs/0028-destaques-vendidos-banners REQ-2 — soma `quantity` por `productId` só em pedidos
   * `entregue` (mesma regra de `totalRevenue` acima), do mais pro menos vendido.
   */
  async getBestSellingProductIds(restaurantId: string, limit: number): Promise<string[]> {
    const results = await OrderModel.aggregate<{ _id: string; totalQuantity: number }>([
      { $match: { restaurantId, status: 'entregue' } },
      { $unwind: '$items' },
      { $group: { _id: '$items.productId', totalQuantity: { $sum: '$items.quantity' } } },
      { $sort: { totalQuantity: -1 } },
      { $limit: limit },
    ]);

    return results.map((result) => result._id);
  }

  async hasDeliveredOrder(customerId: string, restaurantId: string): Promise<boolean> {
    const count = await OrderModel.countDocuments({ customerId, restaurantId, status: 'entregue' }).limit(1);
    return count > 0;
  }

  async hasAnyOrder(restaurantId: string): Promise<boolean> {
    return (await OrderModel.exists({ restaurantId })) !== null;
  }

  async findLastDeliveredOrderNumber(customerId: string, restaurantId: string): Promise<number | undefined> {
    const doc = await OrderModel.findOne({ customerId, restaurantId, status: 'entregue' })
      .sort({ createdAt: -1 })
      .select({ orderNumber: 1 })
      .lean<{ orderNumber?: number }>();
    return doc?.orderNumber;
  }

  async getPurchasedProductIds(customerId: string, restaurantId: string): Promise<string[]> {
    const results = await OrderModel.aggregate<{ _id: string }>([
      { $match: { customerId, restaurantId, status: 'entregue' } },
      { $unwind: '$items' },
      { $group: { _id: '$items.productId' } },
    ]);
    return results.map((result) => result._id);
  }
}
