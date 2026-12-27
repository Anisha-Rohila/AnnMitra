/*
 * Donation and food-safety lists shared by the client and the server (PHASE-4 §3,
 * ADR-0015 D2). Every list is frozen. Values may be added later; stored values must stay valid.
 *
 * The categories are the owner-approved list of 2026-12-20. The proposed change P1
 * (`cooked_gravy_dish`, `cooked_dry_dish`) is pending (ADR-0015 §8 item 2) and is deliberately
 * not here.
 */

/** @readonly */
export const FOOD_CATEGORIES = Object.freeze({
  COOKED_MEAL: 'cooked_meal',
  BREAD_ROTI: 'bread_roti',
  RICE_GRAINS: 'rice_grains',
  SWEETS_BAKERY: 'sweets_bakery',
  DAIRY: 'dairy',
  RAW_PRODUCE: 'raw_produce',
  PACKAGED_SEALED: 'packaged_sealed',
});
export const ALL_FOOD_CATEGORIES = Object.freeze(Object.values(FOOD_CATEGORIES));

/** One storage condition per donation (ADR-0015 D2). @readonly */
export const STORAGE_CONDITIONS = Object.freeze({
  ROOM_TEMPERATURE: 'room_temperature',
  HOT_HELD: 'hot_held',
  REFRIGERATED: 'refrigerated',
  FROZEN: 'frozen',
});
export const ALL_STORAGE_CONDITIONS = Object.freeze(Object.values(STORAGE_CONDITIONS));

/** Storage conditions a package label can state (ADR-0015 D10). */
export const LABEL_STORAGE_CONDITIONS = Object.freeze([
  STORAGE_CONDITIONS.ROOM_TEMPERATURE,
  STORAGE_CONDITIONS.REFRIGERATED,
  STORAGE_CONDITIONS.FROZEN,
]);

export const DONATION_DIETS = Object.freeze(['veg', 'non_veg']);

/**
 * Photo count and size per listing (ADR-0015 D5). One definition for the client's early check
 * and the server's decision, so the two cannot drift.
 */
export const DONATION_PHOTO_LIMITS = Object.freeze({ maxFiles: 4, maxBytes: 5 * 1024 * 1024 });

export const QUANTITY_UNITS = Object.freeze(['kg', 'litres', 'pieces', 'plates', 'packets']);

/** The eight allergen groups of FSS (Labelling and Display) Regulations 2020, Reg 5(14). */
export const ALLERGENS = Object.freeze([
  'gluten_cereals',
  'crustacean',
  'milk',
  'egg',
  'fish',
  'nut',
  'soy',
  'sulphite',
]);

/** `unknown` is the form's initial value and is never accepted for posting. @readonly */
export const ALLERGEN_STATUS = Object.freeze({
  DECLARED: 'declared',
  NONE: 'none',
  UNKNOWN: 'unknown',
});

/** Recorded for Phase 7; Phase 4 makes no decision or claim from them (ADR-0015 D2). */
export const INGREDIENT_FLAGS = Object.freeze([
  'meat',
  'fish_seafood',
  'egg',
  'dairy',
  'onion_garlic',
  'chocolate_cocoa',
  'grapes_raisins',
  'artificial_sweetener',
  'alcohol',
  'caffeine',
  'bones',
  'high_salt',
  'high_sugar',
  'high_spice',
]);
export const INGREDIENT_FLAG_VALUES = Object.freeze(['yes', 'no', 'unknown']);

/** @readonly */
export const DONATION_STATUS = Object.freeze({
  LISTED: 'listed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  // Phase 5 (ADR-0016 §4, decisions 2, 9 and 15–16).
  ACCEPTED: 'accepted',
  REVIEW_REQUIRED: 'review_required',
  UNALLOCATED: 'unallocated',
});
export const ALL_DONATION_STATUSES = Object.freeze(Object.values(DONATION_STATUS));

/** How a rule limits a listing (PHASE-4 §3.1). @readonly */
export const RULE_BASIS = Object.freeze({
  MAX_HOURS_SINCE_PREPARATION: 'max_hours_since_preparation',
  LABEL_USE_BY_DATE: 'label_use_by_date',
});
export const ALL_RULE_BASES = Object.freeze(Object.values(RULE_BASIS));

/**
 * The possible Use-by cut-offs (ADR-0015 Q12). The validator receives one of these as an argument;
 * no default is chosen in shared code. The owner approved `start_of_day` on 2026-12-22; the
 * server's constant `USE_BY_CUTOFF` holds it.
 * - `start_of_day`: the limit is 00:00 Asia/Kolkata at the start of the Use-by date (approved).
 * - `end_of_day`: the limit is 00:00 Asia/Kolkata at the end of the Use-by date (not chosen).
 * @readonly
 */
export const USE_BY_CUTOFF_POLICIES = Object.freeze({
  START_OF_DAY: 'start_of_day',
  END_OF_DAY: 'end_of_day',
});

export const DONATION_LIMITS = Object.freeze({
  itemsMax: 20,
  itemNameMax: 80,
  quantityMax: 100_000,
  servingsMax: 10_000,
  estKgMax: 5_000,
  notesMax: 500,
  batchNumberMax: 40,
  temperatureMinC: -30,
  temperatureMaxC: 100,
  /** `preparedAt` may be at most this far in the future (client clock skew). */
  preparedAtSkewMs: 5 * 60 * 1000,
  declarationVersionMax: 40,
  /**
   * Largest `data` part of `POST /donations`, in UTF-8 bytes (the server's multer `fieldSize`).
   * The form sends `createDonationSchema`'s parsed output, whose JSON is at most 38,108 bytes:
   * every field at its maximum, with text made of characters that JSON escapes to 6 bytes
   * (`\u0001`); Devanagari text at every maximum is 26,888 bytes. 40 KiB is that maximum rounded
   * up. A shared test recomputes it, so a schema change that outgrows this limit fails. (Raw
   * input can be longer, as text is trimmed before its length is checked and JSON may hold any
   * amount of whitespace; such a request gets `DATA_TOO_LARGE`.)
   */
  dataMaxBytes: 40 * 1024,
});

export const RULE_LIMITS = Object.freeze({
  maxHoursMax: 72,
  citationsMax: 5,
  citationTextMax: 200,
  urlMax: 500,
  rationaleMax: 1000,
  approvalReferenceMax: 200,
});

/**
 * Field and safety codes added in Phase 4 (PHASE-4 §4, §6). Kept apart from the Phase 1–3
 * `VALIDATION_CODES`, which are unchanged; the Phase 4 server must add these to the codes its
 * `validate` middleware passes through. Generic codes (`REQUIRED`, `INVALID_TYPE`,
 * `TEXT_INVALID`, `NUMBER_INVALID`, …) are reused from `VALIDATION_CODES`.
 * @readonly
 */
export const DONATION_VALIDATION_CODES = Object.freeze({
  CATEGORY_INVALID: 'CATEGORY_INVALID',
  STORAGE_INVALID: 'STORAGE_INVALID',
  UNIT_INVALID: 'UNIT_INVALID',
  ALLERGEN_INVALID: 'ALLERGEN_INVALID',
  ALLERGENS_REQUIRED: 'ALLERGENS_REQUIRED',
  INGREDIENT_FLAG_INVALID: 'INGREDIENT_FLAG_INVALID',
  DATE_INVALID: 'DATE_INVALID',
  ITEMS_INVALID: 'ITEMS_INVALID',
  PACKAGED_DETAILS_REQUIRED: 'PACKAGED_DETAILS_REQUIRED',
  PACKAGED_DETAILS_NOT_ALLOWED: 'PACKAGED_DETAILS_NOT_ALLOWED',
  PACKAGE_CONFIRMATION_REQUIRED: 'PACKAGE_CONFIRMATION_REQUIRED',
  PACKAGE_STORAGE_MISMATCH: 'PACKAGE_STORAGE_MISMATCH',
  USE_BY_DATE_REQUIRED: 'USE_BY_DATE_REQUIRED',
  USE_BY_DATE_PASSED: 'USE_BY_DATE_PASSED',
  SAFETY_RULE_MISSING: 'SAFETY_RULE_MISSING',
  PREPARED_AT_REQUIRED: 'PREPARED_AT_REQUIRED',
  PREPARED_AT_FUTURE: 'PREPARED_AT_FUTURE',
  SAFE_UNTIL_PAST: 'SAFE_UNTIL_PAST',
  SAFE_UNTIL_EXCEEDS_RULE: 'SAFE_UNTIL_EXCEEDS_RULE',
  PICKUP_WINDOW_INVALID: 'PICKUP_WINDOW_INVALID',
  PICKUP_WINDOW_ENDED: 'PICKUP_WINDOW_ENDED',
  PICKUP_WINDOW_AFTER_SAFE_UNTIL: 'PICKUP_WINDOW_AFTER_SAFE_UNTIL',
  DECLARATION_REQUIRED: 'DECLARATION_REQUIRED',
  DECLARATION_VERSION_INVALID: 'DECLARATION_VERSION_INVALID',
  /** The listing's `data` part is over `DONATION_LIMITS.dataMaxBytes`. */
  DATA_TOO_LARGE: 'DATA_TOO_LARGE',
  BASIS_INVALID: 'BASIS_INVALID',
  MAX_HOURS_INVALID: 'MAX_HOURS_INVALID',
  CITATIONS_INVALID: 'CITATIONS_INVALID',
  URL_INVALID: 'URL_INVALID',
  APPROVAL_REFERENCE_REQUIRED: 'APPROVAL_REFERENCE_REQUIRED',
});

/**
 * Top-level Phase 4 error codes (PHASE-4 §6), apart from the Phase 1–3 `API_ERROR_CODES`.
 * @readonly
 */
export const DONATION_API_ERROR_CODES = Object.freeze({
  RULE_STATE_CONFLICT: 'RULE_STATE_CONFLICT',
  CITATION_BINDING_REQUIRED: 'CITATION_BINDING_REQUIRED',
  DONATION_STATE_CONFLICT: 'DONATION_STATE_CONFLICT',
  ORGANIZATION_NOT_VERIFIED: 'ORGANIZATION_NOT_VERIFIED',
  // The same Idempotency-Key was sent again with a different request (data or photos).
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
});
