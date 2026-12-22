import { IResellerLinkInvite, ResellerLinkInviteStatus } from '../../domain/entities/reseller-link-invite.entity';
import { IResellerLinkInviteRepository } from '../../domain/repositories/reseller-link-invite.repository.interface';
import { ResellerLinkInviteModel } from '../models/reseller-link-invite.mongoose.model';

interface ResellerLinkInviteLeanDocument {
  _id: string;
  resellerId: string;
  prospectId: string;
  tokenHash: string;
  status: ResellerLinkInviteStatus;
  expiresAt: Date;
  createdAt: Date;
  decidedAt?: Date;
  restaurantId?: string;
  decidedByOperatorId?: string;
}

function toEntity(doc: ResellerLinkInviteLeanDocument): IResellerLinkInvite {
  return {
    id: doc._id,
    resellerId: doc.resellerId,
    prospectId: doc.prospectId,
    tokenHash: doc.tokenHash,
    status: doc.status,
    expiresAt: doc.expiresAt,
    createdAt: doc.createdAt,
    ...(doc.decidedAt ? { decidedAt: doc.decidedAt } : {}),
    ...(doc.restaurantId ? { restaurantId: doc.restaurantId } : {}),
    ...(doc.decidedByOperatorId ? { decidedByOperatorId: doc.decidedByOperatorId } : {}),
  };
}

export class ResellerLinkInviteMongooseRepository implements IResellerLinkInviteRepository {
  async create(input: { resellerId: string; prospectId: string; tokenHash: string; expiresAt: Date }): Promise<IResellerLinkInvite> {
    const doc = await ResellerLinkInviteModel.create({ ...input, status: 'pendente' });
    return toEntity(doc.toObject());
  }

  async cancelPendingByProspect(prospectId: string): Promise<void> {
    await ResellerLinkInviteModel.updateMany({ prospectId, status: 'pendente' }, { $set: { status: 'cancelado' } });
  }

  async findByTokenHash(tokenHash: string): Promise<IResellerLinkInvite | null> {
    const doc = await ResellerLinkInviteModel.findOne({ tokenHash }).lean<ResellerLinkInviteLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async decide(id: string, decision: 'aceito' | 'recusado', restaurantId: string, operatorId: string, now: Date): Promise<IResellerLinkInvite | null> {
    const doc = await ResellerLinkInviteModel.findOneAndUpdate(
      { _id: id, status: 'pendente', expiresAt: { $gt: now } },
      { $set: { status: decision, restaurantId, decidedByOperatorId: operatorId, decidedAt: now } },
      { new: true },
    ).lean<ResellerLinkInviteLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async reopen(id: string): Promise<void> {
    await ResellerLinkInviteModel.updateOne(
      { _id: id, status: 'aceito' },
      { $set: { status: 'pendente' }, $unset: { restaurantId: 1, decidedByOperatorId: 1, decidedAt: 1 } },
    );
  }

  async listLatestByReseller(resellerId: string): Promise<IResellerLinkInvite[]> {
    const docs = await ResellerLinkInviteModel.find({ resellerId }).sort({ createdAt: -1 }).lean<ResellerLinkInviteLeanDocument[]>();
    const latestByProspect = new Map<string, ResellerLinkInviteLeanDocument>();
    for (const doc of docs) if (!latestByProspect.has(doc.prospectId)) latestByProspect.set(doc.prospectId, doc);
    return [...latestByProspect.values()].map(toEntity);
  }
}
