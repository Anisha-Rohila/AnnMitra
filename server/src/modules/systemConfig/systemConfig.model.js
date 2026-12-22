import mongoose from 'mongoose';

/**
 * SystemConfig (ARCHITECTURE §8, §10): one document per setting an admin has changed. A key
 * without a document uses its default from `SYSTEM_CONFIG_DEFINITIONS`.
 */
const systemConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, minimize: false },
);

systemConfigSchema.index({ key: 1 }, { unique: true });

/** @type {mongoose.Model} */
export const SystemConfig =
  mongoose.models.SystemConfig ?? mongoose.model('SystemConfig', systemConfigSchema);
