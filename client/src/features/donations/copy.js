import { DONATION_VALIDATION_CODES as CODES, RULE_LIMITS } from '@annmitra/shared';

/*
 * English copy for the Phase 4 donation and rule components (ADR-0015 D15). Kept here, not in
 * `i18n/locales/en.js` (only the nav label is there, from patch 4): adding keys there is a change to an
 * approved Phase 2–3 file and makes the i18n coverage test require Hindi/Punjabi review
 * (ADR-0009). Batch 7 integration moves these strings into `en.js`.
 *
 * Rules (ADR-0015 D15, tested in copy.test.js):
 * - Never call food "safe", "verified", "certified", "approved" or "checked".
 * - `safeUntil` is the "donor-declared use-by time"; a package's date is its "label Use-by date".
 * - Best Before is never presented as a deadline.
 */

export const DISCLAIMER =
  'Donor-declared. AnnMitra does not inspect, test, certify or guarantee food safety.';

export const CATEGORY_LABELS = Object.freeze({
  cooked_meal: 'Cooked meal',
  bread_roti: 'Bread or roti',
  rice_grains: 'Rice or grains',
  sweets_bakery: 'Sweets or bakery',
  dairy: 'Dairy',
  raw_produce: 'Raw produce',
  packaged_sealed: 'Sealed packaged food',
});

export const STORAGE_LABELS = Object.freeze({
  room_temperature: 'Room temperature',
  hot_held: 'Kept hot',
  refrigerated: 'Refrigerated',
  frozen: 'Frozen',
});

export const ALLERGEN_LABELS = Object.freeze({
  gluten_cereals: 'Cereals with gluten',
  crustacean: 'Crustaceans',
  milk: 'Milk',
  egg: 'Egg',
  fish: 'Fish',
  nut: 'Tree nuts or peanuts',
  soy: 'Soy',
  sulphite: 'Sulphite',
});

export const LABELS = Object.freeze({
  safeUntil: 'Donor-declared use-by time',
  useBy: 'Label Use-by / Expiry date',
  bestBefore: 'Label Best before date (not used to decide eligibility)',
  labelStorage: 'Storage condition printed on the label',
  unopened: 'The pack is unopened, with its complete original label',
  storedAsLabelled: 'It has been kept as the label directs',
  photos: 'Photos (1 to 4, JPEG or PNG)',
  removePhoto: (index) => `Remove photo ${index}`,
  addPhoto: '+ Add photo',
  pairUnavailable: 'Not accepted yet: no active rule for this food and storage',
  approvalReference: 'Owner approval reference',
  approvalReferenceHint:
    'Name the recorded owner approval, for example "ADR-0015 §8 C2, approved 2027-01-15". This records who approved; it is not checked by the software.',
  activate: 'Activate rule',
  cancel: 'Cancel',
  confirmActivation: 'Activate this rule?',
  expired: 'The donor-declared use-by time has passed.',
});

/** Messages for the codes the safety check and schemas can return. */
export const CODE_MESSAGES = Object.freeze({
  [CODES.SAFETY_RULE_MISSING]: 'Not accepted yet: no active rule for this food and storage.',
  [CODES.USE_BY_DATE_REQUIRED]: 'Enter the Use-by or Expiry date printed on the label.',
  [CODES.USE_BY_DATE_PASSED]: 'The label Use-by date has been reached.',
  [CODES.PACKAGE_STORAGE_MISMATCH]:
    'The storage you chose does not match the storage printed on the label.',
  [CODES.PACKAGE_CONFIRMATION_REQUIRED]: 'Confirm both statements about the pack.',
  [CODES.PREPARED_AT_REQUIRED]: 'Enter when the food was prepared.',
  [CODES.PREPARED_AT_FUTURE]: 'The preparation time is in the future.',
  [CODES.SAFE_UNTIL_PAST]: 'The donor-declared use-by time must be in the future.',
  [CODES.SAFE_UNTIL_EXCEEDS_RULE]:
    'The donor-declared use-by time is later than the rule allows. Choose an earlier time.',
  [CODES.PICKUP_WINDOW_INVALID]: 'The pickup window must end after it starts.',
  [CODES.PICKUP_WINDOW_ENDED]: 'The pickup window has already ended.',
  [CODES.PICKUP_WINDOW_AFTER_SAFE_UNTIL]:
    'The pickup window must end by the donor-declared use-by time.',
  [CODES.DECLARATION_REQUIRED]: 'Accept the declaration to continue.',
  [CODES.DECLARATION_VERSION_INVALID]:
    'Posting is not available yet: no donor declaration has been approved.',
  [CODES.ITEMS_INVALID]: 'Add at least one item.',
  [CODES.ALLERGENS_REQUIRED]: 'Say whether the item contains allergens.',
  [CODES.APPROVAL_REFERENCE_REQUIRED]: 'Enter the owner approval reference.',
  [CODES.MAX_HOURS_INVALID]: `Enter a number of hours above 0 and at most ${RULE_LIMITS.maxHoursMax}.`,
  [CODES.CITATIONS_INVALID]: `Add between 1 and ${RULE_LIMITS.citationsMax} citations.`,
  REQUIRED: 'This is required.',
  DONATION_STATE_CONFLICT: 'This listing has already been cancelled or its use-by time has passed.',
  NOT_FOUND: 'This listing no longer exists.',
  IDEMPOTENCY_KEY_REUSED:
    'This listing was already submitted with different details. Start a new listing.',
  CITATION_BINDING_REQUIRED: 'Add at least one binding citation before activating this rule.',
  RULE_STATE_CONFLICT: 'This rule changed since you opened it. Reload and try again.',
  NUMBER_INVALID: 'Enter a valid number.',
  TEXT_INVALID: 'This text is too long or not allowed.',
  [CODES.DATA_TOO_LARGE]: 'This listing is too long. Remove some items or shorten the notes.',
  LOCATION_INVALID: 'Enter a location in India.',
  POSTAL_CODE_INVALID: 'Enter a 6-digit PIN code.',
  PHOTOS_REQUIRED: 'Add at least one photo.',
  FILE_TYPE_NOT_ALLOWED: 'Only JPEG and PNG photos can be added.',
  PHOTO_HEIC_NOT_SUPPORTED:
    'HEIC photos are not supported. Set your camera to "Most compatible" or take a screenshot.',
  FILE_TOO_LARGE: 'Each photo must be 5 MB or smaller.',
  PHOTO_LIMIT: 'Add at most 4 photos.',
  IMAGE_INVALID: 'This photo could not be read. Try another photo.',
  OUTSIDE_SERVICE_AREA: 'This location is outside the area AnnMitra currently serves.',
  STORAGE_UNAVAILABLE: 'Photos cannot be saved or shown right now. Try again later.',
  UPLOAD_TIMEOUT:
    'Your photos took too long to upload. Please check your internet connection and try again.',
  ORGANIZATION_NOT_VERIFIED: 'Your organisation must be verified before you can post food.',
});

/** Field message for a code: no code → undefined (no error shown); unknown → generic. */
export const messageFor = (code) =>
  code ? (CODE_MESSAGES[code] ?? 'Check this field.') : undefined;

/** Fallback for a failed request whose code has no message here (network, 5xx, 429, …). */
export const REQUEST_FAILED = 'That did not work. Try again.';

/**
 * Message for a whole failed request: the known message, else `REQUEST_FAILED`. Never the
 * field fallback, which would point at a field that does not exist.
 * @param {string | undefined} code
 */
export const requestMessageFor = (code) => (code && CODE_MESSAGES[code]) || REQUEST_FAILED;

/** Post-food form copy (English only; ADR-0009 gates other locales). */
export const FORM_LABELS = Object.freeze({
  item: (n) => `Item ${n}`,
  itemName: 'What is it?',
  category: 'Type of food',
  choose: 'Choose…',
  diet: 'Diet',
  diets: Object.freeze({ veg: 'Vegetarian', non_veg: 'Non-vegetarian' }),
  quantity: 'Quantity',
  unit: 'Unit',
  units: Object.freeze({
    kg: 'kg',
    litres: 'litres',
    pieces: 'pieces',
    plates: 'plates',
    packets: 'packets',
  }),
  allergens: 'Allergens',
  allergenStatus: Object.freeze({ declared: 'Contains allergens', none: 'No known allergens' }),
  ingredientFlags: 'Ingredients (optional)',
  flags: Object.freeze({
    meat: 'Meat',
    fish_seafood: 'Fish or seafood',
    egg: 'Egg',
    dairy: 'Dairy',
    onion_garlic: 'Onion or garlic',
    chocolate_cocoa: 'Chocolate or cocoa',
    grapes_raisins: 'Grapes or raisins',
    artificial_sweetener: 'Artificial sweetener',
    alcohol: 'Alcohol',
    caffeine: 'Caffeine',
    bones: 'Bones',
    high_salt: 'High salt',
    high_sugar: 'High sugar',
    high_spice: 'High spice',
  }),
  notSaid: 'Not said',
  yes: 'Yes',
  no: 'No',
  unknown: 'Not sure',
  removeItem: (n) => `Remove item ${n}`,
  addItem: 'Add another item',
  storage: 'How is the food kept now?',
  servings: 'About how many people can it feed?',
  estKg: 'Estimated weight (kg)',
  preparedAt: 'When was it prepared?',
  istHint: 'Indian Standard Time.',
  pickupStart: 'Pickup from',
  pickupEnd: 'Pickup until',
  address: 'Pickup address',
  addressFields: Object.freeze({
    line1: 'Address',
    landmark: 'Landmark',
    city: 'City',
    state: 'State',
    postalCode: 'PIN code',
  }),
  lat: 'Latitude',
  lng: 'Longitude',
  notes: 'Notes for the collector (optional)',
  acceptDeclaration: 'I accept this declaration',
  post: 'Post listing',
  sectionItems: '1. Photos and items',
  sectionSafety: '2. Storage and timing',
  sectionPickup: '3. Pickup details',
  sectionReview: '4. Review',
  reviewServings: 'Can feed about',
  reviewPeople: (n) => `${n} ${n === 1 ? 'person' : 'people'}`,
  reviewUseByTime: 'Donor-declared use-by time (IST)',
  reviewSafeHint: 'The active rule may limit this time. You can shorten it.',
  reviewClosed: 'Posting is closed: no active rule or approved declaration.',
  reviewPickup: 'Pickup from',
  reviewPrivacy: 'Only the collector who accepts sees the exact address.',
  reviewNotSet: 'Not set yet',
  fixErrors: (n) => (n === 1 ? 'Fix 1 problem to continue.' : `Fix ${n} problems to continue.`),
  noRules: 'Posting is not available yet: no food and storage combination has an active rule.',
  notConnected: 'Posting is not available yet: sending listings is not switched on.',
});
