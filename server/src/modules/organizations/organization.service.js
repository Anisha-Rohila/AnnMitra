import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  ORGANIZATION_IDENTITY_FIELDS,
  REQUIRED_DOCUMENTS_BY_TYPE,
  VERIFICATION_STATUS,
  organizationTypeForUser,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { User } from '../users/user.model.js';
import { toPoint } from '../verification/verification.schema.js';
import { resetUpdate } from '../verification/verification.service.js';
import { Organization } from './organization.model.js';

/** Turn API values into stored values (location → GeoJSON). */
function toStored(key, value) {
  return key === 'location' ? toPoint(value) : value;
}

/** Comparable form of a stored or API value. */
function comparable(key, value) {
  if (value === undefined || value === null) return null;
  if (key === 'location') return JSON.stringify(value.coordinates ?? toPoint(value).coordinates);
  if (key === 'address') {
    const { line1, line2 = null, city, state, postalCode } = value;
    return JSON.stringify({ line1, line2: line2 ?? null, city, state, postalCode });
  }
  if (Array.isArray(value)) return JSON.stringify([...value].sort());
  return JSON.stringify(value);
}

/**
 * The verification subject for an organisation (PHASE-3 §6).
 * @param {any} organization
 */
export function organizationSubject(organization) {
  return {
    Model: Organization,
    id: organization._id,
    path: 'verification',
    entity: AUDIT_ENTITIES.ORGANIZATION,
    requiredKinds: REQUIRED_DOCUMENTS_BY_TYPE[organization.type],
  };
}

/**
 * Organisation profiles owned by NGO, partner and donor users (PHASE-3 §5).
 */
export function createOrganizationService() {
  /** @param {{ _id: unknown }} user */
  const findMine = (user) => Organization.findOne({ owner: user._id });

  /** @param {any} user */
  async function requireMine(user) {
    const organization = await findMine(user);
    if (!organization) throw new AppError(409, API_ERROR_CODES.ORGANIZATION_REQUIRED);
    return organization;
  }

  /**
   * Create the caller's organisation. 409 ORGANIZATION_EXISTS when there already is one,
   * including when two requests race (the unique owner index decides).
   * @param {{ user: any, body: Record<string, unknown>, ip: string }} input
   */
  async function create({ user, body, ip }) {
    const type = organizationTypeForUser(user);
    if (!type) throw new AppError(403, API_ERROR_CODES.ORGANIZATION_NOT_APPLICABLE);
    const fields = Object.fromEntries(
      Object.entries(body).map(([key, value]) => [key, toStored(key, value)]),
    );
    let created;
    try {
      await mongoose.connection.transaction(async (session) => {
        [created] = await Organization.create([{ ...fields, owner: user._id, type }], {
          session,
        });
        await User.updateOne(
          { _id: user._id },
          { $set: { organization: created._id } },
          { session },
        );
        await recordAudit(
          {
            action: AUDIT_ACTIONS.ORGANIZATION_CREATED,
            actor: user._id,
            entity: AUDIT_ENTITIES.ORGANIZATION,
            entityId: created._id,
            ip,
            after: { type, fields: Object.keys(body).sort() },
          },
          { session },
        );
      });
    } catch (error) {
      if (error?.code === 11000) throw new AppError(409, API_ERROR_CODES.ORGANIZATION_EXISTS);
      throw error;
    }
    return Organization.findById(created._id);
  }

  /**
   * Update the caller's organisation (PHASE-3 §6): identity fields are locked while pending,
   * and changing one on a verified organisation returns it to `unsubmitted`. Unchanged
   * values are ignored; `null` clears an optional field.
   * @param {{ user: any, body: Record<string, unknown>, ip: string }} input
   */
  async function update({ user, body, ip }) {
    const organization = await requireMine(user);
    const changed = Object.keys(body).filter(
      (key) => comparable(key, body[key]) !== comparable(key, organization[key]),
    );
    if (changed.length === 0) return organization;

    const state = organization.verification?.status ?? VERIFICATION_STATUS.UNSUBMITTED;
    const identityChanged = changed.some((key) => ORGANIZATION_IDENTITY_FIELDS.includes(key));
    if (identityChanged && state === VERIFICATION_STATUS.PENDING) {
      throw new AppError(409, API_ERROR_CODES.VERIFICATION_IN_PROGRESS);
    }
    const reset = identityChanged && state === VERIFICATION_STATUS.VERIFIED;

    const $set = {};
    const $unset = {};
    for (const key of changed) {
      if (body[key] === null) $unset[key] = '';
      else $set[key] = toStored(key, body[key]);
    }
    const updateDoc = {};
    if (reset) {
      const resetDoc = resetUpdate('verification');
      Object.assign($set, resetDoc.$set);
      Object.assign($unset, resetDoc.$unset);
    }
    if (Object.keys($set).length) updateDoc.$set = $set;
    if (Object.keys($unset).length) updateDoc.$unset = $unset;

    await mongoose.connection.transaction(async (session) => {
      const result = await Organization.updateOne(
        { _id: organization._id, 'verification.status': state },
        updateDoc,
        { session, runValidators: true },
      );
      if (result.matchedCount !== 1) {
        throw new AppError(409, API_ERROR_CODES.VERIFICATION_STATE_CONFLICT);
      }
      const audit = {
        actor: user._id,
        entity: AUDIT_ENTITIES.ORGANIZATION,
        entityId: organization._id,
        ip,
      };
      await recordAudit(
        { ...audit, action: AUDIT_ACTIONS.ORGANIZATION_UPDATED, after: { fields: changed.sort() } },
        { session },
      );
      if (reset) {
        await recordAudit(
          {
            ...audit,
            action: AUDIT_ACTIONS.VERIFICATION_RESET,
            before: { status: VERIFICATION_STATUS.VERIFIED },
          },
          { session },
        );
      }
    });
    return Organization.findById(organization._id);
  }

  return { findMine, requireMine, create, update };
}
