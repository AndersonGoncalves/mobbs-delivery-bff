import { Schema, model } from 'mongoose';

export const RESELLER_PROGRAM_SETTINGS_SINGLETON_ID = 'singleton';

const resellerProgramSettingsSchema = new Schema(
  {
    _id: { type: String },
    supportRateBps: { type: Number, required: true, min: 0, max: 10000 },
  },
  { _id: false, timestamps: true },
);

export const ResellerProgramSettingsModel = model('ResellerProgramSettings', resellerProgramSettingsSchema, 'reseller_program_settings');
