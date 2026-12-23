import {
  ALL_FOOD_CATEGORIES,
  ALL_STORAGE_CONDITIONS,
  DONATION_LIMITS,
  DONATION_VALIDATION_CODES as CODES,
  RULE_BASIS,
  RULE_LIMITS,
} from './constants.js';
import { useByLimit } from './dates.js';

/*
 * The food-safety validator (PHASE-4 §4, ADR-0015 D1, D10). Pure: it reads only its arguments.
 * It fails closed: an item without a usable active rule, a missing date or an unknown value
 * makes `ok` false. It never decides that food is safe; it only checks a listing against the
 * cited rules the owner has approved and an admin has activated.
 */

const HOUR_MS = 60 * 60 * 1000;

/** @param {unknown} value */
const isValidDate = (value) => value instanceof Date && !Number.isNaN(value.getTime());

/**
 * At least one citation marked binding (ADR-0015 D1, D16).
 * @param {{ citations?: Array<{ binding?: unknown }> }} rule
 */
export function hasBindingCitation(rule) {
  return Array.isArray(rule?.citations) && rule.citations.some((c) => c?.binding === true);
}

/**
 * A rule the validator may apply: active, with a binding citation and a well-formed limit.
 * Anything else is ignored, which makes the pair fail closed.
 * @param {any} rule
 */
function isUsableRule(rule) {
  if (rule?.active !== true || !hasBindingCitation(rule)) return false;
  if (!ALL_FOOD_CATEGORIES.includes(rule.category)) return false;
  if (!ALL_STORAGE_CONDITIONS.includes(rule.storage)) return false;
  if (rule.basis === RULE_BASIS.LABEL_USE_BY_DATE) return true;
  return (
    rule.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION &&
    typeof rule.maxHours === 'number' &&
    rule.maxHours > 0 &&
    rule.maxHours <= RULE_LIMITS.maxHoursMax
  );
}

/**
 * The latest allowed time for one item under one rule, or an error code.
 * Best Before is never read (ADR-0015 D10).
 * @returns {{ limit: Date } | { code: string }}
 */
function itemLimit(item, rule, { storage, preparedAt, now, useByCutoff }) {
  if (rule.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION) {
    if (!isValidDate(preparedAt)) return { code: CODES.PREPARED_AT_REQUIRED };
    return { limit: new Date(preparedAt.getTime() + rule.maxHours * HOUR_MS) };
  }
  const packaged = item.packaged;
  const limit = useByLimit(packaged?.useBy, useByCutoff);
  if (limit === null) return { code: CODES.USE_BY_DATE_REQUIRED };
  if (packaged.labelStorage !== storage) return { code: CODES.PACKAGE_STORAGE_MISMATCH };
  if (packaged.unopened !== true || packaged.storedAsLabelled !== true) {
    return { code: CODES.PACKAGE_CONFIRMATION_REQUIRED };
  }
  if (limit.getTime() <= now.getTime()) return { code: CODES.USE_BY_DATE_PASSED };
  return { limit };
}

/**
 * Check a listing against the active rules.
 *
 * @param {{
 *   items: Array<{ category: string, packaged?: { useBy?: string, labelStorage?: string,
 *     unopened?: boolean, storedAsLabelled?: boolean } }>,
 *   storage: string,
 *   preparedAt?: Date,
 *   safeUntil?: Date,
 *   pickupWindow?: { start: Date, end: Date },
 *   rules: Array<object>,
 *   now: Date,
 *   useByCutoff: string,
 * }} input `useByCutoff` is required: one of `USE_BY_CUTOFF_POLICIES` (ADR-0015 Q12)
 * @returns {{
 *   ok: boolean,
 *   maxSafeUntil: Date | null,
 *   appliedRules: Array<{ ruleId: unknown, version: unknown, basis: string, maxHours?: number }>,
 *   errors: Array<{ path: string, code: string }>,
 * }} `maxSafeUntil` is null unless every item has a limit
 * @throws {TypeError} when `now` is not a valid Date or the cut-off policy is missing
 */
export function checkDonationSafety({
  items,
  storage,
  preparedAt,
  safeUntil,
  pickupWindow,
  rules,
  now,
  useByCutoff,
}) {
  if (!isValidDate(now)) throw new TypeError('`now` must be a valid Date');
  useByLimit('2000-01-01', useByCutoff); // throws now, not only when a packaged item appears

  const errors = [];
  const appliedRules = new Map();
  const usableRules = Array.isArray(rules) ? rules.filter(isUsableRule) : [];
  const list = Array.isArray(items) ? items : [];
  let maxSafeUntil = null;
  let everyItemLimited = list.length > 0;

  if (list.length === 0) errors.push({ path: 'items', code: CODES.ITEMS_INVALID });

  list.forEach((item, index) => {
    const path = `items.${index}`;
    const matching = ALL_FOOD_CATEGORIES.includes(item?.category)
      ? usableRules.filter((rule) => rule.category === item.category && rule.storage === storage)
      : [];
    if (matching.length === 0) {
      errors.push({ path, code: CODES.SAFETY_RULE_MISSING });
      everyItemLimited = false;
      return;
    }
    // Several active rules for one pair cannot happen (unique index); if they do, all apply.
    for (const rule of matching) {
      const result = itemLimit(item, rule, { storage, preparedAt, now, useByCutoff });
      if ('code' in result) {
        errors.push({ path, code: result.code });
        everyItemLimited = false;
        continue;
      }
      if (maxSafeUntil === null || result.limit < maxSafeUntil) maxSafeUntil = result.limit;
      const id = rule._id ?? rule.id;
      appliedRules.set(String(id), {
        ruleId: id,
        version: rule.version,
        basis: rule.basis,
        ...(rule.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION && { maxHours: rule.maxHours }),
      });
    }
  });

  if (!everyItemLimited) maxSafeUntil = null;

  if (
    isValidDate(preparedAt) &&
    preparedAt.getTime() > now.getTime() + DONATION_LIMITS.preparedAtSkewMs
  ) {
    errors.push({ path: 'preparedAt', code: CODES.PREPARED_AT_FUTURE });
  }

  const hasSafeUntil = isValidDate(safeUntil);
  if (!hasSafeUntil) {
    errors.push({ path: 'safeUntil', code: CODES.DATE_INVALID });
  } else if (safeUntil.getTime() <= now.getTime()) {
    errors.push({ path: 'safeUntil', code: CODES.SAFE_UNTIL_PAST });
  } else if (maxSafeUntil !== null && safeUntil.getTime() > maxSafeUntil.getTime()) {
    errors.push({ path: 'safeUntil', code: CODES.SAFE_UNTIL_EXCEEDS_RULE });
  }

  const start = pickupWindow?.start;
  const end = pickupWindow?.end;
  if (!isValidDate(start) || !isValidDate(end) || start.getTime() >= end.getTime()) {
    errors.push({ path: 'pickupWindow', code: CODES.PICKUP_WINDOW_INVALID });
  } else if (end.getTime() <= now.getTime()) {
    errors.push({ path: 'pickupWindow', code: CODES.PICKUP_WINDOW_ENDED });
  } else if (hasSafeUntil && end.getTime() > safeUntil.getTime()) {
    errors.push({ path: 'pickupWindow', code: CODES.PICKUP_WINDOW_AFTER_SAFE_UNTIL });
  }

  return {
    ok: errors.length === 0 && maxSafeUntil !== null,
    maxSafeUntil,
    appliedRules: [...appliedRules.values()],
    errors,
  };
}
