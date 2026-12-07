import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const promotionSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    restaurantId: { type: String, required: true },
    name: { type: String, required: true },
    discountPercentage: { type: Number, required: true },
    productIds: { type: [String], required: true, default: [] },
    isActive: { type: Boolean, required: true, default: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date },
    // specs/0249 S22 — agendamento opcional (dias da semana + faixa HH:MM, fuso de São Paulo).
    // Sem `default` em `activeDays`: documento antigo continua sem o campo (= todos os dias).
    activeDays: { type: [String], default: undefined },
    scheduleStartTime: { type: String },
    scheduleEndTime: { type: String },
  },
  { _id: false, timestamps: true },
);

promotionSchema.index({ restaurantId: 1, isActive: 1 });

export const PromotionModel = model('Promotion', promotionSchema, 'promotion');
