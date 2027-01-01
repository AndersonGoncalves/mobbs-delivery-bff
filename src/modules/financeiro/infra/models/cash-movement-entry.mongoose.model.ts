import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const cashMovementEntrySchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    cashRegisterSessionId: { type: String, required: true },
    type: { type: String, enum: ['entrada', 'saida'], required: true },
    amount: { type: Number, required: true },
    description: { type: String, required: true },
    orderId: { type: String },
    paymentMethod: { type: String },
    paymentId: { type: String },
    // specs/0387 REQ-1 — quem fez o movimento (ausentes nos movimentos antigos).
    operatorId: { type: String },
    operatorName: { type: String },
  },
  { _id: false, timestamps: { createdAt: true, updatedAt: false } },
);

cashMovementEntrySchema.index({ cashRegisterSessionId: 1, createdAt: 1 });
// specs/0226 T023 — movimentos de um pedido em qualquer sessão.
cashMovementEntrySchema.index({ orderId: 1 }, { sparse: true });

export const CashMovementEntryModel = model('CashMovementEntry', cashMovementEntrySchema, 'cashMovementEntry');
