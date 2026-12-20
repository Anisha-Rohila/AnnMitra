import mongoose from 'mongoose';

/**
 * The lock document that serialises admin seeding (PHASE-1 milestone 1.10).
 *
 * Every `seedAdmin` transaction upserts the single document `{ _id: 'admin_seed' }` before
 * it creates the admin. MongoDB allows only one transaction to write a document at a time:
 * a concurrent seed gets a write conflict (or, when both try to create the document, a
 * duplicate key), is retried, and then sees the committed admin. So two seed runs can
 * never both create an admin, whatever emails they use, and on any number of processes.
 *
 * The document is never deleted. It does not block a later re-seed: the existence check is
 * "an admin user exists", and the lock is only written to.
 */
export const ADMIN_SEED_LOCK_ID = 'admin_seed';

const adminSeedLockSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    lastSeededAt: { type: Date, required: true },
  },
  { versionKey: false },
);

export const AdminSeedLock = mongoose.model('AdminSeedLock', adminSeedLockSchema);
