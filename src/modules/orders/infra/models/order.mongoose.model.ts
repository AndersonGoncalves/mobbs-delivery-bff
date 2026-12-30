import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

// Recursivo (produto composto, mesmo motivo de `productAdditionalGroupSchema` em
// catalog/infra/models/product.mongoose.model.ts) — `nestedSelections` referencia o próprio
// schema, por isso é declarado com `.add()` depois.
const orderItemSelectionSchema = new Schema(
  {
    groupName: { type: String, required: true },
    optionName: { type: String, required: true },
    priceDelta: { type: Number, required: true },
    // specs/0047-ajustes-diversos-onboarding-estoque-pagamento REQ-16 — resolvido pelo BFF, nunca
    // aceito do cliente (ver comentário na entity).
    linkedProductId: { type: String },
    rawMaterialId: { type: String },
  },
  { _id: false },
);

orderItemSelectionSchema.add({
  nestedSelections: { type: [orderItemSelectionSchema], default: [] },
});

const orderItemSchema = new Schema(
  {
    id: { type: String, required: true },
    productId: { type: String, required: true },
    productName: { type: String, required: true },
    quantity: { type: Number, required: true },
    selections: { type: [orderItemSelectionSchema], default: [] },
    unitPrice: { type: Number, required: true },
    notes: { type: String },
    // specs/0379 REQ-12/D3/D8 — item vendido por peso (cópia do produto na venda).
    soldByWeight: { type: Boolean },
    unit: { type: String, enum: ['UN', 'KG', 'L', 'CX', 'PC', 'M'] },
    weighedKg: { type: Number },
    weightSource: { type: String, enum: ['scale', 'manual', 'label'] },
    stockReservations: {
      type: [{
        resourceType: { type: String, enum: ['product', 'rawMaterial'], required: true },
        resourceId: { type: String, required: true },
        unitsPerItem: { type: Number, required: true, min: 0.01 },
        quantity: { type: Number, required: true, min: 0.01 },
        operationId: { type: String, required: true },
      }],
      default: [],
    },
  },
  { _id: false },
);

const orderStatusHistorySchema = new Schema(
  {
    status: { type: String, required: true },
    changedAt: { type: Date, required: true },
    changedBy: { type: String },
    reason: { type: String },
  },
  { _id: false },
);

const tableAdjustmentSchema = new Schema(
  {
    type: { type: String, enum: ['discount', 'surcharge'], required: true },
    mode: { type: String, enum: ['fixed', 'percent'], required: true },
    value: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const tableOrderPaymentSchema = new Schema(
  {
    id: { type: String, required: true },
    method: { type: String, enum: ['creditCard', 'debitCard', 'pix', 'cash'], required: true },
    amount: { type: Number, required: true, min: 0.01 },
    paidAt: { type: String, required: true },
    paidBy: { type: String, required: true },
  },
  { _id: false },
);

const deliveryMotoboySchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
  },
  { _id: false },
);

const tableWaiterSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
  },
  { _id: false },
);

// specs/0091-integracao-fiscal-focusnfe (ver IOrderFiscal).
const orderFiscalSchema = new Schema(
  {
    status: { type: String, enum: ['pendente', 'emitido', 'rejeitado', 'cancelado'], required: true },
    ref: { type: String },
    documentUrl: { type: String },
    rejectedReason: { type: String },
    // specs/0249 REQ-77 — ver IOrderFiscal.rejections.
    rejections: { type: [new Schema({ reason: { type: String, required: true }, at: { type: String, required: true } }, { _id: false })], default: undefined },
    // String (ISO), não Date — mesmo padrão de `tableClosedAt` acima: evita conversão explícita
    // no `toEntity()` (`fiscal` é passado direto, sem mapear campo a campo).
    emittedAt: { type: String },
    // Pedido explícito do usuário (16/11/2026) — ver IOrderFiscal.accessKey/number/series/qrCode.
    accessKey: { type: String },
    number: { type: String },
    series: { type: String },
    qrCode: { type: String },
    // Pedido explícito do usuário (16/11/2026) — ver IOrderFiscal.protocol.
    protocol: { type: String },
    // Pedido explícito do usuário (16/11/2026) — ver IOrderFiscal.approxTaxAmount/emitter*.
    approxTaxAmount: { type: Number },
    approxTaxFederal: { type: Number },
    approxTaxState: { type: Number },
    approxTaxSource: { type: String },
    emitterName: { type: String },
    emitterCnpj: { type: String },
    emitterIe: { type: String },
    emitterPhone: { type: String },
    emitterAddress: {
      type: {
        street: { type: String },
        number: { type: String },
        neighborhood: { type: String },
        zipCode: { type: String },
        city: { type: String },
        state: { type: String },
      },
      default: undefined,
      _id: false,
    },
    // Pedido explícito do usuário (16/11/2026) — ver IOrderFiscal.consultaUrl/xmlUrl.
    consultaUrl: { type: String },
    xmlUrl: { type: String },
  },
  { _id: false },
);

// specs/0121-integracao-uber-entregas (ver IOrderUberDelivery).
// specs/0235 — negociação de cancelamento do iFood (`HANDSHAKE_DISPUTE`).
const orderIFoodDisputeSchema = new Schema(
  {
    disputeId: { type: String, required: true },
    action: { type: String },
    message: { type: String },
    expiresAt: { type: String },
    timeoutAction: { type: String },
    acceptReasons: { type: [String], default: undefined },
    status: { type: String, enum: ['pending', 'accepted', 'rejected', 'settled'], required: true },
    respondedAt: { type: String },
  },
  { _id: false },
);

const orderUberDeliverySchema = new Schema(
  {
    status: { type: String, enum: ['solicitado', 'aceito', 'coletado', 'a_caminho', 'entregue', 'cancelado'], required: true },
    deliveryId: { type: String },
    quoteId: { type: String },
    trackingUrl: { type: String },
  },
  { _id: false },
);

// specs/0307-integracao-lalamove (ver IOrderLalamoveDelivery).
const orderLalamoveDeliverySchema = new Schema(
  {
    status: { type: String, enum: ['solicitado', 'aceito', 'coletado', 'entregue', 'cancelado', 'sem_motorista'], required: true },
    orderId: { type: String, required: true },
    quotationId: { type: String },
    serviceType: { type: String },
    priceTotal: { type: String },
    currency: { type: String },
    distance: { type: String },
    shareLink: { type: String },
    driverId: { type: String },
    driver: { type: new Schema({ name: { type: String }, plateNumber: { type: String } }, { _id: false }), default: undefined },
    lastEventAt: { type: String },
    previousOrderIds: { type: [String], default: undefined },
    cancelReason: { type: String },
  },
  { _id: false },
);

// specs/0130-integracao-99-entrega (ver INinetyNineFoodDeliveryAddress).
const ninetyNineFoodDeliveryAddressSchema = new Schema(
  {
    street: { type: String, required: true },
    number: { type: String },
    complement: { type: String },
    neighborhood: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    country: { type: String, required: true },
    zipCode: { type: String, required: true },
    lat: { type: Number },
    lng: { type: Number },
  },
  { _id: false },
);

// specs/0130-integracao-99-entrega (ver IOrderEntregaDelivery).
const orderEntregaDeliverySchema = new Schema(
  {
    status: { type: String, enum: ['solicitado', 'aceito', 'a_caminho', 'entregue', 'cancelado'], required: true },
    entregaOrderId: { type: String },
    estimateId: { type: String },
    fee: { type: Number },
    trackingLink: { type: String },
    courierName: { type: String },
    courierPhone: { type: String },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    orderNumber: { type: Number, required: true },
    trackingToken: { type: String, required: true, unique: true },
    idempotencyKey: { type: String },
    customerId: { type: String, required: true },
    restaurantId: { type: String, required: true },
    items: { type: [orderItemSchema], default: [] },
    orderType: { type: String, enum: ['delivery', 'pickup', 'table'], required: true },
    // specs/0155-app-totem-autoatendimento REQ-14 — ausente = pedido do app cliente (default de
    // todo documento já existente antes desta spec).
    source: { type: String, enum: ['totem', 'operador-web', 'operador-extensao', 'ifood', 'comanda', '99food', 'keeta', 'rappi'] },
    // specs/0122-integracao-99food — id do pedido no sistema da 99Food (string, nunca number —
    // inteiro de 64 bits perderia precisão). Índice não-único — specs/0130 resolve o pedido a
    // partir disso no webhook deliveryStatus (findByNinetyNineFoodOrderId).
    ninetyNineFoodOrderId: { type: String, index: true },
    // specs/0130-integracao-99-entrega.
    ninetyNineFoodDeliveryAddress: { type: ninetyNineFoodDeliveryAddressSchema, default: undefined },
    // specs/0212-integracao-keeta — `orderViewId` do pedido na Keeta (string por precaução, a
    // doc pública não confirma se precisa de precisão de 64 bits como o 99Food). Índice
    // não-único, mesmo padrão de `ninetyNineFoodOrderId` — usado pra deduplicar reentregas do
    // webhook (`findByKeetaOrderViewId`).
    keetaOrderViewId: { type: String, index: true },
    // specs/0308-integracao-rappi — id do pedido na Rappi (dedupe webhook + polling) e Store ID
    // (a família nova da API exige o storeId no caminho). `rappiReadyNotifiedAt` garante uma única
    // chamada de `ready-for-pickup` por pedido (REQ-8).
    rappiOrderId: { type: String, index: true },
    rappiStoreId: { type: String },
    rappiReadyNotifiedAt: { type: String },
    // specs/0174-pdv-extensao-chrome-lateral REQ-22.
    operatorId: { type: String },
    deliveryAddress: { type: String },
    deliveryMotoboy: { type: deliveryMotoboySchema, default: undefined },
    tableId: { type: String },
    tableName: { type: String },
    // specs/0379 REQ-20/REQ-30 — comanda numerada do self-service e mesa opcional onde o cliente sentou.
    comandaNumber: { type: Number },
    comandaTable: { type: String },
    tableWaiter: { type: tableWaiterSchema, default: undefined },
    serviceChargePercent: { type: Number, min: 0, max: 100 },
    serviceChargeAmount: { type: Number, min: 0 },
    coverCharge: { type: Number, min: 0 },
    tableAdjustment: { type: tableAdjustmentSchema },
    tablePeopleCount: { type: Number, min: 1 },
    tablePayments: { type: [tableOrderPaymentSchema], default: [] },
    tableClosedAt: { type: String },
    // specs/0339 REQ-2 — ver IOrder.kitchenReadyAt.
    kitchenReadyAt: { type: String },
    // specs/0360 — ver IOrder.scheduledFor/printReleaseAt/kitchenReleaseAt.
    scheduledFor: { type: Date },
    printReleaseAt: { type: Date },
    kitchenReleaseAt: { type: Date },
    // Achado crítico da auditoria pré-produção (31/10/2026) — idempotência de "fechar comanda"
    // (ver `order.entity.ts`, `TableOrderService.closeOrder`).
    tableCloseClientRequestId: { type: String },
    tableMergedIntoOrderId: { type: String },
    notes: { type: String },
    status: {
      type: String,
      enum: ['aguardandoConfirmacao', 'confirmado', 'emPreparo', 'saiuParaEntrega', 'entregue', 'cancelado'],
      required: true,
      default: 'aguardandoConfirmacao',
    },
    statusHistory: { type: [orderStatusHistorySchema], default: [] },
    subtotal: { type: Number, required: true },
    deliveryFee: { type: Number, required: true },
    discount: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true },
    // specs/0022-cupons-desconto REQ-2/REQ-4 — código do cupom aplicado, se algum (ver `IOrder.couponCode`).
    couponCode: { type: String },
    // specs/0131-cashback-app REQ-4/REQ-5 (ver `IOrder.cashbackUsed`).
    cashbackUsed: { type: Number },
    paymentMethod: { type: String, enum: ['creditCard', 'creditCardOnline', 'debitCard', 'pix', 'cash'], required: true },
    // specs/0080-troco-pagamento-dinheiro-checkout REQ-2 (ver `IOrder.cashChangeFor`).
    cashChangeFor: { type: Number },
    estimatedDeliveryAt: { type: Date },
    // specs/0139-impressao-automatica-bridge REQ-3.
    autoPrintStatus: { type: String, enum: ['printed'] },
    // Pedido explícito do usuário (16/11/2026) — ver IOrder.fiscalPrintStatus.
    fiscalPrintStatus: { type: String, enum: ['printed'] },
    // specs/0249 S68 — ver IOrder.cancelNoticePrintStatus.
    cancelNoticePrintStatus: { type: String, enum: ['printed'] },
    // specs/0091-integracao-fiscal-focusnfe — ausente = sem integração fiscal/ainda não emitido.
    fiscal: { type: orderFiscalSchema, default: undefined },
    // specs/0121-integracao-uber-entregas — ausente = sem entrega via Uber Direct.
    uberDelivery: { type: orderUberDeliverySchema, default: undefined },
    // specs/0130-integracao-99-entrega.
    entregaDelivery: { type: orderEntregaDeliverySchema, default: undefined },
    // specs/0307-integracao-lalamove — ausente = sem entrega via Lalamove.
    lalamoveDelivery: { type: orderLalamoveDeliverySchema, default: undefined },
    // specs/0235 — quem entrega o pedido do iFood (`delivery.deliveredBy`) e negociação de cancelamento.
    ifoodDeliveredBy: { type: String },
    ifoodDispute: { type: orderIFoodDisputeSchema, default: undefined },
  },
  { _id: false, timestamps: { createdAt: true, updatedAt: false } },
);

orderSchema.index({ restaurantId: 1, orderNumber: 1 });
orderSchema.index(
  { restaurantId: 1, customerId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);
orderSchema.index({ customerId: 1 });
// specs/0022-cupons-desconto REQ-6 — suporta `countByCustomerAndCoupon` (limite de uso por cliente).
orderSchema.index({ restaurantId: 1, customerId: 1, couponCode: 1 });

// Achado crítico da auditoria pré-produção (31/10/2026) — `findActiveByRestaurant` (quadro de
// pedidos ativos no web, poll a cada 15s por aba) não tinha índice cobrindo seu próprio filtro;
// o Mongo resolvia usando o índice de `orderNumber` acima só como prefixo de `restaurantId` e
// filtrava `status` em memória — custo escalando com o HISTÓRICO total de pedidos do
// restaurante, não com os poucos pedidos de fato ativos (pago a cada poll, multiplicado por
// todos os restaurantes simultâneos).
orderSchema.index({ restaurantId: 1, status: 1 });

// Índice dedicado pro padrão de `findPendingAutoPrint` (bridge de impressão automática, poll a
// cada 10s por padrão) — `autoPrintStatus` só tem 2 "formas" (ausente até ser impresso, ou
// `'printed'` depois — nunca volta a ficar ausente, ver `IOrder.autoPrintStatus`), então a
// query (`$ne: 'printed'`) com `restaurantId` como prefixo de igualdade já estreita bastante
// mesmo sem índice parcial de verdade (`$exists`/`$ne` não são suportados em
// `partialFilterExpression` do Mongo — índice parcial foi tentado e rejeitado por isso,
// confirmado contra um Mongo real antes de decidir por este índice composto cheio).
orderSchema.index({ restaurantId: 1, autoPrintStatus: 1, createdAt: 1 });

// Mesmo racional do índice acima, pra `findPendingFiscalPrint` (fila do cupom fiscal) — ver
// comentário de `fiscalPrintStatus`.
orderSchema.index({ restaurantId: 1, fiscalPrintStatus: 1, 'fiscal.status': 1 });

// Achado de auditoria (31/10/2026) — a correção acima cobriu `{restaurantId, status}`, não
// intervalo de data: relatório financeiro/vendas por período (`findByRestaurantBetween`,
// `findBillableByRestaurantBetween`, `getSalesSummary` etc., todos filtrando
// `{restaurantId, createdAt: {$gte, $lt/$lte}}`) não tinha nenhum índice cobrindo o próprio
// filtro — varria o histórico inteiro do restaurante antes de aplicar o intervalo.
orderSchema.index({ restaurantId: 1, createdAt: 1 });
// specs/0360 — coluna "Agendados", resumo de produção e contagem de agendados pendentes.
orderSchema.index({ restaurantId: 1, scheduledFor: 1 }, { partialFilterExpression: { scheduledFor: { $type: 'date' } } });

// specs/0307 — o webhook da Lalamove resolve o pedido pelo id da Lalamove (atual ou anterior).
orderSchema.index({ 'lalamoveDelivery.orderId': 1 });
orderSchema.index({ 'lalamoveDelivery.previousOrderIds': 1 });

export const OrderModel = model('Order', orderSchema, 'order');
