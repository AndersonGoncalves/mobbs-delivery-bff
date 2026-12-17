import type {
  IResellerAuditEvent,
  IResellerAuditEventRepository,
  ResellerAuditAction,
  ResellerAuditActor,
} from '../../domain/entities/reseller-audit-event.entity';
import { ResellerAuditEventModel } from '../models/reseller-audit-event.mongoose.model';

interface LeanDocument {
  _id: string;
  resellerId?: string;
  restaurantId?: string;
  occurredAt: Date;
  actor: ResellerAuditActor;
  action: ResellerAuditAction;
  changes?: { field: string; from: unknown; to: unknown }[];
}

function toEntity(doc: LeanDocument): IResellerAuditEvent {
  return {
    id: doc._id,
    resellerId: doc.resellerId,
    restaurantId: doc.restaurantId,
    occurredAt: doc.occurredAt,
    actor: { kind: doc.actor.kind, email: doc.actor.email },
    action: doc.action,
    changes: (doc.changes ?? []).map((change) => ({ field: change.field, from: change.from, to: change.to })),
  };
}

export class ResellerAuditEventMongooseRepository implements IResellerAuditEventRepository {
  async create(input: Omit<IResellerAuditEvent, 'id'>): Promise<IResellerAuditEvent> {
    const doc = await ResellerAuditEventModel.create(input);
    return toEntity(doc.toObject() as LeanDocument);
  }

  async listByReseller(resellerId: string): Promise<IResellerAuditEvent[]> {
    const docs = await ResellerAuditEventModel.find({ $or: [{ resellerId }, { action: 'program_rate_changed' }] })
      .sort({ occurredAt: -1 })
      .lean<LeanDocument[]>();
    return docs.map(toEntity);
  }
}
