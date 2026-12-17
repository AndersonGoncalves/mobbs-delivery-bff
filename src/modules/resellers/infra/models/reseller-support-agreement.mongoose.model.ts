import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const resellerSupportAgreementSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    resellerId: { type: String, required: true },
    restaurantId: { type: String, required: true },
    resellerClientId: { type: String, required: true },
    rateBps: { type: Number, required: true },
    startedAt: { type: Date, required: true },
    startedBy: { type: String, required: true },
    // specs/0309 REQ-7 — `active` existe só para o índice único parcial (um vínculo ativo por restaurante);
    // `partialFilterExpression` não aceita `endedAt: null` em todas as versões do Mongo.
    active: { type: Boolean, required: true, default: true },
    endedAt: { type: Date, required: false },
    endedBy: { type: String, required: false },
    endReason: { type: String, enum: ['pedido_revendedor', 'pedido_restaurante', 'qualidade', 'revendedor_inativado', 'outro'], required: false },
    endNote: { type: String, required: false },
  },
  { _id: false },
);

resellerSupportAgreementSchema.index({ restaurantId: 1 }, { unique: true, partialFilterExpression: { active: true } });
resellerSupportAgreementSchema.index({ resellerId: 1, active: 1 });
resellerSupportAgreementSchema.index({ restaurantId: 1, startedAt: -1 });

export const ResellerSupportAgreementModel = model('ResellerSupportAgreement', resellerSupportAgreementSchema, 'reseller_support_agreements');
