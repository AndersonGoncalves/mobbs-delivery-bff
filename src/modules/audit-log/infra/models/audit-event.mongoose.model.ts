import { randomUUID } from 'crypto';
import { Schema, model } from 'mongoose';

/** specs/0241 REQ-6 — 13 meses (395 dias) e o MongoDB apaga sozinho (índice TTL em `occurredAt`). */
export const AUDIT_EVENT_RETENTION_SECONDS = 395 * 24 * 60 * 60;

const auditEventSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    restaurantId: { type: String, required: true },
    occurredAt: { type: Date, required: true },
    actor: {
      type: new Schema({ operatorId: String, name: String, email: String, role: String }, { _id: false }),
      required: true,
    },
    area: { type: String, required: true },
    action: { type: String, required: true },
    description: { type: String, required: true },
    target: { type: new Schema({ type: String, id: String, label: String }, { _id: false }), required: false },
    changes: { type: [new Schema({ field: String, label: String, from: String, to: String }, { _id: false })], default: undefined },
    reason: { type: String },
  },
  { _id: false, versionKey: false },
);

auditEventSchema.index({ restaurantId: 1, occurredAt: -1 });
auditEventSchema.index({ restaurantId: 1, 'actor.operatorId': 1, occurredAt: -1 });
auditEventSchema.index({ occurredAt: 1 }, { expireAfterSeconds: AUDIT_EVENT_RETENTION_SECONDS });

export const AuditEventModel = model('AuditEvent', auditEventSchema, 'audit_event');
