import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const resellerSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String, required: true },
    code: { type: String, required: true, unique: true },
    isActive: { type: Boolean, default: true },
    createdAt: { type: Date, default: () => new Date() },
    pixKey: { type: String, required: false },
    // specs/0205-comissao-revendedor REQ-17 — ausente em contas criadas pelo admin (sem fluxo de
    // contrato) ou antes desta spec existir.
    contractAcceptedAt: { type: Date, required: false },
    // specs/0309 REQ-1/REQ-2 — revendedor que também dá suporte.
    supportContact: {
      type: new Schema({ whatsapp: { type: String, required: true }, email: { type: String }, businessHours: { type: String, required: true } }, { _id: false }),
      required: false,
    },
    supportAddendumAcceptedAt: { type: Date, required: false },
    supportAddendumVersion: { type: String, required: false },
    // specs/0361 REQ-1 — conta que cadastrou a revenda (ausente nas criadas pelo admin ou antes da migração REQ-1a).
    signupUid: { type: String, required: false },
    // specs/0361 REQ-19 — ausente = aprovado (revendedores antigos e os criados pelo admin).
    approvalStatus: { type: String, enum: ['pendente', 'aprovado', 'recusado'], required: false },
    approvalDecidedAt: { type: Date, required: false },
    approvalDecidedBy: { type: String, required: false },
  },
  { _id: false },
);

export const ResellerModel = model('Reseller', resellerSchema, 'resellers');
