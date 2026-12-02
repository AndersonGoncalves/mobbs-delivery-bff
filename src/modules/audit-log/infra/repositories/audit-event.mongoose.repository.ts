import { IAuditEvent } from '../../domain/entities/audit-event.entity';
import { AuditEventFilter, IAuditEventRepository, NewAuditEvent } from '../../domain/repositories/audit-event.repository.interface';
import { AuditEventModel } from '../models/audit-event.mongoose.model';

type AuditEventLeanDocument = Omit<IAuditEvent, 'id'> & { _id: string };

function toEntity(doc: AuditEventLeanDocument): IAuditEvent {
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
}

export class AuditEventMongooseRepository implements IAuditEventRepository {
  async create(event: NewAuditEvent): Promise<void> {
    await AuditEventModel.create(event);
  }

  async list(filter: AuditEventFilter): Promise<IAuditEvent[]> {
    const occurredAt: Record<string, Date> = {};
    if (filter.from) occurredAt.$gte = filter.from;
    if (filter.to) occurredAt.$lte = filter.to;
    if (filter.before && (!occurredAt.$lte || filter.before < occurredAt.$lte)) {
      delete occurredAt.$lte;
      occurredAt.$lt = filter.before;
    }
    const query: Record<string, unknown> = { restaurantId: filter.restaurantId };
    if (Object.keys(occurredAt).length > 0) query.occurredAt = occurredAt;
    if (filter.operatorId) query['actor.operatorId'] = filter.operatorId;
    if (filter.area) query.area = filter.area;
    const docs = await AuditEventModel.find(query).sort({ occurredAt: -1 }).limit(filter.limit).lean<AuditEventLeanDocument[]>();
    return docs.map(toEntity);
  }
}
