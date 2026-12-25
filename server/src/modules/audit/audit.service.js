import { isIP } from 'node:net';
import mongoose from 'mongoose';
import { AuditLog } from './auditLog.model.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  AUDIT_SYSTEM_IP,
  AUDIT_SYSTEM_IP_ACTIONS,
  AUDIT_UNKNOWN_ENTITY_ID,
} from './audit.constants.js';
import { InvalidAuditEntryError, sanitizeAuditData } from './audit.sanitize.js';

/*
 * The only writer of AuditLog (PHASE-1 §6, D-f). It never uses `AuditLog.collection` or the
 * `{ middleware: false }` option, both of which are prohibited for AuditLog.
 */

const KNOWN_ACTIONS = new Set(Object.values(AUDIT_ACTIONS));
const KNOWN_ENTITIES = new Set(Object.values(AUDIT_ENTITIES));
const ENTITY_ID_MAX_LENGTH = 64;

/**
 * @typedef {{
 *   action: string,
 *   entity: string,
 *   entityId: string | mongoose.Types.ObjectId,
 *   actor?: string | mongoose.Types.ObjectId,
 *   before?: unknown,
 *   after?: unknown,
 *   ip: string,
 * }} AuditEntryInput
 */

/** @param {unknown} value */
function toObjectId(value) {
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value)) {
    return new mongoose.Types.ObjectId(value);
  }
  return null;
}

/**
 * Validate and sanitise an entry. Pure: writes nothing.
 * @param {AuditEntryInput} input
 * @returns {Record<string, unknown>} the document to insert
 * @throws {InvalidAuditEntryError}
 */
export function buildAuditEntry(input) {
  if (typeof input !== 'object' || input === null) {
    throw new InvalidAuditEntryError('INVALID_ENTRY', '(entry)');
  }
  const { action, entity, entityId, actor, before, after, ip } = input;

  if (!KNOWN_ACTIONS.has(action)) throw new InvalidAuditEntryError('UNKNOWN_ACTION', 'action');
  if (!KNOWN_ENTITIES.has(entity)) throw new InvalidAuditEntryError('UNKNOWN_ENTITY', 'entity');

  const id = entityId instanceof mongoose.Types.ObjectId ? entityId.toString() : entityId;
  if (typeof id !== 'string' || id.length === 0 || id.length > ENTITY_ID_MAX_LENGTH) {
    throw new InvalidAuditEntryError('INVALID_ENTITY_ID', 'entityId');
  }

  let actorId;
  if (actor !== undefined && actor !== null) {
    actorId = toObjectId(actor);
    if (actorId === null) throw new InvalidAuditEntryError('INVALID_ACTOR', 'actor');
  }

  // The sentinel is only for a failed login on an email with no account (decision A3).
  if (id === AUDIT_UNKNOWN_ENTITY_ID) {
    const isUnknownLogin =
      action === AUDIT_ACTIONS.LOGIN_FAILED &&
      entity === AUDIT_ENTITIES.USER &&
      actorId === undefined;
    if (!isUnknownLogin) throw new InvalidAuditEntryError('SENTINEL_NOT_ALLOWED', 'entityId');
  }

  // `'system'` is only for the allowlisted actions, which run without a request (decision A4,
  // ADR-0015 D17). Every other action needs the client's IPv4 or IPv6 address.
  const isSystemIp = ip === AUDIT_SYSTEM_IP && AUDIT_SYSTEM_IP_ACTIONS.includes(action);
  if (typeof ip !== 'string' || (!isSystemIp && isIP(ip) === 0)) {
    throw new InvalidAuditEntryError('INVALID_IP', 'ip');
  }
  // A system write is never attributed to a user (D17).
  if (isSystemIp && actorId !== undefined) {
    throw new InvalidAuditEntryError('SYSTEM_ACTOR_NOT_ALLOWED', 'actor');
  }

  const entry = { action, entity, entityId: id, ip };
  if (actorId !== undefined) entry.actor = actorId;
  const safeBefore = sanitizeAuditData(before, 'before');
  const safeAfter = sanitizeAuditData(after, 'after');
  if (safeBefore !== undefined) entry.before = safeBefore;
  if (safeAfter !== undefined) entry.after = safeAfter;
  return entry;
}

/**
 * Write exactly one audit entry. Throws on any problem and writes nothing (decisions A2,
 * A5). Pass `session` to include the write in a transaction (milestones 1.7 and 1.8).
 *
 * @param {AuditEntryInput} input
 * @param {{ session?: mongoose.ClientSession }} [options]
 * @returns {Promise<import('mongoose').Document>} the stored entry
 * @throws {InvalidAuditEntryError} for an invalid or unsafe entry
 */
export async function recordAudit(input, { session } = {}) {
  const entry = buildAuditEntry(input);
  const [created] = await AuditLog.create([entry], { session });
  return created;
}

/**
 * For writes whose failure must not change the HTTP response: above all a failed login,
 * which still answers 401 (decision A5). On failure it logs a safe operational error and
 * returns null.
 *
 * The log carries only the action (when it is a known one) and the error's name, reason
 * and code. It never contains the entry, its `before` / `after`, the email or any
 * credential.
 *
 * @param {AuditEntryInput} input
 * @param {{ logger: import('pino').Logger, session?: mongoose.ClientSession }} options
 * @returns {Promise<import('mongoose').Document | null>}
 */
export async function recordAuditBestEffort(input, { logger, session }) {
  try {
    return await recordAudit(input, { session });
  } catch (error) {
    const action = KNOWN_ACTIONS.has(input?.action) ? input.action : 'invalid';
    const err = { name: typeof error?.name === 'string' ? error.name : 'Error' };
    if (error instanceof InvalidAuditEntryError) err.reason = error.reason;
    if (typeof error?.code === 'string' || typeof error?.code === 'number') err.code = error.code;
    logger.error({ event: 'audit_write_failed', action, err }, 'Audit entry was not recorded');
    return null;
  }
}
