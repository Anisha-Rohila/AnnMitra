import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  MAX_DOCUMENTS,
  VALIDATION_CODES,
  VERIFICATION_DECISIONS,
  VERIFICATION_STATUS,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS } from '../audit/audit.constants.js';

const { UNSUBMITTED, PENDING, VERIFIED, REJECTED } = VERIFICATION_STATUS;

/**
 * @typedef {{
 *   Model: mongoose.Model,
 *   id: mongoose.Types.ObjectId | string,
 *   path: 'verification' | 'idVerification',
 *   entity: string,
 *   requiredKinds: readonly string[],
 *   filter?: Record<string, unknown>,
 * }} VerificationSubject
 * `filter` narrows the subject (e.g. `{ role: 'volunteer' }`); `entity` is the audit entity.
 */

const notFound = () => new AppError(404, API_ERROR_CODES.NOT_FOUND);
const conflict = () => new AppError(409, API_ERROR_CODES.VERIFICATION_STATE_CONFLICT);

/** `$set` / `$unset` that return a verified subject to `unsubmitted` (PHASE-3 §6). */
export function resetUpdate(path) {
  return {
    $set: { [`${path}.status`]: UNSUBMITTED },
    $unset: { [`${path}.reviewedAt`]: '', [`${path}.reviewedBy`]: '', [`${path}.submittedAt`]: '' },
  };
}

/**
 * Verification workflow shared by organisations and volunteer ID checks (PHASE-3 §6).
 * Every state change is a conditional update on the state that was read, inside a
 * transaction with its audit entry, so concurrent requests cannot both apply.
 *
 * @param {{ storage: ReturnType<typeof import('../../config/storage.js').createStorage>,
 *   logger: import('pino').Logger }} deps
 */
export function createVerificationService({ storage, logger }) {
  /** @param {VerificationSubject} subject @param {mongoose.ClientSession} [session] */
  async function load(subject, session) {
    const doc = await subject.Model.findOne({ _id: subject.id, ...subject.filter }).session(
      session ?? null,
    );
    if (!doc) throw notFound();
    return doc;
  }

  /** Remove a stored file whose database change did not happen. Never throws. */
  async function discard(key) {
    try {
      await storage.remove(key);
    } catch (error) {
      logger.warn(
        { event: 'document_cleanup_failed', err: { name: error?.name, code: error?.code } },
        'A stored document could not be removed',
      );
    }
  }

  /**
   * Store an uploaded document and attach it. Refused while pending (409
   * VERIFICATION_IN_PROGRESS) and at MAX_DOCUMENTS (409 DOCUMENT_LIMIT_REACHED). A verified
   * subject returns to `unsubmitted`, because its evidence changed.
   * @param {{ subject: VerificationSubject, document: any, actorId: string, ip: string }} input
   */
  async function addDocument({ subject, document, actorId, ip }) {
    const before = await load(subject);
    const state = before[subject.path]?.status ?? UNSUBMITTED;
    if (state === PENDING) throw new AppError(409, API_ERROR_CODES.VERIFICATION_IN_PROGRESS);
    if ((before[subject.path]?.documents?.length ?? 0) >= MAX_DOCUMENTS) {
      throw new AppError(409, API_ERROR_CODES.DOCUMENT_LIMIT_REACHED);
    }

    let stored;
    try {
      stored = await storage.put({ buffer: document.buffer, extension: document.extension });
    } catch (error) {
      throw new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE, { cause: error });
    }

    const entry = {
      _id: new mongoose.Types.ObjectId(),
      kind: document.kind,
      storageKey: stored.key,
      fileName: document.fileName,
      mimeType: document.mimeType,
      size: document.size,
      sha256: document.sha256,
      uploadedAt: new Date(),
    };
    const path = subject.path;
    try {
      await mongoose.connection.transaction(async (session) => {
        const update = { $push: { [`${path}.documents`]: entry } };
        if (state === VERIFIED) Object.assign(update, resetUpdate(path));
        const result = await subject.Model.updateOne(
          {
            _id: subject.id,
            ...subject.filter,
            [`${path}.status`]: state,
            [`${path}.documents.${MAX_DOCUMENTS - 1}`]: mongoose.trusted({ $exists: false }),
          },
          update,
          { session },
        );
        if (result.matchedCount !== 1) throw conflict();
        const audit = { actor: actorId, entity: subject.entity, entityId: subject.id, ip };
        await recordAudit(
          {
            ...audit,
            action: AUDIT_ACTIONS.DOCUMENT_ADDED,
            after: { documentId: String(entry._id), kind: entry.kind },
          },
          { session },
        );
        if (state === VERIFIED) {
          await recordAudit(
            { ...audit, action: AUDIT_ACTIONS.VERIFICATION_RESET, before: { status: VERIFIED } },
            { session },
          );
        }
      });
    } catch (error) {
      await discard(stored.key);
      throw error;
    }
    return load(subject);
  }

  /**
   * Remove a document. Same state rules as `addDocument`. The stored file is deleted after
   * the database change commits.
   * @param {{ subject: VerificationSubject, documentId: string, actorId: string, ip: string }} input
   */
  async function removeDocument({ subject, documentId, actorId, ip }) {
    if (!mongoose.isValidObjectId(documentId)) throw notFound();
    const before = await load(subject);
    const record = before[subject.path];
    const state = record?.status ?? UNSUBMITTED;
    const doc = record?.documents?.find((item) => String(item._id) === documentId);
    if (!doc) throw notFound();
    if (state === PENDING) throw new AppError(409, API_ERROR_CODES.VERIFICATION_IN_PROGRESS);

    const path = subject.path;
    await mongoose.connection.transaction(async (session) => {
      const update = { $pull: { [`${path}.documents`]: { _id: doc._id } } };
      if (state === VERIFIED) Object.assign(update, resetUpdate(path));
      const result = await subject.Model.updateOne(
        {
          _id: subject.id,
          ...subject.filter,
          [`${path}.status`]: state,
          [`${path}.documents._id`]: doc._id,
        },
        update,
        { session },
      );
      if (result.matchedCount !== 1) throw conflict();
      const audit = { actor: actorId, entity: subject.entity, entityId: subject.id, ip };
      await recordAudit(
        {
          ...audit,
          action: AUDIT_ACTIONS.DOCUMENT_REMOVED,
          before: { documentId, kind: doc.kind },
        },
        { session },
      );
      if (state === VERIFIED) {
        await recordAudit(
          { ...audit, action: AUDIT_ACTIONS.VERIFICATION_RESET, before: { status: VERIFIED } },
          { session },
        );
      }
    });
    await discard(doc.storageKey);
    return load(subject);
  }

  /**
   * Submit for review: from `unsubmitted` or `rejected`, with every required document kind.
   * @param {{ subject: VerificationSubject, actorId: string, ip: string }} input
   */
  async function submit({ subject, actorId, ip }) {
    const before = await load(subject);
    const record = before[subject.path];
    const state = record?.status ?? UNSUBMITTED;
    if (state === PENDING) throw new AppError(409, API_ERROR_CODES.VERIFICATION_IN_PROGRESS);
    if (state === VERIFIED) throw conflict();
    const kinds = new Set((record?.documents ?? []).map((doc) => doc.kind));
    const missing = subject.requiredKinds.filter((kind) => !kinds.has(kind));
    if (missing.length > 0) {
      throw new AppError(400, API_ERROR_CODES.DOCUMENTS_REQUIRED, {
        details: missing.map((kind) => ({
          path: `documents.${kind}`,
          code: VALIDATION_CODES.DOCUMENT_REQUIRED,
        })),
      });
    }

    const path = subject.path;
    await mongoose.connection.transaction(async (session) => {
      const result = await subject.Model.updateOne(
        { _id: subject.id, ...subject.filter, [`${path}.status`]: state },
        {
          $set: { [`${path}.status`]: PENDING, [`${path}.submittedAt`]: new Date() },
          $unset: {
            [`${path}.rejectionReason`]: '',
            [`${path}.reviewedAt`]: '',
            [`${path}.reviewedBy`]: '',
          },
        },
        { session },
      );
      if (result.matchedCount !== 1) throw conflict();
      await recordAudit(
        {
          action: AUDIT_ACTIONS.VERIFICATION_SUBMITTED,
          actor: actorId,
          entity: subject.entity,
          entityId: subject.id,
          ip,
          before: { status: state },
          after: { status: PENDING },
        },
        { session },
      );
    });
    return load(subject);
  }

  /**
   * Admin decision. `verify` only from `pending`; `reject` from `pending`, or from `verified`
   * to revoke. Anything else is 409 VERIFICATION_STATE_CONFLICT.
   * @param {{ subject: VerificationSubject, decision: string, reason?: string,
   *   adminId: string, ip: string }} input
   */
  async function decide({ subject, decision, reason, adminId, ip }) {
    const before = await load(subject);
    const state = before[subject.path]?.status ?? UNSUBMITTED;
    const approve = decision === VERIFICATION_DECISIONS.VERIFY;
    const allowedFrom = approve ? [PENDING] : [PENDING, VERIFIED];
    if (!allowedFrom.includes(state)) throw conflict();

    const path = subject.path;
    const next = approve ? VERIFIED : REJECTED;
    await mongoose.connection.transaction(async (session) => {
      const set = {
        [`${path}.status`]: next,
        [`${path}.reviewedAt`]: new Date(),
        [`${path}.reviewedBy`]: adminId,
      };
      const update = approve
        ? { $set: set, $unset: { [`${path}.rejectionReason`]: '' } }
        : { $set: { ...set, [`${path}.rejectionReason`]: reason } };
      const result = await subject.Model.updateOne(
        { _id: subject.id, ...subject.filter, [`${path}.status`]: state },
        update,
        { session },
      );
      if (result.matchedCount !== 1) throw conflict();
      await recordAudit(
        {
          action: approve
            ? AUDIT_ACTIONS.VERIFICATION_APPROVED
            : AUDIT_ACTIONS.VERIFICATION_REJECTED,
          actor: adminId,
          entity: subject.entity,
          entityId: subject.id,
          ip,
          before: { status: state },
          after: approve ? { status: next } : { status: next, reason },
        },
        { session },
      );
    });
    return load(subject);
  }

  /**
   * Read one document of a subject that the caller may already see.
   * @param {any} doc the loaded subject document
   * @param {string} path
   * @param {string} documentId
   */
  async function readDocument(doc, path, documentId) {
    if (!mongoose.isValidObjectId(documentId)) throw notFound();
    const entry = doc[path]?.documents?.find((item) => String(item._id) === documentId);
    if (!entry) throw notFound();
    let buffer;
    try {
      buffer = await storage.get(entry.storageKey);
    } catch (error) {
      throw new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE, { cause: error });
    }
    return { entry, buffer };
  }

  return { addDocument, removeDocument, submit, decide, readDocument, load };
}
