import { describe, expect, it } from 'vitest';
import {
  DONATION_VALIDATION_CODES as CODES,
  USE_BY_CUTOFF_POLICIES,
  checkDonationSafety,
  hasBindingCitation,
  parseCalendarDate,
  useByLimit,
} from '../../src/index.js';

/*
 * Fixture rules only (ADR-0015 D1). They exist inside this test process and are not, and must
 * not be read as, approved food-safety rules.
 */
const binding = [{ source: 'fixture', provision: 'fixture', binding: true }];
const fixtureHoursRule = {
  _id: 'fixture-hours',
  category: 'cooked_meal',
  storage: 'room_temperature',
  basis: 'max_hours_since_preparation',
  maxHours: 2,
  version: 1,
  active: true,
  citations: binding,
};
const fixtureUseByRule = {
  _id: 'fixture-use-by',
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  version: 3,
  active: true,
  citations: binding,
};

const START = USE_BY_CUTOFF_POLICIES.START_OF_DAY;
const END = USE_BY_CUTOFF_POLICIES.END_OF_DAY;

// 2027-01-10 12:00 IST.
const now = new Date('2027-01-10T06:30:00Z');
const at = (iso) => new Date(iso);
const hoursFromNow = (h) => new Date(now.getTime() + h * 3_600_000);

const cooked = { category: 'cooked_meal' };
const packagedItem = (overrides = {}) => ({
  category: 'packaged_sealed',
  packaged: {
    useBy: '2027-01-12',
    labelStorage: 'room_temperature',
    unopened: true,
    storedAsLabelled: true,
    ...overrides,
  },
});

function check(overrides = {}) {
  return checkDonationSafety({
    items: [cooked],
    storage: 'room_temperature',
    preparedAt: hoursFromNow(-0.5),
    safeUntil: hoursFromNow(1),
    pickupWindow: { start: now, end: hoursFromNow(1) },
    rules: [fixtureHoursRule, fixtureUseByRule],
    now,
    useByCutoff: START,
    ...overrides,
  });
}
const codes = (result) => result.errors.map((e) => `${e.path}:${e.code}`);

describe('fail closed without a usable rule', () => {
  it('refuses every pair when no rule exists (the default state)', () => {
    const result = check({ rules: [] });
    expect(result.ok).toBe(false);
    expect(result.maxSafeUntil).toBeNull();
    expect(codes(result)).toContain(`items.0:${CODES.SAFETY_RULE_MISSING}`);
  });

  it.each([
    ['inactive', { active: false }],
    ['active as a truthy non-boolean', { active: 'true' }],
    ['without a binding citation', { citations: [{ binding: false }] }],
    ['without citations', { citations: undefined }],
    ['with an unknown basis', { basis: 'trust_me' }],
    ['with maxHours 0', { maxHours: 0 }],
    ['with maxHours above 72', { maxHours: 73 }],
    ['with maxHours as a string', { maxHours: '2' }],
  ])('ignores a rule %s', (_, change) => {
    const result = check({ rules: [{ ...fixtureHoursRule, ...change }] });
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain(`items.0:${CODES.SAFETY_RULE_MISSING}`);
  });

  it('does not match a rule for another storage condition', () => {
    expect(codes(check({ storage: 'hot_held' }))).toContain(`items.0:${CODES.SAFETY_RULE_MISSING}`);
  });

  it('refuses a category outside the approved list even if a rule names it (P1 pending)', () => {
    const p1Rule = { ...fixtureHoursRule, category: 'cooked_gravy_dish' };
    const result = check({ items: [{ category: 'cooked_gravy_dish' }], rules: [p1Rule] });
    expect(codes(result)).toContain(`items.0:${CODES.SAFETY_RULE_MISSING}`);
  });

  it.each([[[]], [undefined], ['not-an-array']])('refuses items %j', (items) => {
    const result = check({ items });
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain(`items:${CODES.ITEMS_INVALID}`);
  });

  it('ignores a rule whose storage is not a known condition, even if the donation sends the same value', () => {
    const bogus = { ...fixtureHoursRule, storage: 'on_the_counter' };
    const result = check({ storage: 'on_the_counter', rules: [bogus] });
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain(`items.0:${CODES.SAFETY_RULE_MISSING}`);
  });

  it('ignores null and primitive entries in the rule list', () => {
    const result = check({ rules: [null, 7, 'rule', fixtureHoursRule] });
    expect(result.ok).toBe(true);
  });

  it('treats a non-array rule list as no rules', () => {
    expect(check({ rules: null }).ok).toBe(false);
  });

  it('refuses the whole listing when one of several items has no rule', () => {
    const result = check({ items: [cooked, { category: 'raw_produce' }] });
    expect(result.ok).toBe(false);
    expect(result.maxSafeUntil).toBeNull();
    expect(codes(result)).toEqual([`items.1:${CODES.SAFETY_RULE_MISSING}`]);
  });
});

describe('hours since preparation', () => {
  it('accepts a listing within the limit and reports the applied rule', () => {
    const result = check();
    expect(result).toEqual({
      ok: true,
      maxSafeUntil: hoursFromNow(1.5),
      appliedRules: [
        { ruleId: 'fixture-hours', version: 1, basis: 'max_hours_since_preparation', maxHours: 2 },
      ],
      errors: [],
    });
  });

  it('refuses safeUntil after the limit, and accepts it exactly at the limit', () => {
    expect(codes(check({ safeUntil: hoursFromNow(1.5 + 1 / 3600) }))).toEqual([
      `safeUntil:${CODES.SAFE_UNTIL_EXCEEDS_RULE}`,
    ]);
    expect(
      check({ safeUntil: hoursFromNow(1.5), pickupWindow: { start: now, end: hoursFromNow(1) } })
        .ok,
    ).toBe(true);
  });

  it('requires preparedAt', () => {
    const result = check({ preparedAt: undefined });
    expect(codes(result)).toContain(`items.0:${CODES.PREPARED_AT_REQUIRED}`);
    expect(result.ok).toBe(false);
  });

  it('allows 5 minutes of clock skew on preparedAt and no more', () => {
    const fiveMin = new Date(now.getTime() + 5 * 60_000);
    expect(check({ preparedAt: fiveMin }).ok).toBe(true);
    expect(codes(check({ preparedAt: new Date(fiveMin.getTime() + 1) }))).toContain(
      `preparedAt:${CODES.PREPARED_AT_FUTURE}`,
    );
  });
});

describe('label Use-by date (ADR-0015 D10)', () => {
  const run = (item, extra = {}) =>
    check({
      items: [item],
      preparedAt: undefined,
      safeUntil: hoursFromNow(2),
      pickupWindow: { start: now, end: hoursFromNow(1) },
      ...extra,
    });

  it('accepts a sealed item and limits it to the start of its Use-by date in IST', () => {
    const result = run(packagedItem());
    expect(result.ok).toBe(true);
    // 2027-01-12 00:00 IST = 2027-01-11 18:30 UTC.
    expect(result.maxSafeUntil).toEqual(at('2027-01-11T18:30:00Z'));
    expect(result.appliedRules).toEqual([
      { ruleId: 'fixture-use-by', version: 3, basis: 'label_use_by_date' },
    ]);
  });

  it.each([
    ['missing (Best Before only or date-exempt)', { useBy: undefined }],
    ['not a real date', { useBy: '2027-02-30' }],
    ['in another format', { useBy: '12/01/2027' }],
  ])('refuses a Use-by date that is %s', (_, change) => {
    expect(codes(run(packagedItem(change)))).toContain(`items.0:${CODES.USE_BY_DATE_REQUIRED}`);
  });

  it('refuses a packaged item without label data', () => {
    expect(codes(run({ category: 'packaged_sealed' }))).toContain(
      `items.0:${CODES.USE_BY_DATE_REQUIRED}`,
    );
  });

  it('refuses a label storage that differs from the donation storage', () => {
    expect(codes(run(packagedItem({ labelStorage: 'refrigerated' })))).toContain(
      `items.0:${CODES.PACKAGE_STORAGE_MISMATCH}`,
    );
  });

  it.each([
    [{ unopened: false }],
    [{ storedAsLabelled: false }],
    [{ unopened: 'true' }],
    [{ storedAsLabelled: undefined }],
  ])('refuses unconfirmed packaging %j', (change) => {
    expect(codes(run(packagedItem(change)))).toContain(
      `items.0:${CODES.PACKAGE_CONFIRMATION_REQUIRED}`,
    );
  });

  it('never reads Best Before, even when it is later than Use-by', () => {
    const packaged = {
      useBy: '2027-01-12',
      labelStorage: 'room_temperature',
      unopened: true,
      storedAsLabelled: true,
    };
    Object.defineProperty(packaged, 'bestBefore', {
      enumerable: true,
      get() {
        throw new Error('Best Before must never be read');
      },
    });
    const result = run({ category: 'packaged_sealed', packaged });
    expect(result.ok).toBe(true);
    expect(result.maxSafeUntil).toEqual(at('2027-01-11T18:30:00Z'));
  });

  describe('cut-off across IST midnight (start_of_day policy, approved)', () => {
    // Use-by 2027-01-11: limit 2027-01-11 00:00 IST = 2027-01-10 18:30 UTC.
    const item = packagedItem({ useBy: '2027-01-11' });
    const nowAt = (iso) => ({
      now: at(iso),
      safeUntil: at('2027-01-10T18:29:00Z'),
      pickupWindow: { start: at('2027-01-10T18:00:00Z'), end: at('2027-01-10T18:29:00Z') },
    });

    it('is accepted at 23:59:59 IST the day before', () => {
      const result = run(item, {
        ...nowAt('2027-01-10T18:29:59Z'),
        safeUntil: at('2027-01-10T18:30:00Z'),
        pickupWindow: { start: at('2027-01-10T18:29:59Z'), end: at('2027-01-10T18:30:00Z') },
      });
      expect(result.ok).toBe(true);
      expect(result.maxSafeUntil).toEqual(at('2027-01-10T18:30:00Z'));
    });

    it('is refused from 00:00 IST on the Use-by date, although it is still the previous day in UTC', () => {
      const result = run(item, {
        now: at('2027-01-10T18:30:00Z'),
        safeUntil: at('2027-01-10T19:00:00Z'),
        pickupWindow: { start: at('2027-01-10T18:30:00Z'), end: at('2027-01-10T19:00:00Z') },
      });
      expect(codes(result)).toContain(`items.0:${CODES.USE_BY_DATE_PASSED}`);
      expect(result.ok).toBe(false);
    });

    it('refuses safeUntil one second after the cut-off', () => {
      const result = run(item, {
        now: at('2027-01-10T12:00:00Z'),
        safeUntil: at('2027-01-10T18:30:01Z'),
        pickupWindow: { start: at('2027-01-10T12:00:00Z'), end: at('2027-01-10T13:00:00Z') },
      });
      expect(codes(result)).toEqual([`safeUntil:${CODES.SAFE_UNTIL_EXCEEDS_RULE}`]);
    });
  });

  it('end_of_day policy moves the limit by exactly 24 hours (Q12 alternative)', () => {
    const result = run(packagedItem(), { useByCutoff: END });
    expect(result.maxSafeUntil).toEqual(at('2027-01-12T18:30:00Z'));
  });
});

describe('strictest item wins', () => {
  it('uses the earliest limit across items', () => {
    const result = check({
      items: [packagedItem(), cooked],
      safeUntil: hoursFromNow(1),
    });
    expect(result.ok).toBe(true);
    expect(result.maxSafeUntil).toEqual(hoursFromNow(1.5));
    expect(result.appliedRules.map((r) => r.ruleId).sort()).toEqual([
      'fixture-hours',
      'fixture-use-by',
    ]);
  });

  it('reports each applied rule once for repeated items', () => {
    expect(check({ items: [cooked, cooked] }).appliedRules).toHaveLength(1);
  });

  it('applies every active rule if two exist for one pair (cannot happen with the unique index)', () => {
    const stricter = { ...fixtureHoursRule, _id: 'fixture-hours-2', maxHours: 1 };
    const result = check({
      rules: [fixtureHoursRule, stricter],
      safeUntil: hoursFromNow(0.5),
      pickupWindow: { start: now, end: hoursFromNow(0.5) },
    });
    expect(result.maxSafeUntil).toEqual(hoursFromNow(0.5));
  });
});

describe('safeUntil and pickup window', () => {
  it.each([
    [{ safeUntil: now }, `safeUntil:${CODES.SAFE_UNTIL_PAST}`],
    [{ safeUntil: undefined }, `safeUntil:${CODES.DATE_INVALID}`],
    [{ safeUntil: new Date('invalid') }, `safeUntil:${CODES.DATE_INVALID}`],
    [{ pickupWindow: undefined }, `pickupWindow:${CODES.PICKUP_WINDOW_INVALID}`],
    [
      { pickupWindow: { start: hoursFromNow(1), end: hoursFromNow(1) } },
      `pickupWindow:${CODES.PICKUP_WINDOW_INVALID}`,
    ],
    [
      { pickupWindow: { start: hoursFromNow(-2), end: now } },
      `pickupWindow:${CODES.PICKUP_WINDOW_ENDED}`,
    ],
    [
      { pickupWindow: { start: now, end: hoursFromNow(1.25) } },
      `pickupWindow:${CODES.PICKUP_WINDOW_AFTER_SAFE_UNTIL}`,
    ],
  ])('%j → %s', (change, expected) => {
    const result = check(change);
    expect(result.ok).toBe(false);
    expect(codes(result)).toContain(expected);
  });
});

describe('programming errors', () => {
  it.each([[undefined], ['start-of-day'], ['__proto__']])(
    'throws without a valid cut-off policy %j',
    (policy) => {
      expect(() => check({ useByCutoff: policy })).toThrow(TypeError);
    },
  );

  it.each([[undefined], [Date.now()], [new Date('x')]])(
    'throws without a valid now %j',
    (value) => {
      expect(() => check({ now: value })).toThrow(TypeError);
    },
  );
});

describe('date helpers', () => {
  it.each([
    ['2028-02-29', true],
    ['2027-02-29', false],
    ['2027-13-01', false],
    ['2027-1-01', false],
    ['1999-12-31', false],
    ['2027-01-01T00:00:00Z', false],
    [20270101, false],
  ])('parseCalendarDate(%j) valid: %s', (value, valid) => {
    expect(parseCalendarDate(value) !== null).toBe(valid);
  });

  it('computes both policies across a month and year boundary', () => {
    expect(useByLimit('2027-01-01', START)).toEqual(at('2026-12-31T18:30:00Z'));
    expect(useByLimit('2026-12-31', END)).toEqual(at('2026-12-31T18:30:00Z'));
    expect(useByLimit('nope', START)).toBeNull();
  });

  it('hasBindingCitation needs an explicit true', () => {
    expect(hasBindingCitation({ citations: [{ binding: true }] })).toBe(true);
    expect(hasBindingCitation({ citations: [{ binding: 'true' }, {}] })).toBe(false);
    expect(hasBindingCitation(undefined)).toBe(false);
  });
});

describe('Q12 start_of_day cut-off (owner-approved 2026-12-22): exact boundaries', () => {
  // Use-by 2027-01-11 → limit 2027-01-11 00:00 IST = 2027-01-10T18:30:00.000Z.
  const LIMIT_MS = Date.parse('2027-01-10T18:30:00.000Z');
  const packagedOnly = (nowMs) =>
    checkDonationSafety({
      items: [packagedItem({ useBy: '2027-01-11' })],
      storage: 'room_temperature',
      safeUntil: new Date(nowMs + 1),
      pickupWindow: { start: new Date(nowMs), end: new Date(nowMs + 1) },
      rules: [fixtureUseByRule],
      now: new Date(nowMs),
      useByCutoff: START,
    });

  it('accepts one millisecond before 00:00 IST on the Use-by date', () => {
    // safeUntil lands exactly on the limit, which is allowed (not after it).
    const result = packagedOnly(LIMIT_MS - 1);
    expect(result.ok).toBe(true);
    expect(result.maxSafeUntil.getTime()).toBe(LIMIT_MS);
  });

  it.each([0, 1])('refuses at the limit + %i ms', (offset) => {
    const result = packagedOnly(LIMIT_MS + offset);
    expect(codes(result)).toContain(`items.0:${CODES.USE_BY_DATE_PASSED}`);
  });

  it('gives the same limit for every representation of the same instant', () => {
    const limit = useByLimit('2027-01-11', START).getTime();
    for (const iso of [
      '2027-01-10T18:30:00Z',
      '2027-01-10T18:30:00.000Z',
      '2027-01-11T00:00:00+05:30',
      '2027-01-10T13:30:00-05:00',
    ]) {
      expect(Date.parse(iso)).toBe(limit);
    }
  });

  it('handles a leap day and the day after it', () => {
    expect(useByLimit('2028-02-29', START)).toEqual(at('2028-02-28T18:30:00Z'));
    expect(useByLimit('2028-03-01', START)).toEqual(at('2028-02-29T18:30:00Z'));
    expect(useByLimit('2027-02-29', START)).toBeNull();
  });

  it('handles month and year boundaries', () => {
    expect(useByLimit('2027-02-01', START)).toEqual(at('2027-01-31T18:30:00Z'));
    expect(useByLimit('2028-01-01', START)).toEqual(at('2027-12-31T18:30:00Z'));
  });

  it.each([undefined, null, '', 'START_OF_DAY', 'start-of-day'])(
    'requires an exact policy value, refusing %j',
    (policy) => {
      expect(() => useByLimit('2027-01-11', policy)).toThrow(TypeError);
    },
  );

  it.each(['2027-1-11', '2027-01-11T00:00', '11-01-2027', '2027-13-01', '2027-04-31', 20270111])(
    'treats %j as no valid Use-by date',
    (value) => {
      expect(useByLimit(value, START)).toBeNull();
    },
  );

  it('does not depend on the machine time zone', () => {
    const original = process.env.TZ;
    try {
      const results = ['UTC', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Kiritimati'].map(
        (tz) => {
          process.env.TZ = tz;
          return useByLimit('2027-01-11', START).getTime();
        },
      );
      expect(new Set(results)).toEqual(new Set([LIMIT_MS]));
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
