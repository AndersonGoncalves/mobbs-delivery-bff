import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

const resellerAuditEventSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    resellerId: { type: String, required: false },
    restaurantId: { type: String, required: false },
    occurredAt: { type: Date, required: true },
    actor: {
      type: new Schema({ kind: { type: String, enum: ['admin', 'reseller', 'system'], required: true }, email: { type: String } }, { _id: false }),
      required: true,
    },
    action: { type: String, required: true },
    changes: { type: [new Schema({ field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed }, { _id: false })], default: [] },
  },
  { _id: false },
);

resellerAuditEventSchema.index({ resellerId: 1, occurredAt: -1 });
resellerAuditEventSchema.index({ action: 1, occurredAt: -1 });

export const ResellerAuditEventModel = model('ResellerAuditEvent', resellerAuditEventSchema, 'reseller_audit_events');
