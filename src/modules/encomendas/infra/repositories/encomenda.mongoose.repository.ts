import { IOrderItem } from '../../../orders/domain/entities/order.entity';
import { EncomendaStatus, IEncomenda } from '../../domain/entities/encomenda.entity';
import { EncomendaInput, IEncomendaRepository } from '../../domain/repositories/encomenda.repository.interface';
import { EncomendaCounterModel, EncomendaModel } from '../models/encomenda.mongoose.model';

interface EncomendaLeanDocument {
  _id: string;
  restaurantId: string;
  number: number;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  pickupAt: Date;
  items: IOrderItem[];
  notes?: string;
  status: EncomendaStatus;
  orderId?: string;
  orderNumber?: number;
  createdByOperatorId?: string;
  convertedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

function toEntity(doc: EncomendaLeanDocument): IEncomenda {
  return {
    id: doc._id,
    restaurantId: doc.restaurantId,
    number: doc.number,
    customerId: doc.customerId,
    customerName: doc.customerName,
    customerPhone: doc.customerPhone,
    pickupAt: new Date(doc.pickupAt).toISOString(),
    items: doc.items ?? [],
    notes: doc.notes,
    status: doc.status,
    orderId: doc.orderId,
    orderNumber: doc.orderNumber,
    createdByOperatorId: doc.createdByOperatorId,
    convertedAt: doc.convertedAt ? new Date(doc.convertedAt).toISOString() : undefined,
    cancelledAt: doc.cancelledAt ? new Date(doc.cancelledAt).toISOString() : undefined,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

/** `notes` vazio some do documento (alterar pode apagar a observação). */
function toUpdate(input: EncomendaInput) {
  const { notes, customerId, ...rest } = input;
  return {
    $set: { ...rest, pickupAt: new Date(input.pickupAt), ...(notes ? { notes } : {}), ...(customerId ? { customerId } : {}) },
    $unset: { ...(notes ? {} : { notes: 1 }), ...(customerId ? {} : { customerId: 1 }) },
  };
}

export class EncomendaMongooseRepository implements IEncomendaRepository {
  async listByRestaurant(restaurantId: string, status?: EncomendaStatus): Promise<IEncomenda[]> {
    const docs = await EncomendaModel.find({ restaurantId, ...(status ? { status } : {}) })
      .sort({ pickupAt: 1 })
      .lean<EncomendaLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findByOrderIds(restaurantId: string, orderIds: string[]): Promise<IEncomenda[]> {
    if (orderIds.length === 0) return [];
    const docs = await EncomendaModel.find({ restaurantId, orderId: { $in: orderIds } }).lean<EncomendaLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<IEncomenda | null> {
    const doc = await EncomendaModel.findById(id).lean<EncomendaLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async create(restaurantId: string, input: EncomendaInput, operatorId?: string): Promise<IEncomenda> {
    const counter = await EncomendaCounterModel.findByIdAndUpdate(restaurantId, { $inc: { seq: 1 } }, { upsert: true, new: true });
    const doc = await EncomendaModel.create({
      ...input,
      restaurantId,
      number: counter!.seq,
      pickupAt: new Date(input.pickupAt),
      status: 'pendente',
      createdByOperatorId: operatorId,
    });
    return toEntity(doc.toObject() as EncomendaLeanDocument);
  }

  async updatePending(id: string, input: EncomendaInput): Promise<IEncomenda | null> {
    const doc = await EncomendaModel.findOneAndUpdate({ _id: id, status: 'pendente' }, toUpdate(input), { new: true }).lean<EncomendaLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async cancelPending(id: string): Promise<IEncomenda | null> {
    const doc = await EncomendaModel.findOneAndUpdate(
      { _id: id, status: 'pendente' },
      { $set: { status: 'cancelada', cancelledAt: new Date() } },
      { new: true },
    ).lean<EncomendaLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async markConverted(restaurantId: string, id: string, order: { orderId: string; orderNumber: number }): Promise<void> {
    await EncomendaModel.updateOne(
      { _id: id, restaurantId, status: 'pendente' },
      { $set: { status: 'convertida', orderId: order.orderId, orderNumber: order.orderNumber, convertedAt: new Date() } },
    );
  }
}
