import type { IResellerSupportAgreement, SupportAgreementEndReason } from '../../domain/entities/reseller-support-agreement.entity';
import type { IResellerSupportAgreementRepository } from '../../domain/repositories/reseller-support-agreement.repository.interface';
import { ResellerSupportAgreementModel } from '../models/reseller-support-agreement.mongoose.model';

interface LeanDocument {
  _id: string;
  resellerId: string;
  restaurantId: string;
  resellerClientId: string;
  rateBps: number;
  startedAt: Date;
  startedBy: string;
  endedAt?: Date;
  endedBy?: string;
  endReason?: SupportAgreementEndReason;
  endNote?: string;
}

function toEntity(doc: LeanDocument): IResellerSupportAgreement {
  return {
    id: doc._id,
    resellerId: doc.resellerId,
    restaurantId: doc.restaurantId,
    resellerClientId: doc.resellerClientId,
    rateBps: doc.rateBps,
    startedAt: doc.startedAt,
    startedBy: doc.startedBy,
    endedAt: doc.endedAt,
    endedBy: doc.endedBy,
    endReason: doc.endReason,
    endNote: doc.endNote,
  };
}

export class ResellerSupportAgreementMongooseRepository implements IResellerSupportAgreementRepository {
  async create(input: {
    resellerId: string;
    restaurantId: string;
    resellerClientId: string;
    rateBps: number;
    startedAt: Date;
    startedBy: string;
  }): Promise<IResellerSupportAgreement> {
    const doc = await ResellerSupportAgreementModel.create({ ...input, active: true });
    return toEntity(doc.toObject() as LeanDocument);
  }

  async findActiveByRestaurant(restaurantId: string): Promise<IResellerSupportAgreement | null> {
    const doc = await ResellerSupportAgreementModel.findOne({ restaurantId, active: true }).lean<LeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async findCoveringDate(restaurantId: string, date: Date): Promise<IResellerSupportAgreement | null> {
    const doc = await ResellerSupportAgreementModel.findOne({
      restaurantId,
      startedAt: { $lte: date },
      $or: [{ endedAt: { $exists: false } }, { endedAt: null }, { endedAt: { $gt: date } }],
    })
      .sort({ startedAt: -1 })
      .lean<LeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async listByReseller(resellerId: string): Promise<IResellerSupportAgreement[]> {
    const docs = await ResellerSupportAgreementModel.find({ resellerId }).sort({ startedAt: -1 }).lean<LeanDocument[]>();
    return docs.map(toEntity);
  }

  async listActiveByReseller(resellerId: string): Promise<IResellerSupportAgreement[]> {
    const docs = await ResellerSupportAgreementModel.find({ resellerId, active: true }).sort({ startedAt: -1 }).lean<LeanDocument[]>();
    return docs.map(toEntity);
  }

  async end(
    id: string,
    input: { endedAt: Date; endedBy: string; endReason: SupportAgreementEndReason; endNote?: string },
  ): Promise<IResellerSupportAgreement | null> {
    const doc = await ResellerSupportAgreementModel.findOneAndUpdate(
      { _id: id, active: true },
      { $set: { ...input, active: false } },
      { new: true },
    ).lean<LeanDocument>();
    return doc ? toEntity(doc) : null;
  }
}
