import { describe, expect, it } from 'vitest';
import {
  ALLERGENS,
  DONATION_LIMITS,
  DONATION_VALIDATION_CODES as CODES,
  INGREDIENT_FLAGS,
  TEXT_MAX_LENGTH,
  VALIDATION_CODES,
  activateFoodSafetyRuleSchema,
  cancelDonationSchema,
  deactivateFoodSafetyRuleSchema,
  createDonationSchema,
  createFoodSafetyRuleSchema,
  createFoodSafetyRuleVersionSchema,
} from '../../src/index.js';
import { issuesOf, parseOk } from './helpers.js';

const item = {
  name: 'Veg pulao',
  category: 'cooked_meal',
  diet: 'veg',
  quantity: { value: 4, unit: 'kg' },
  allergens: { status: 'none', items: [] },
};
const packaged = {
  name: 'Biscuits',
  category: 'packaged_sealed',
  diet: 'veg',
  quantity: { value: 10, unit: 'packets' },
  allergens: { status: 'declared', items: ['gluten_cereals', 'milk'] },
  packaged: {
    useBy: '2027-01-12',
    bestBefore: '2027-03-01',
    labelStorage: 'room_temperature',
    batchNumber: 'B-42',
    unopened: true,
    storedAsLabelled: true,
  },
};
const donation = {
  items: [item],
  servings: 30,
  estKg: 4,
  storage: 'room_temperature',
  preparedAt: '2027-01-10T11:30:00+05:30',
  safeUntil: '2027-01-10T08:00:00Z',
  pickupWindow: { start: '2027-01-10T06:30:00Z', end: '2027-01-10T07:30:00Z' },
  location: { lat: 30.68, lng: 76.61 },
  address: { line1: 'CEC Landran', city: 'Landran', state: 'Punjab', postalCode: '140307' },
  declaration: { version: 'fixture-v1', accepted: true },
};
const withItem = (change) => ({ ...donation, items: [{ ...item, ...change }] });
const withPackaged = (change) => ({
  ...donation,
  items: [{ ...packaged, packaged: { ...packaged.packaged, ...change } }],
});

describe('createDonationSchema', () => {
  it('parses a complete listing, converts instants and fills ingredient flags', () => {
    const data = parseOk(createDonationSchema, donation);
    expect(data.preparedAt).toEqual(new Date('2027-01-10T06:00:00Z'));
    expect(data.safeUntil).toBeInstanceOf(Date);
    expect(Object.keys(data.items[0].ingredientFlags)).toEqual([...INGREDIENT_FLAGS]);
    expect(Object.values(data.items[0].ingredientFlags).every((v) => v === 'unknown')).toBe(true);
  });

  it('strips fields the server owns', () => {
    const data = parseOk(createDonationSchema, {
      ...donation,
      status: 'expired',
      donor: '64b000000000000000000000',
      safetyCheck: { rules: [] },
      declaration: { ...donation.declaration, acceptedAt: '2020-01-01T00:00:00Z' },
      items: [{ ...item, active: true }],
    });
    expect(data).not.toHaveProperty('status');
    expect(data).not.toHaveProperty('donor');
    expect(data).not.toHaveProperty('safetyCheck');
    expect(data.declaration).toEqual({ version: 'fixture-v1', accepted: true });
    expect(data.items[0]).not.toHaveProperty('active');
  });

  it('accepts a packaged-only listing without preparedAt and keeps Best Before as recorded data', () => {
    const data = parseOk(createDonationSchema, { ...withPackaged({}), preparedAt: undefined });
    expect(data.items[0].packaged.bestBefore).toBe('2027-03-01');
  });

  it.each([
    ['no items', { items: [] }, `items:${CODES.ITEMS_INVALID}`],
    ['21 items', { items: Array(21).fill(item) }, `items:${CODES.ITEMS_INVALID}`],
    ['items not an array', { items: 'x' }, `items:${CODES.ITEMS_INVALID}`],
    ['P1 category (pending)', null, `items.0.category:${CODES.CATEGORY_INVALID}`],
    ['unknown storage', { storage: 'ambient' }, `storage:${CODES.STORAGE_INVALID}`],
    ['servings 0', { servings: 0 }, `servings:${VALIDATION_CODES.NUMBER_INVALID}`],
    ['servings fraction', { servings: 1.5 }, `servings:${VALIDATION_CODES.NUMBER_INVALID}`],
    ['estKg above 5000', { estKg: 5001 }, `estKg:${VALIDATION_CODES.NUMBER_INVALID}`],
    ['estKg as string', { estKg: '4' }, `estKg:${VALIDATION_CODES.NUMBER_INVALID}`],
    [
      'missing preparedAt for cooked food',
      { preparedAt: undefined },
      `preparedAt:${CODES.PREPARED_AT_REQUIRED}`,
    ],
    [
      'local time without offset',
      { safeUntil: '2027-01-10T08:00:00' },
      `safeUntil:${CODES.DATE_INVALID}`,
    ],
    ['date-only safeUntil', { safeUntil: '2027-01-10' }, `safeUntil:${CODES.DATE_INVALID}`],
    ['numeric safeUntil', { safeUntil: 1_800_000_000_000 }, `safeUntil:${CODES.DATE_INVALID}`],
    ['missing safeUntil', { safeUntil: undefined }, `safeUntil:${VALIDATION_CODES.REQUIRED}`],
    [
      'missing pickup window',
      { pickupWindow: undefined },
      `pickupWindow:${VALIDATION_CODES.REQUIRED}`,
    ],
    [
      'location outside India',
      { location: { lat: 51.5, lng: -0.1 } },
      `location.lat:${VALIDATION_CODES.LOCATION_INVALID}`,
    ],
    [
      'bad postal code',
      { address: { ...donation.address, postalCode: '012345' } },
      `address.postalCode:${VALIDATION_CODES.POSTAL_CODE_INVALID}`,
    ],
    ['notes over 500', { notes: 'x'.repeat(501) }, `notes:${VALIDATION_CODES.TEXT_INVALID}`],
    ['temperature 101', { temperatureC: 101 }, `temperatureC:${VALIDATION_CODES.NUMBER_INVALID}`],
    [
      'declaration not ticked',
      { declaration: { version: 'fixture-v1', accepted: false } },
      `declaration.accepted:${CODES.DECLARATION_REQUIRED}`,
    ],
    [
      'declaration "true" string',
      { declaration: { version: 'fixture-v1', accepted: 'true' } },
      `declaration.accepted:${CODES.DECLARATION_REQUIRED}`,
    ],
    [
      'declaration missing',
      { declaration: undefined },
      `declaration:${CODES.DECLARATION_REQUIRED}`,
    ],
    [
      'declaration version empty',
      { declaration: { version: '', accepted: true } },
      `declaration.version:${CODES.DECLARATION_VERSION_INVALID}`,
    ],
    [
      'declaration version as object',
      { declaration: { version: { $ne: '' }, accepted: true } },
      `declaration.version:${CODES.DECLARATION_VERSION_INVALID}`,
    ],
  ])('refuses %s', (_, change, expected) => {
    const input =
      change === null ? withItem({ category: 'cooked_gravy_dish' }) : { ...donation, ...change };
    expect(issuesOf(createDonationSchema, input)).toContain(expected);
  });

  describe('items', () => {
    it.each([
      ['empty name', { name: '  ' }, `items.0.name:${VALIDATION_CODES.REQUIRED}`],
      ['name over 80', { name: 'x'.repeat(81) }, `items.0.name:${VALIDATION_CODES.TEXT_INVALID}`],
      ['unknown diet', { diet: 'vegan' }, `items.0.diet:${VALIDATION_CODES.DIET_INVALID}`],
      [
        'quantity 0',
        { quantity: { value: 0, unit: 'kg' } },
        `items.0.quantity.value:${VALIDATION_CODES.NUMBER_INVALID}`,
      ],
      [
        'quantity NaN',
        { quantity: { value: Number.NaN, unit: 'kg' } },
        `items.0.quantity.value:${VALIDATION_CODES.NUMBER_INVALID}`,
      ],
      [
        'unknown unit',
        { quantity: { value: 1, unit: 'tonnes' } },
        `items.0.quantity.unit:${CODES.UNIT_INVALID}`,
      ],
      [
        'allergens unknown',
        { allergens: { status: 'unknown', items: [] } },
        `items.0.allergens.status:${CODES.ALLERGENS_REQUIRED}`,
      ],
      [
        'allergens missing',
        { allergens: undefined },
        `items.0.allergens:${VALIDATION_CODES.REQUIRED}`,
      ],
      [
        'declared without any',
        { allergens: { status: 'declared', items: [] } },
        `items.0.allergens.items:${CODES.ALLERGEN_INVALID}`,
      ],
      [
        'none with some',
        { allergens: { status: 'none', items: ['milk'] } },
        `items.0.allergens.items:${CODES.ALLERGEN_INVALID}`,
      ],
      [
        'unknown allergen',
        { allergens: { status: 'declared', items: ['peanut_butter'] } },
        `items.0.allergens.items.0:${CODES.ALLERGEN_INVALID}`,
      ],
      [
        'unknown ingredient flag',
        { ingredientFlags: { gluten: 'yes' } },
        `items.0.ingredientFlags:${CODES.INGREDIENT_FLAG_INVALID}`,
      ],
      [
        'bad flag value',
        { ingredientFlags: { meat: 'maybe' } },
        `items.0.ingredientFlags.meat:${CODES.INGREDIENT_FLAG_INVALID}`,
      ],
      [
        'packaged data on cooked food',
        { packaged: packaged.packaged },
        `items.0.packaged:${CODES.PACKAGED_DETAILS_NOT_ALLOWED}`,
      ],
    ])('refuses %s', (_, change, expected) => {
      expect(issuesOf(createDonationSchema, withItem(change))).toContain(expected);
    });

    it('de-duplicates declared allergens', () => {
      const data = parseOk(
        createDonationSchema,
        withItem({ allergens: { status: 'declared', items: ['milk', 'milk'] } }),
      );
      expect(data.items[0].allergens.items).toEqual(['milk']);
    });
  });

  describe('packaged items (ADR-0015 D10)', () => {
    it.each([
      [
        'no label data',
        { packaged: undefined },
        `items.0.packaged:${CODES.PACKAGED_DETAILS_REQUIRED}`,
      ],
    ])('refuses %s', (_, change, expected) => {
      expect(
        issuesOf(createDonationSchema, { ...donation, items: [{ ...packaged, ...change }] }),
      ).toContain(expected);
    });

    it.each([
      [
        'Best-Before-only (no Use-by)',
        { useBy: undefined },
        `items.0.packaged.useBy:${CODES.USE_BY_DATE_REQUIRED}`,
      ],
      [
        'impossible Use-by',
        { useBy: '2027-02-30' },
        `items.0.packaged.useBy:${CODES.DATE_INVALID}`,
      ],
      [
        'Use-by with time',
        { useBy: '2027-01-12T00:00:00Z' },
        `items.0.packaged.useBy:${CODES.DATE_INVALID}`,
      ],
      [
        'bad Best Before',
        { bestBefore: '2027-13-01' },
        `items.0.packaged.bestBefore:${CODES.DATE_INVALID}`,
      ],
      [
        'hot-held label storage',
        { labelStorage: 'hot_held' },
        `items.0.packaged.labelStorage:${CODES.STORAGE_INVALID}`,
      ],
      [
        'batch over 40',
        { batchNumber: 'x'.repeat(41) },
        `items.0.packaged.batchNumber:${VALIDATION_CODES.TEXT_INVALID}`,
      ],
      [
        'not unopened',
        { unopened: false },
        `items.0.packaged.unopened:${CODES.PACKAGE_CONFIRMATION_REQUIRED}`,
      ],
      [
        'storedAsLabelled missing',
        { storedAsLabelled: undefined },
        `items.0.packaged.storedAsLabelled:${CODES.PACKAGE_CONFIRMATION_REQUIRED}`,
      ],
    ])('refuses %s', (_, change, expected) => {
      expect(issuesOf(createDonationSchema, withPackaged(change))).toContain(expected);
    });
  });

  it('never echoes input in issue messages', () => {
    const evil = '<script>alert(1)</script>';
    const result = createDonationSchema.safeParse({ ...donation, storage: evil, notes: { evil } });
    const messages = result.error.issues.map((i) => i.message);
    expect(messages.join(' ')).not.toContain('script');
    for (const message of messages) expect(message).toMatch(/^[A-Z_]+$/);
  });
});

const citation = {
  source: 'Fixture regulation',
  provision: 'Reg 1',
  publishedOn: '2019-07-30',
  url: 'https://example.gov.in/fixture.pdf',
  binding: true,
};
const rule = {
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  citations: [citation],
  rationale: 'Fixture rationale',
};

/**
 * The largest listing the schema accepts: every list full, every text at its maximum in `ch`,
 * the longest enum values, 40-character instants and numbers whose JSON is 24–25 characters.
 */
function largestListing(ch) {
  const text = (n) => ch.repeat(n);
  const long = 0.0000012345678901234567; // JSON: 24 characters
  const instant = '2026-12-23T10:00:00.12345678901234+05:30'; // 40 characters, the schema maximum
  const longestItem = () => ({
    name: text(DONATION_LIMITS.itemNameMax),
    category: 'packaged_sealed',
    diet: 'non_veg',
    quantity: { value: long, unit: 'packets' },
    allergens: { status: 'declared', items: [...ALLERGENS] },
    ingredientFlags: Object.fromEntries(INGREDIENT_FLAGS.map((flag) => [flag, 'unknown'])),
    packaged: {
      useBy: '2026-12-31',
      bestBefore: '2026-12-31',
      labelStorage: 'room_temperature',
      batchNumber: text(DONATION_LIMITS.batchNumberMax),
      manufacturedOn: '2026-12-01',
      unopened: true,
      storedAsLabelled: true,
    },
  });
  return {
    items: Array.from({ length: DONATION_LIMITS.itemsMax }, longestItem),
    servings: DONATION_LIMITS.servingsMax,
    estKg: long,
    storage: 'room_temperature',
    preparedAt: instant,
    safeUntil: instant,
    pickupWindow: { start: instant, end: instant },
    location: { lat: 12.345678901234567, lng: 76.34567890123456 },
    address: {
      line1: text(TEXT_MAX_LENGTH),
      line2: text(TEXT_MAX_LENGTH),
      city: text(100),
      state: text(100),
      postalCode: '560001',
      landmark: text(TEXT_MAX_LENGTH),
    },
    notes: text(DONATION_LIMITS.notesMax),
    temperatureC: -long,
    declaration: { version: text(DONATION_LIMITS.declarationVersionMax), accepted: true },
  };
}
const jsonBytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

describe('DONATION_LIMITS.dataMaxBytes (the server’s multer fieldSize)', () => {
  it.each([
    ['ASCII', 'a'],
    ['Devanagari, 3 bytes a character', 'क'],
    ['characters JSON escapes to 6 bytes', '\u0001'],
  ])('fits the largest valid listing with %s text', (_, ch) => {
    const listing = largestListing(ch);
    const parsed = parseOk(createDonationSchema, listing);
    // Both what the client builds and the schema's parsed output must fit.
    expect(jsonBytes(listing)).toBeLessThanOrEqual(DONATION_LIMITS.dataMaxBytes);
    expect(jsonBytes(parsed)).toBeLessThanOrEqual(DONATION_LIMITS.dataMaxBytes);
  });

  it('is the computed maximum rounded up to a whole KiB, not an arbitrary allowance', () => {
    const largest = jsonBytes(largestListing('\u0001'));
    expect(largest).toBe(38_108);
    expect(largest).toBeGreaterThan(16 * 1024); // the old limit refused valid listings
    expect(DONATION_LIMITS.dataMaxBytes - largest).toBeLessThan(4 * 1024);
  });

  it('builds a listing at every maximum: one more character anywhere is refused', () => {
    const over = largestListing('a');
    over.notes += 'a';
    expect(createDonationSchema.safeParse(over).success).toBe(false);
  });
});

describe('food-safety rule schemas (ADR-0015 D16)', () => {
  it('parses a valid rule', () => {
    expect(parseOk(createFoodSafetyRuleSchema, rule)).toEqual(rule);
  });

  it.each([
    ['active', { active: true }],
    ['version', { version: 9 }],
    ['approvalReference', { approvalReference: 'x' }],
    ['activatedBy', { activatedBy: 'x' }],
    ['__proto__ key', JSON.parse('{"__proto__": {"active": true}}')],
  ])('refuses state an admin must not set: %s', (_, extra) => {
    expect(issuesOf(createFoodSafetyRuleSchema, { ...rule, ...extra })).toContain(
      `:${VALIDATION_CODES.INVALID_TYPE}`,
    );
  });

  it('accepts an hours rule with maxHours', () => {
    parseOk(createFoodSafetyRuleSchema, {
      ...rule,
      category: 'cooked_meal',
      basis: 'max_hours_since_preparation',
      maxHours: 2,
    });
  });

  it.each([
    ['P1 category', { category: 'cooked_gravy_dish' }, `category:${CODES.CATEGORY_INVALID}`],
    ['unknown basis', { basis: 'vibes' }, `basis:${CODES.BASIS_INVALID}`],
    [
      'hours without maxHours',
      { basis: 'max_hours_since_preparation' },
      `maxHours:${CODES.MAX_HOURS_INVALID}`,
    ],
    ['use-by with maxHours', { maxHours: 2 }, `maxHours:${CODES.MAX_HOURS_INVALID}`],
    [
      'maxHours 73',
      { basis: 'max_hours_since_preparation', maxHours: 73 },
      `maxHours:${CODES.MAX_HOURS_INVALID}`,
    ],
    [
      'maxHours 0',
      { basis: 'max_hours_since_preparation', maxHours: 0 },
      `maxHours:${CODES.MAX_HOURS_INVALID}`,
    ],
    ['no citations', { citations: [] }, `citations:${CODES.CITATIONS_INVALID}`],
    [
      'six citations',
      { citations: Array(6).fill(citation) },
      `citations:${CODES.CITATIONS_INVALID}`,
    ],
    [
      'http url',
      { citations: [{ ...citation, url: 'http://example.gov.in/a.pdf' }] },
      `citations.0.url:${CODES.URL_INVALID}`,
    ],
    [
      'javascript url',
      { citations: [{ ...citation, url: 'javascript:alert(1)' }] },
      `citations.0.url:${CODES.URL_INVALID}`,
    ],
    [
      'url with credentials',
      { citations: [{ ...citation, url: 'https://a:b@example.gov.in/' }] },
      `citations.0.url:${CODES.URL_INVALID}`,
    ],
    [
      'binding as string',
      { citations: [{ ...citation, binding: 'true' }] },
      `citations.0.binding:${VALIDATION_CODES.INVALID_TYPE}`,
    ],
    [
      'bad publishedOn',
      { citations: [{ ...citation, publishedOn: '30.07.2019' }] },
      `citations.0.publishedOn:${CODES.DATE_INVALID}`,
    ],
    [
      'rationale over 1000',
      { rationale: 'x'.repeat(1001) },
      `rationale:${VALIDATION_CODES.TEXT_INVALID}`,
    ],
  ])('refuses %s', (_, change, expected) => {
    expect(issuesOf(createFoodSafetyRuleSchema, { ...rule, ...change })).toContain(expected);
  });

  it('a new version cannot change category or storage', () => {
    const { category, storage, ...fields } = rule;
    expect(parseOk(createFoodSafetyRuleVersionSchema, fields)).toEqual(fields);
    expect(issuesOf(createFoodSafetyRuleVersionSchema, { ...fields, category })).toContain(
      `:${VALIDATION_CODES.INVALID_TYPE}`,
    );
    expect(issuesOf(createFoodSafetyRuleVersionSchema, { ...fields, storage })).toContain(
      `:${VALIDATION_CODES.INVALID_TYPE}`,
    );
  });

  it.each([
    [{}, `approvalReference:${CODES.APPROVAL_REFERENCE_REQUIRED}`],
    [{ approvalReference: '   ' }, `approvalReference:${CODES.APPROVAL_REFERENCE_REQUIRED}`],
    [{ approvalReference: 7 }, `approvalReference:${CODES.APPROVAL_REFERENCE_REQUIRED}`],
    [{ approvalReference: 'x'.repeat(201) }, `approvalReference:${VALIDATION_CODES.TEXT_INVALID}`],
    [undefined, `:${CODES.APPROVAL_REFERENCE_REQUIRED}`],
  ])('activation refuses %j', (body, expected) => {
    expect(issuesOf(activateFoodSafetyRuleSchema, body)).toContain(expected);
  });

  it('activation trims the approval reference and refuses any other field', () => {
    expect(
      parseOk(activateFoodSafetyRuleSchema, { approvalReference: ' ADR-0015 §8 C2 ' }),
    ).toEqual({
      approvalReference: 'ADR-0015 §8 C2',
    });
    expect(
      issuesOf(activateFoodSafetyRuleSchema, { approvalReference: 'x', active: false }),
    ).toEqual([`:${VALIDATION_CODES.INVALID_TYPE}`]);
  });
});

describe('cancelDonationSchema', () => {
  it('accepts no reason, trims a reason and drops an empty one', () => {
    expect(parseOk(cancelDonationSchema, {})).toEqual({});
    expect(parseOk(cancelDonationSchema, { reason: '  Plans changed  ' })).toEqual({
      reason: 'Plans changed',
    });
    expect(parseOk(cancelDonationSchema, { reason: '   ' })).toEqual({ reason: undefined });
  });

  it('refuses unknown keys, non-strings and overlong reasons', () => {
    expect(cancelDonationSchema.safeParse({ status: 'listed' }).success).toBe(false);
    expect(cancelDonationSchema.safeParse({ reason: 5 }).success).toBe(false);
    expect(cancelDonationSchema.safeParse({ reason: { $ne: 1 } }).success).toBe(false);
    expect(cancelDonationSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(cancelDonationSchema.safeParse({ reason: 'x'.repeat(500) }).success).toBe(true);
  });
});

describe('deactivateFoodSafetyRuleSchema', () => {
  it('accepts an empty body and refuses any key', () => {
    expect(parseOk(deactivateFoodSafetyRuleSchema, {})).toEqual({});
    for (const body of [{ active: false }, { reason: 'x' }, { $set: { active: true } }]) {
      expect(deactivateFoodSafetyRuleSchema.safeParse(body).success).toBe(false);
    }
  });
});
