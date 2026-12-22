import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

/** specs/0361 REQ-23 — convite de vínculo loja ↔ revendedor (só o hash do token). */
const resellerLinkInviteSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    resellerId: { type: String, required: true },
    prospectId: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pendente', 'aceito', 'recusado', 'cancelado'], required: true, default: 'pendente' },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: () => new Date() },
    decidedAt: { type: Date },
    restaurantId: { type: String },
    decidedByOperatorId: { type: String },
  },
  { _id: false },
);

resellerLinkInviteSchema.index({ resellerId: 1, createdAt: -1 });
resellerLinkInviteSchema.index({ prospectId: 1, status: 1 });

export const ResellerLinkInviteModel = model('ResellerLinkInvite', resellerLinkInviteSchema, 'reseller_link_invites');
