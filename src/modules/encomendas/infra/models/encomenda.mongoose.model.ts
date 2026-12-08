import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const encomendaSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    restaurantId: { type: String, required: true },
    number: { type: Number, required: true },
    customerId: { type: String },
    customerName: { type: String, required: true },
    customerPhone: { type: String, required: true },
    pickupAt: { type: Date, required: true },
    items: { type: [Schema.Types.Mixed], default: [] },
    notes: { type: String },
    status: { type: String, required: true, default: 'pendente', enum: ['pendente', 'convertida', 'cancelada'] },
    orderId: { type: String },
    orderNumber: { type: Number },
    createdByOperatorId: { type: String },
    convertedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { _id: false, timestamps: true },
);

encomendaSchema.index({ restaurantId: 1, status: 1, pickupAt: 1 });
encomendaSchema.index({ restaurantId: 1, number: 1 }, { unique: true });

export const EncomendaModel = model('Encomenda', encomendaSchema, 'encomenda');

/** specs/0250 REQ-11 — mesmo contador atômico de `order_counter`, uma sequência por restaurante. */
const encomendaCounterSchema = new Schema(
  {
    _id: { type: String },
    seq: { type: Number, required: true, default: 0 },
  },
  { _id: false, versionKey: false },
);

export const EncomendaCounterModel = model('EncomendaCounter', encomendaCounterSchema, 'encomenda_counter');
