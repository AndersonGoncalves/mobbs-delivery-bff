import { DayOfWeek } from '../../../../shared/utils/day-of-week';
import { IPromotion } from '../../domain/entities/promotion.entity';
import { IPromotionRepository, PromotionInput } from '../../domain/repositories/promotion.repository.interface';
import { PromotionModel } from '../models/promotion.mongoose.model';

interface PromotionLeanDocument {
  _id: string;
  restaurantId: string;
  name: string;
  discountPercentage: number;
  productIds: string[];
  isActive: boolean;
  startDate: Date;
  endDate?: Date;
  activeDays?: DayOfWeek[];
  scheduleStartTime?: string;
  scheduleEndTime?: string;
  createdAt: Date;
}

function toEntity(doc: PromotionLeanDocument): IPromotion {
  return {
    id: doc._id,
    restaurantId: doc.restaurantId,
    name: doc.name,
    discountPercentage: doc.discountPercentage,
    productIds: doc.productIds,
    isActive: doc.isActive,
    startDate: doc.startDate.toISOString(),
    endDate: doc.endDate?.toISOString(),
    ...(doc.activeDays && doc.activeDays.length > 0 ? { activeDays: doc.activeDays } : {}),
    ...(doc.scheduleStartTime && doc.scheduleEndTime
      ? { scheduleStartTime: doc.scheduleStartTime, scheduleEndTime: doc.scheduleEndTime }
      : {}),
    createdAt: doc.createdAt.toISOString(),
  };
}

function toSetPayload(input: PromotionInput) {
  return {
    name: input.name,
    discountPercentage: input.discountPercentage,
    productIds: input.productIds,
    isActive: input.isActive,
    startDate: new Date(input.startDate),
    endDate: input.endDate ? new Date(input.endDate) : undefined,
    activeDays: input.activeDays && input.activeDays.length > 0 ? input.activeDays : undefined,
    scheduleStartTime: input.scheduleStartTime && input.scheduleEndTime ? input.scheduleStartTime : undefined,
    scheduleEndTime: input.scheduleStartTime && input.scheduleEndTime ? input.scheduleEndTime : undefined,
  };
}

/**
 * specs/0249 S22 — o Mongoose descarta chaves `undefined` do `$set` (não apaga o campo); campo
 * opcional esvaziado na edição (agendamento removido, data de fim apagada) precisa de `$unset`.
 */
function toUpdate(input: PromotionInput) {
  const payload = toSetPayload(input);
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) unset[key] = '';
    else set[key] = value;
  }
  return Object.keys(unset).length > 0 ? { $set: set, $unset: unset } : { $set: set };
}

export class PromotionMongooseRepository implements IPromotionRepository {
  async findByRestaurantId(restaurantId: string): Promise<IPromotion[]> {
    const docs = await PromotionModel.find({ restaurantId }).sort({ createdAt: -1 }).lean<PromotionLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findActiveByRestaurantId(restaurantId: string): Promise<IPromotion[]> {
    const docs = await PromotionModel.find({ restaurantId, isActive: true }).lean<PromotionLeanDocument[]>();
    return docs.map(toEntity);
  }

  async findById(id: string): Promise<IPromotion | null> {
    const doc = await PromotionModel.findById(id).lean<PromotionLeanDocument>();
    return doc ? toEntity(doc) : null;
  }

  async create(restaurantId: string, input: PromotionInput): Promise<IPromotion> {
    const doc = await PromotionModel.create({ restaurantId, ...toSetPayload(input) });
    return toEntity(doc.toObject() as PromotionLeanDocument);
  }

  async update(id: string, input: PromotionInput): Promise<IPromotion> {
    const doc = await PromotionModel.findByIdAndUpdate(id, toUpdate(input), { new: true }).lean<PromotionLeanDocument>();
    return toEntity(doc as PromotionLeanDocument);
  }

  async setActive(id: string, isActive: boolean): Promise<IPromotion> {
    const doc = await PromotionModel.findByIdAndUpdate(id, { $set: { isActive } }, { new: true }).lean<PromotionLeanDocument>();
    return toEntity(doc as PromotionLeanDocument);
  }

  async delete(id: string): Promise<void> {
    await PromotionModel.deleteOne({ _id: id });
  }
}
