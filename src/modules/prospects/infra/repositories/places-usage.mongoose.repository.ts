import { IPlacesUsageRepository } from '../../domain/repositories/places-usage.repository.interface';
import { PlacesUsageModel } from '../models/places-usage.mongoose.model';

/** specs/0395-prospeccao-sem-custo-google REQ-3/D5. */
export class PlacesUsageMongooseRepository implements IPlacesUsageRepository {
  async getUsage(period: { day: string; month: string }): Promise<{ dayUsed: number; monthUsed: number }> {
    const [today, monthTotals] = await Promise.all([
      PlacesUsageModel.findById(period.day).lean<{ calls: number }>().exec(),
      PlacesUsageModel.aggregate<{ total: number }>([
        { $match: { month: period.month } },
        { $group: { _id: null, total: { $sum: '$calls' } } },
      ]).exec(),
    ]);
    return { dayUsed: today?.calls ?? 0, monthUsed: monthTotals[0]?.total ?? 0 };
  }

  async add(period: { day: string; month: string }, calls: number): Promise<void> {
    await PlacesUsageModel.updateOne(
      { _id: period.day },
      { $inc: { calls }, $setOnInsert: { month: period.month } },
      { upsert: true },
    ).exec();
  }
}
