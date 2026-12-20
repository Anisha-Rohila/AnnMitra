import mongoose from 'mongoose';
import {
  AUTH_ERROR_CODES,
  REQUIRED_VOLUNTEER_DOCUMENTS,
  ROLES,
  VALIDATION_CODES,
  VERIFICATION_STATUS,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { fromPoint, toPoint, verificationToJSON } from '../verification/verification.schema.js';
import { User } from './user.model.js';

/**
 * The full profile of the signed-in user (`GET /users/me`, PHASE-3 §5): the Phase 1 user
 * object plus the Phase 3 fields. The volunteer ID check appears for volunteers only.
 * @param {any} user
 */
export function profileToJSON(user) {
  const profile = {
    ...user.toJSON(),
    location: fromPoint(user.location),
    organizationId: user.organization ? String(user.organization) : null,
    vehicleCapacityKg: user.vehicleCapacityKg ?? null,
  };
  if (user.role === ROLES.VOLUNTEER) {
    profile.idVerification = verificationToJSON(user.idVerification);
  }
  return profile;
}

/** The verification subject for a volunteer's ID check (PHASE-3 §6). */
export function volunteerSubject(userId) {
  return {
    Model: User,
    id: userId,
    path: 'idVerification',
    entity: AUDIT_ENTITIES.USER,
    requiredKinds: REQUIRED_VOLUNTEER_DOCUMENTS,
    filter: { role: ROLES.VOLUNTEER },
  };
}

/**
 * Give a volunteer created before Phase 3 an empty ID-check record, so conditional updates
 * on `idVerification.status` match. Idempotent.
 * @param {unknown} userId
 */
export async function ensureIdVerification(userId) {
  await User.updateOne(
    {
      _id: userId,
      role: ROLES.VOLUNTEER,
      idVerification: mongoose.trusted({ $exists: false }),
    },
    { $set: { idVerification: { status: VERIFICATION_STATUS.UNSUBMITTED, documents: [] } } },
  );
}

/**
 * `PATCH /users/me`. `vehicleCapacityKg` is for volunteers only. Writes the changed field
 * names, never their values, to the audit log.
 * @param {{ user: any, body: Record<string, unknown>, ip: string }} input
 */
export async function updateProfile({ user, body, ip }) {
  if (body.vehicleCapacityKg !== undefined && user.role !== ROLES.VOLUNTEER) {
    throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
      details: [{ path: 'vehicleCapacityKg', code: VALIDATION_CODES.FIELD_NOT_ALLOWED }],
    });
  }
  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    if (value === null) $unset[key] = '';
    else $set[key] = key === 'location' ? toPoint(value) : value;
  }
  const fields = [...Object.keys($set), ...Object.keys($unset)].sort();
  const update = {};
  if (fields.some((key) => key in $set)) update.$set = $set;
  if (fields.some((key) => key in $unset)) update.$unset = $unset;

  await mongoose.connection.transaction(async (session) => {
    await User.updateOne({ _id: user._id }, update, { session, runValidators: true });
    await recordAudit(
      {
        action: AUDIT_ACTIONS.PROFILE_UPDATED,
        actor: user._id,
        entity: AUDIT_ENTITIES.USER,
        entityId: user._id,
        ip,
        after: { fields },
      },
      { session },
    );
  });
  return User.findById(user._id);
}
