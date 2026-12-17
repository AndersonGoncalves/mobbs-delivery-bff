import {
  DEFAULT_RESELLER_PROGRAM_SETTINGS,
  type IResellerProgramSettingsRepository,
  type ResellerProgramSettings,
} from '../../domain/entities/reseller-program-settings';
import { RESELLER_PROGRAM_SETTINGS_SINGLETON_ID, ResellerProgramSettingsModel } from '../models/reseller-program-settings.mongoose.model';

export class ResellerProgramSettingsMongooseRepository implements IResellerProgramSettingsRepository {
  async get(): Promise<ResellerProgramSettings> {
    const doc = await ResellerProgramSettingsModel.findById(RESELLER_PROGRAM_SETTINGS_SINGLETON_ID).lean<{ supportRateBps: number }>();
    return { supportRateBps: doc?.supportRateBps ?? DEFAULT_RESELLER_PROGRAM_SETTINGS.supportRateBps };
  }

  async update(settings: ResellerProgramSettings): Promise<ResellerProgramSettings> {
    await ResellerProgramSettingsModel.findByIdAndUpdate(
      RESELLER_PROGRAM_SETTINGS_SINGLETON_ID,
      { $set: { supportRateBps: settings.supportRateBps } },
      { upsert: true },
    );
    return { supportRateBps: settings.supportRateBps };
  }
}
