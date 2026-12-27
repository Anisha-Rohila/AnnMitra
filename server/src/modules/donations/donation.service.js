import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  DECLARATION_VERSIONS,
  DONATION_API_ERROR_CODES,
  DONATION_LIMITS,
  DONATION_STATUS,
  DONATION_VALIDATION_CODES,
  DONOR_CANCELLABLE_STATUSES,
  NOTIFICATION_TYPE,
  OFFER_CLOSED_REASON,
  OFFER_STATUS,
  USE_BY_CUTOFF_POLICIES,
  checkDonationSafety,
  createDonationSchema,
  currentDeclarationVersion,
  isCurrentDeclarationVersion,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { parseOrThrow, toObjectId } from '../foodSafety/validation.js';
import { Organization } from '../organizations/organization.model.js';
import { User } from '../users/user.model.js';
import { toPoint } from '../verification/verification.schema.js';
import { Donation } from './donation.model.js';
import { closeOpenOffer, notify } from '../offers/offer.domain.js';
import { PhotoSlotsBusyError, createPhotoSlots } from './photoSlots.js';
import {
  MY_DONATIONS_PAGE_SIZE,
  canCancelDonation,
  canReadDonation,
  donationToJSON,
  donorEligibility,
  expiryFilter,
  parseMyDonationsQuery,
  serviceAreaError,
} from './donation.domain.js';
import { inspectPhoto, photoCountError } from './photoValidation.js';

/*
 * Donation service (PHASE-4 §5, §6). **Not mounted and not constructible in production today:**
 *
 * - `processPhoto` is required. In production it is `createSharpPhotoProcessor()`
 *   (`sharpPhotoProcessor.js`, real `sharp`); tests inject fakes. Header checks are not
 *   sanitisation.
 * - `audit` is injected: the `donation` audit entity and actions are added by integration
 *   patch 2, which is not applied (approval pending).
 * - `useByCutoff` is required, with no default, so the composition point states it: the approved
 *   value (ADR-0015 Q12, 2026-12-22) is `USE_BY_CUTOFF` in `donation.domain.js`.
 * - `declarationVersions` may be overridden only outside production; the shared map holds
 *   `2026-12-v1` (ADR-0015 D9, a college-project choice, not legal approval). Posting also needs
 *   an active food-safety rule; with none, every new post is refused before admission.
 *
 * Expiry is not written here: `findDueForExpiry` is the read side; the write side is
 * `expireOne.js` (its audit entry is allowed by D17), still not wired or scheduled.
 */

export const DONATION_AUDIT = Object.freeze({
  ENTITY: AUDIT_ENTITIES.DONATION,
  CREATED: AUDIT_ACTIONS.DONATION_CREATED,
  CANCELLED: AUDIT_ACTIONS.DONATION_CANCELLED,
});

const DUPLICATE_KEY = 11000;
const isDuplicateKey = (error) =>
  error?.code === DUPLICATE_KEY || error?.cause?.code === DUPLICATE_KEY;
const notFound = () => new AppError(404, API_ERROR_CODES.NOT_FOUND);
/**
 * JSON with object keys sorted at every level, so the same data serialised in another key order
 * gives the same text. Array order is kept (it is meaningful: items, photos).
 * @param {unknown} value
 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The request a key was used for: the parsed data (canonical JSON) and each photo's bytes, in
 * order.
 * @param {unknown} data
 * @param {Array<{ buffer?: Buffer }>} photos
 */
export function requestFingerprint(data, photos) {
  const hash = createHash('sha256').update(canonicalJson(data));
  for (const photo of photos) {
    hash.update('\0photo\0');
    hash.update(
      createHash('sha256')
        .update(photo?.buffer ?? Buffer.alloc(0))
        .digest(),
    );
  }
  return hash.digest('hex');
}

const toId = toObjectId;
const validationError = (path, code) =>
  new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, { details: [{ path, code }] });

/** Audit view: identifiers and state only, never address, notes, photos or item names. */
const auditView = (donation) => ({
  status: donation.status,
  itemCount: donation.items.length,
  storage: donation.storage,
  safeUntil: donation.safeUntil.toISOString(),
  declarationVersion: donation.declaration.version,
  rules: donation.safetyCheck.rules.map((r) => `${r.ruleId}@${r.version}`),
});

/**
 * @param {{
 *   audit: (entry: object, options: { session: mongoose.ClientSession }) => Promise<unknown>,
 *   photoStore: { put: Function, get: Function, remove: Function },
 *   processPhoto: (input: { buffer: Buffer, mimeType: string, width: number, height: number }) =>
 *     Promise<{ buffer: Buffer, mimeType: string, extension: string, width: number, height: number }>,
 *   activeRules: () => Promise<object[]>,
 *   useByCutoff: string,
 *   getPilot?: () => Promise<{ center?: object | null, serviceRadiusKm?: number | null }>,
 *   declarationVersions?: Record<string, string>,
 *   nodeEnv?: string,
 *   now?: () => Date,
 *   photoSlots?: ReturnType<typeof createPhotoSlots>,
 *   logger: { error: Function },
 * }} deps
 */
export function createDonationService({
  audit,
  photoStore,
  processPhoto,
  activeRules,
  useByCutoff,
  getPilot = async () => ({}),
  declarationVersions,
  nodeEnv = process.env.NODE_ENV,
  now = () => new Date(),
  // The process's one set of photo limits (C1); `app.js` passes the one the route also uses.
  photoSlots = createPhotoSlots(),
  logger,
}) {
  if (typeof audit !== 'function') throw new TypeError('An audit writer is required');
  if (typeof processPhoto !== 'function') throw new TypeError('A photo processor is required');
  if (typeof activeRules !== 'function') throw new TypeError('activeRules is required');
  if (!photoStore || typeof photoStore.put !== 'function') {
    throw new TypeError('A photo store is required');
  }
  if (!Object.values(USE_BY_CUTOFF_POLICIES).includes(useByCutoff)) {
    throw new TypeError('A Use-by cut-off policy is required (ADR-0015 Q12)');
  }
  if (declarationVersions !== undefined && nodeEnv === 'production') {
    throw new TypeError('Declaration versions cannot be injected in production (ADR-0015 D9)');
  }
  const versions = declarationVersions ?? DECLARATION_VERSIONS;

  /** Whether a listing is in the database: `true`, `false`, or `null` when the check failed. */
  async function committed(id) {
    try {
      return Boolean(await Donation.exists({ _id: id }));
    } catch {
      return null;
    }
  }

  async function removeStored(keys) {
    await Promise.all(
      keys.map((key) =>
        Promise.resolve(photoStore.remove(key)).catch((error) =>
          logger.error(
            { event: 'donation_photo_cleanup_failed', err: { name: error?.name } },
            'Stored donation photo was not removed (orphan)',
          ),
        ),
      ),
    );
  }

  /** Load the user and linked organisation from the database and check eligibility. */
  async function assertEligible(userId) {
    const user = await User.findById(userId).lean();
    const organization = user?.organization
      ? await Organization.findById(user.organization).lean()
      : null;
    const refusal = donorEligibility(user, organization);
    if (refusal) throw new AppError(refusal.status, refusal.code);
    return { user, organization };
  }

  /**
   * Refuse a post that cannot succeed, before it is admitted and its body is read (PHASE-4 §6):
   * an ineligible donor (the rule `create` applies again once the body has arrived), or a new
   * listing while posting is closed. Posting is closed while there is no current declaration
   * version (400 `DECLARATION_VERSION_INVALID` on `declaration.version`, as `create` gives) or no
   * active food-safety rule (400 `SAFETY_RULE_MISSING` on `items`: the body is unread, so no item
   * can be named). Active rules are read only when a declaration version exists. While posting is
   * closed, only a retry whose key already has one of this donor's listings goes on, so that
   * `create` can compare fingerprints and replay it or refuse it with 409.
   */
  async function assertCanPost({ userId, idempotencyKey = null }) {
    const { user } = await assertEligible(userId);
    const hasDeclaration = currentDeclarationVersion(versions) !== null;
    const hasActiveRule = hasDeclaration && (await activeRules()).length > 0;
    if (hasActiveRule) return;
    if (idempotencyKey && (await Donation.exists({ donor: user._id, idempotencyKey }))) return;
    if (!hasDeclaration) {
      throw validationError(
        'declaration.version',
        DONATION_VALIDATION_CODES.DECLARATION_VERSION_INVALID,
      );
    }
    throw validationError('items', DONATION_VALIDATION_CODES.SAFETY_RULE_MISSING);
  }

  /**
   * Post a listing. `photos` are `{ buffer }` from multer memory storage. With an
   * `idempotencyKey`, a repeated request returns the first listing (`replayed: true`) and stores
   * nothing new.
   */
  async function create({ userId, data, photos = [], idempotencyKey = null, ip }) {
    const { user, organization } = await assertEligible(userId);

    const fingerprint = idempotencyKey ? requestFingerprint(data, photos) : null;
    /** The listing stored under this key, if the same request made it; 409 if another did. */
    async function replay() {
      const existing = await Donation.findOne({ donor: user._id, idempotencyKey });
      if (!existing) return null;
      if (existing.idempotencyFingerprint !== fingerprint) {
        throw new AppError(409, DONATION_API_ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
      }
      return { donation: existing, replayed: true };
    }
    if (idempotencyKey) {
      const replayed = await replay();
      if (replayed) return replayed;
    }

    const input = parseOrThrow(createDonationSchema, data);
    const at = now();

    if (!isCurrentDeclarationVersion(input.declaration.version, versions)) {
      throw validationError(
        'declaration.version',
        DONATION_VALIDATION_CODES.DECLARATION_VERSION_INVALID,
      );
    }

    const areaCode = serviceAreaError(input.location, await getPilot());
    if (areaCode) throw validationError('location', areaCode);

    const countCode = photoCountError(photos.length);
    if (countCode) throw validationError('photos', countCode);
    const inspected = photos.map((photo, i) => {
      const result = inspectPhoto(photo?.buffer);
      if (!result.ok) throw validationError(`photos.${i}`, result.code);
      return result;
    });

    const rules = await activeRules();
    const safety = checkDonationSafety({
      items: input.items,
      storage: input.storage,
      preparedAt: input.preparedAt,
      safeUntil: input.safeUntil,
      pickupWindow: input.pickupWindow,
      rules,
      now: at,
      useByCutoff,
    });
    if (!safety.ok) {
      throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, { details: safety.errors });
    }

    // Process every photo before storing any, so a bad photo stores nothing. One at a time:
    // `sharp.concurrency(1)` limits threads per image, not images in parallel, and decoding four
    // 24 MP photos together took ~3.8 × the memory (PHASE-4-PLAN §34).
    // A post's photos are processed together in one process-wide slot (C1), so only
    // `maxActive` posts decode at once, whoever posts them; a busy server refuses with 503.
    let processed;
    try {
      processed = await photoSlots.run(async () => {
        const out = [];
        for (const [i, photo] of photos.entries()) {
          // On shutdown, stop at the next photo rather than run past the forced exit (C1).
          photoSlots.assertOpen();
          out.push(await processPhoto({ buffer: photo.buffer, ...inspected[i] }));
        }
        return out;
      });
    } catch (error) {
      if (error instanceof PhotoSlotsBusyError) {
        logger.error(
          { event: 'donation_photo_slots_busy', reason: error.reason },
          'Photo processing busy',
        );
        throw new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE);
      }
      logger.error(
        { event: 'donation_photo_processing_failed', err: { name: error?.name } },
        'Photo processing failed',
      );
      throw validationError('photos', 'IMAGE_INVALID');
    }

    const stored = [];
    try {
      for (const photo of processed) {
        // On shutdown, stop here: the photos stored so far are removed below (C1).
        photoSlots.assertOpen();
        const { key } = await photoStore.put({ buffer: photo.buffer, extension: photo.extension });
        stored.push({ key, photo });
      }
    } catch (error) {
      await removeStored(stored.map((s) => s.key));
      throw new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE, { cause: error });
    }

    const session = await mongoose.startSession();
    let donation;
    try {
      await session.withTransaction(async () => {
        [donation] = await Donation.create(
          [
            {
              donor: user._id,
              ...(organization && { donorOrganization: organization._id }),
              items: input.items,
              servings: input.servings,
              estKg: input.estKg,
              storage: input.storage,
              preparedAt: input.preparedAt,
              safeUntil: input.safeUntil,
              pickupWindow: input.pickupWindow,
              location: toPoint(input.location),
              address: input.address,
              notes: input.notes,
              temperatureC: input.temperatureC,
              photos: stored.map(({ key, photo }) => ({
                storageKey: key,
                mimeType: photo.mimeType,
                size: photo.buffer.length,
                width: photo.width,
                height: photo.height,
              })),
              declaration: { version: input.declaration.version, acceptedAt: at },
              safetyCheck: { checkedAt: at, rules: safety.appliedRules },
              status: DONATION_STATUS.LISTED,
              ...(idempotencyKey && { idempotencyKey, idempotencyFingerprint: fingerprint }),
            },
          ],
          { session },
        );
        await audit(
          {
            actor: user._id,
            action: DONATION_AUDIT.CREATED,
            entity: DONATION_AUDIT.ENTITY,
            entityId: donation._id,
            ip,
            after: auditView(donation),
          },
          { session },
        );
      });
      return { donation, replayed: false };
    } catch (error) {
      // An unacknowledged commit (`UnknownTransactionCommitResult`) can throw after the listing
      // and its audit entry were written. Its photos must then stay: check before removing.
      let state = donation?._id ? await committed(donation._id) : false;
      // After an unknown commit result, "not found" is not proof: the commit may still land.
      if (state === false && error?.hasErrorLabel?.('UnknownTransactionCommitResult') === true) {
        state = null;
      }
      if (state === true) return { donation, replayed: false };
      if (state === null) {
        // Unknown outcome: keep the photos (a possible orphan, found by `findOrphanPhotos`)
        // rather than break a listing that may exist.
        logger.error(
          { event: 'donation_commit_unknown', err: { name: error?.name } },
          'Donation commit outcome unknown; photos kept',
        );
        throw error;
      }
      await removeStored(stored.map((s) => s.key));
      if (idempotencyKey && isDuplicateKey(error)) {
        // A concurrent request with the same key won the race: return its listing.
        const replayed = await replay();
        if (replayed) return replayed;
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  /** The caller's own donations, newest first, 20 per page. */
  async function listMine({ userId, query }) {
    const parsed = parseMyDonationsQuery(query);
    if (!parsed.ok) throw new AppError(400, parsed.code);
    const filter = { donor: toId(userId), ...parsed.filter };
    const [items, total] = await Promise.all([
      Donation.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((parsed.page - 1) * MY_DONATIONS_PAGE_SIZE)
        .limit(MY_DONATIONS_PAGE_SIZE),
      Donation.countDocuments(filter),
    ]);
    return { items, total, page: parsed.page, pageSize: MY_DONATIONS_PAGE_SIZE };
  }

  /**
   * Data export for the caller (design for a future route; **not mounted**, see PHASE-4-PLAN
   * §25): every listing in any status, oldest first, in the API shape (no storage keys,
   * fingerprints or idempotency keys) plus the donor's own cancel reason. Photos are listed by id;
   * their bytes are fetched through `getPhoto`. Read in batches so a long history is not held
   * as Mongoose documents at once.
   */
  async function exportMine({ userId }) {
    const donor = toId(userId);
    if (!donor) throw notFound();
    const donations = [];
    const cursor = Donation.find({ donor })
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor({ batchSize: 100 });
    for await (const doc of cursor) {
      donations.push({ ...donationToJSON(doc), cancelReason: doc.cancelReason ?? null });
    }
    return { exportedAt: now(), donations };
  }

  /** Owner or admin; everyone else gets 404, as for a missing id. */
  async function get({ id, auth }) {
    const donationId = toId(id);
    if (!donationId) throw notFound();
    const donation = await Donation.findById(donationId);
    if (!canReadDonation(donation, auth)) throw notFound();
    return donation;
  }

  /**
   * Donor cancel (ADR-0016 decision 15): from `listed`, `review_required` or `unallocated`,
   * never `accepted`. Conditional on the status read, with its audit entry and the closure of
   * an open offer (`withdrawn`, `donor_cancelled`) in the same transaction.
   */
  async function cancel({ id, auth, reason, ip }) {
    const donationId = toId(id);
    if (!donationId) throw notFound();
    if (
      reason !== undefined &&
      (typeof reason !== 'string' || reason.length > DONATION_LIMITS.notesMax)
    ) {
      throw validationError('reason', 'TEXT_INVALID');
    }
    const current = await Donation.findById(donationId);
    if (!canCancelDonation(current, auth)) throw notFound();
    if (!DONOR_CANCELLABLE_STATUSES.includes(current.status)) {
      throw new AppError(409, DONATION_API_ERROR_CODES.DONATION_STATE_CONFLICT);
    }

    const session = await mongoose.startSession();
    try {
      let updated;
      await session.withTransaction(async () => {
        const at = now();
        updated = await Donation.findOneAndUpdate(
          { _id: donationId, donor: current.donor, status: current.status },
          {
            $set: {
              status: DONATION_STATUS.CANCELLED,
              cancelledAt: at,
              ...(reason?.trim() && { cancelReason: reason.trim() }),
            },
          },
          { returnDocument: 'after', session, runValidators: true },
        );
        if (!updated) {
          throw new AppError(409, DONATION_API_ERROR_CODES.DONATION_STATE_CONFLICT);
        }
        const closed = await closeOpenOffer(
          donationId,
          {
            status: OFFER_STATUS.WITHDRAWN,
            closedReason: OFFER_CLOSED_REASON.DONOR_CANCELLED,
            closedAt: at,
          },
          session,
        );
        if (closed) {
          await notify(
            [
              {
                user: closed.recipientUser,
                type: NOTIFICATION_TYPE.OFFER_CLOSED,
                ref: String(closed._id),
                donation: donationId,
                offer: closed._id,
              },
            ],
            session,
          );
        }
        await audit(
          {
            actor: current.donor,
            action: DONATION_AUDIT.CANCELLED,
            entity: DONATION_AUDIT.ENTITY,
            entityId: donationId,
            ip,
            before: { status: current.status },
            after: {
              status: DONATION_STATUS.CANCELLED,
              ...(closed && { closedOfferId: String(closed._id) }),
            },
          },
          { session },
        );
      });
      return updated;
    } finally {
      await session.endSession();
    }
  }

  /** A photo's bytes for its owner or an admin. Unknown photo ids are 404. */
  async function getPhoto({ id, photoId, auth }) {
    const donation = await get({ id, auth });
    const photo = donation.photos.find((p) => String(p._id) === String(photoId));
    if (!photo) throw notFound();
    try {
      return { buffer: await photoStore.get(photo.storageKey), mimeType: photo.mimeType };
    } catch (error) {
      throw new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE, { cause: error });
    }
  }

  /** Read side for the expiry runner: expirable donations past `safeUntil`, oldest first. */
  async function findDueForExpiry(at, limit) {
    const filter = expiryFilter(at);
    // `trusted`: the Phase 0 `sanitizeFilter` would otherwise reject `$lte` and `$in`.
    filter.safeUntil = mongoose.trusted(filter.safeUntil);
    filter.status = mongoose.trusted(filter.status);
    return Donation.find(filter, { _id: 1 }).sort({ safeUntil: 1 }).limit(limit).lean();
  }

  return { assertCanPost, create, listMine, exportMine, get, cancel, getPhoto, findDueForExpiry };
}
