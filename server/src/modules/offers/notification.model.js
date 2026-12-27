import mongoose from 'mongoose';
import { ALL_NOTIFICATION_TYPES } from '@annmitra/shared';

const { Schema } = mongoose;

/*
 * Durable notification (ADR-0016 §10). It carries ids only (decision 8): the client fetches
 * details from REST, which re-checks authorisation. Unique on `{ user, type, ref }`, so a
 * retried write cannot duplicate it. `ref` is the offer id for offer events and
 * `<donationId>:<allocationRound>` for donation events, so a second review after a relist is a
 * new notification instead of a unique-key failure that would abort the state change.
 */
const notificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    type: { type: String, enum: ALL_NOTIFICATION_TYPES, required: true, immutable: true },
    ref: { type: String, required: true, maxlength: 64, immutable: true },
    donation: { type: Schema.Types.ObjectId, ref: 'Donation', required: true, immutable: true },
    offer: { type: Schema.Types.ObjectId, ref: 'Offer', immutable: true },
    readAt: { type: Date },
  },
  { timestamps: true, strict: 'throw' },
);

notificationSchema.index({ user: 1, type: 1, ref: 1 }, { unique: true });
notificationSchema.index({ user: 1, createdAt: -1 });

export const Notification =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema);
