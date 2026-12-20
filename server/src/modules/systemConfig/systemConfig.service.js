import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  SYSTEM_CONFIG_DEFINITIONS,
  SYSTEM_CONFIG_KEYS,
  VALIDATION_CODES,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { recordAudit } from '../audit/audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { SystemConfig } from './systemConfig.model.js';

/*
 * Admin-configurable settings (ARCHITECTURE §10, PHASE-3 §5). A key without a stored
 * document uses its default. Read-only keys are always their derived value.
 */

const has = (key) => Object.hasOwn(SYSTEM_CONFIG_DEFINITIONS, key);

/** Every setting with its effective value and metadata, for the admin screen. */
export async function listSettings() {
  const stored = await SystemConfig.find({
    key: mongoose.trusted({ $in: [...SYSTEM_CONFIG_KEYS] }),
  }).lean();
  const byKey = new Map(stored.map((doc) => [doc.key, doc]));
  return SYSTEM_CONFIG_KEYS.map((key) => {
    const definition = SYSTEM_CONFIG_DEFINITIONS[key];
    const doc = definition.readOnly ? undefined : byKey.get(key);
    return {
      key,
      value: doc ? doc.value : definition.default,
      default: definition.default,
      isDefault: !doc,
      provisional: definition.provisional,
      readOnly: definition.readOnly,
      usedFromPhase: definition.usedFromPhase,
      updatedAt: doc?.updatedAt ?? null,
    };
  });
}

/**
 * The effective value of one key.
 * @param {string} key
 */
export async function getSetting(key) {
  if (!has(key)) throw new Error(`Unknown setting: ${key}`);
  const definition = SYSTEM_CONFIG_DEFINITIONS[key];
  if (definition.readOnly) return definition.default;
  const doc = await SystemConfig.findOne({ key }).lean();
  return doc ? doc.value : definition.default;
}

/** `GET /config/public`: the settings the signed-out client needs (i18n gate, pilot). */
export async function publicSettings() {
  const keys = SYSTEM_CONFIG_KEYS.filter((key) => SYSTEM_CONFIG_DEFINITIONS[key].public);
  const values = await Promise.all(keys.map((key) => getSetting(key)));
  const settings = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  return {
    i18n: { publishedLocales: settings['i18n.publishedLocales'] },
    pilot: {
      name: settings['pilot.name'],
      center: settings['pilot.center'],
      serviceRadiusKm: settings['pilot.serviceRadiusKm'],
    },
  };
}

/**
 * Change one setting. Unknown key: 404; read-only: 409 CONFIG_READ_ONLY; invalid value: 400
 * VALIDATION_ERROR with `value` / `CONFIG_VALUE_INVALID`. Audited with the old and new value
 * (settings are not personal data).
 * @param {{ key: string, value: unknown, adminId: string, ip: string }} input
 */
export async function updateSetting({ key, value, adminId, ip }) {
  if (!has(key)) throw new AppError(404, API_ERROR_CODES.NOT_FOUND);
  const definition = SYSTEM_CONFIG_DEFINITIONS[key];
  if (definition.readOnly) throw new AppError(409, API_ERROR_CODES.CONFIG_READ_ONLY);
  const parsed = definition.schema.safeParse(value);
  if (!parsed.success) {
    throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
      details: [{ path: 'value', code: VALIDATION_CODES.CONFIG_VALUE_INVALID }],
    });
  }
  await mongoose.connection.transaction(async (session) => {
    const previous = await SystemConfig.findOne({ key }).session(session).lean();
    const doc = await SystemConfig.findOneAndUpdate(
      { key },
      { $set: { value: parsed.data, updatedBy: adminId } },
      { upsert: true, returnDocument: 'after', session },
    );
    await recordAudit(
      {
        action: AUDIT_ACTIONS.CONFIG_UPDATED,
        actor: adminId,
        entity: AUDIT_ENTITIES.SYSTEM_CONFIG,
        entityId: doc._id,
        ip,
        before: { key, value: previous ? previous.value : definition.default },
        after: { key, value: parsed.data },
      },
      { session },
    );
  });
  return (await listSettings()).find((setting) => setting.key === key);
}
