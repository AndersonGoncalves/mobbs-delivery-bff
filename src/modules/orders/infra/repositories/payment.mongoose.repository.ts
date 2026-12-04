import { IPayment, PaymentMethod, PaymentProvider, PaymentStatus } from '../../domain/entities/order.entity';
import { IPaymentRepository } from '../../domain/repositories/payment.repository.interface';
import { OrderModel } from '../models/order.mongoose.model';
import { PaymentModel } from '../models/payment.mongoose.model';

interface PaymentLeanDocument {
  _id: string;
  orderId: string;
  method: PaymentMethod;
  cardBrand?: string;
  status: PaymentStatus;
  amount: number;
  externalReference?: string;
  pixPayload?: string;
  checkoutUrl?: string;
  provider?: PaymentProvider;
  refundFailedAt?: Date;
  refundFailureReason?: string;
}

function toEntity(doc: PaymentLeanDocument): IPayment {
  return {
    id: doc._id,
    orderId: doc.orderId,
    method: doc.method,
    cardBrand: doc.cardBrand,
    status: doc.status,
    amount: doc.amount,
    externalReference: doc.externalReference,
    pixPayload: doc.pixPayload,
    checkoutUrl: doc.checkoutUrl,
    provider: doc.provider,
    refundFailedAt: doc.refundFailedAt?.toISOString(),
    refundFailureReason: doc.refundFailureReason,
  };
}

export class PaymentMongooseRepository implements IPaymentRepository {
  async findByOrderId(orderId: string): Promise<IPayment | null> {
    const doc = await PaymentModel.findOne({ orderId }).lean<PaymentLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findManyByOrderIds(orderIds: string[]): Promise<IPayment[]> {
    if (orderIds.length === 0) return [];
    const docs = await PaymentModel.find({ orderId: { $in: orderIds } }).lean<PaymentLeanDocument[]>();
    return docs.map(toEntity);
  }

  async markAsApproved(orderId: string): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId },
      { $set: { status: 'aprovado' } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  async markAsApprovedIfPending(orderId: string): Promise<IPayment | null> {
    // specs/0226 REQ-A19 — `recusado` também: o cliente pode tentar outro cartão no mesmo checkout.
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId, status: { $in: ['pendente', 'recusado'] } },
      { $set: { status: 'aprovado' } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async markAsRefusedIfPending(orderId: string): Promise<IPayment | null> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId, status: 'pendente' }, { $set: { status: 'recusado' } }, { new: true }).lean<PaymentLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0226 REQ-B13. specs/0249 S75 — também o cartão recusado (o cliente podia tentar de novo; cancelado, não pode).
  async markAsCancelledIfPending(orderId: string): Promise<IPayment | null> {
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId, status: { $in: ['pendente', 'recusado'] } },
      { $set: { status: 'cancelado' } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0226 REQ-B14.
  async markAsApprovedIfPendingOrCancelled(orderId: string): Promise<IPayment | null> {
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId, status: { $in: ['pendente', 'cancelado'] } },
      { $set: { status: 'aprovado' } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  // specs/0226 REQ-B1.
  async setMercadoPagoPixDetails(orderId: string, data: { externalReference: string; pixPayload: string }): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId }, { $set: { ...data, provider: 'mercadopago' } }, { new: true }).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  // specs/0226 T021.
  async setMercadoPagoPixReference(orderId: string, externalReference: string): Promise<void> {
    await PaymentModel.updateOne({ orderId }, { $set: { externalReference, provider: 'mercadopago' } });
  }

  // specs/0226 T021 — condicional: nunca desfaz um pagamento que o aviso já aprovou nesse meio-tempo.
  async clearMercadoPagoPixReference(orderId: string, externalReference: string): Promise<void> {
    await PaymentModel.updateOne(
      { orderId, externalReference, status: 'pendente', pixPayload: { $exists: false } },
      { $unset: { externalReference: 1, provider: 1 } },
    );
  }

  // specs/0101-integracao-asaas (fase 1).
  async setAsaasPixDetails(orderId: string, data: { externalReference: string; pixPayload: string }): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId }, { $set: { ...data, provider: 'asaas' } }, { new: true }).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  async markAsRefunded(orderId: string): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId },
      { $set: { status: 'estornado' }, $unset: { refundFailedAt: 1, refundFailureReason: 1 } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  // specs/0226 T020.
  async markRefundFailed(orderId: string, reason: string): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate(
      { orderId },
      { $set: { refundFailedAt: new Date(), refundFailureReason: reason.slice(0, 500) } },
      { new: true },
    ).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  // specs/0170-integracao-mercado-pago.
  async setMercadoPagoCheckoutDetails(orderId: string, data: { externalReference: string; checkoutUrl: string }): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId }, { $set: { ...data, provider: 'mercadopago' } }, { new: true }).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  // specs/0101-integracao-asaas (fase 2).
  async setAsaasCheckoutDetails(orderId: string, data: { externalReference: string; checkoutUrl: string }): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId }, { $set: { ...data, provider: 'asaas' } }, { new: true }).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  async updateExternalReference(orderId: string, externalReference: string): Promise<IPayment> {
    const doc = await PaymentModel.findOneAndUpdate({ orderId }, { $set: { externalReference } }, { new: true }).lean<PaymentLeanDocument>();
    return toEntity(doc as PaymentLeanDocument);
  }

  // specs/0226 REQ-A15.
  async findOpenOrderNumbersWithPendingMercadoPagoPayment(restaurantId: string): Promise<number[]> {
    const openOrders = await OrderModel.find(
      { restaurantId, status: { $nin: ['entregue', 'cancelado'] } },
      { _id: 1, orderNumber: 1 },
    ).lean<{ _id: string; orderNumber: number }[]>();
    if (openOrders.length === 0) return [];
    const pending = await PaymentModel.find(
      { orderId: { $in: openOrders.map((order) => order._id) }, provider: 'mercadopago', status: 'pendente' },
      { orderId: 1 },
    ).lean<{ orderId: string }[]>();
    const pendingOrderIds = new Set(pending.map((payment) => payment.orderId));
    return openOrders
      .filter((order) => pendingOrderIds.has(order._id))
      .map((order) => order.orderNumber)
      .sort((a, b) => a - b);
  }
}
