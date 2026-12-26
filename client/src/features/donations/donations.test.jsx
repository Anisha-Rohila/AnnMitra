import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ALL_FOOD_CATEGORIES,
  ALL_STORAGE_CONDITIONS,
  DONATION_VALIDATION_CODES,
  RULE_LIMITS,
  checkDonationSafety,
} from '@annmitra/shared';
import { axeViolations } from '../../test/axe.js';
import * as copy from './copy.js';
import { Countdown, announceBound, formatBound, formatRemaining } from './Countdown.jsx';
import { FoodPairSelector, availablePairs } from './FoodPairSelector.jsx';
import { PackagedLabelFields } from './PackagedLabelFields.jsx';
import { PhotoPicker, addPhotos } from './PhotoPicker.jsx';
import { RuleActivationForm } from './RuleActivationForm.jsx';
import { SafetyCheckResult } from './SafetyCheckResult.jsx';

/** Every user-visible string in copy.js, flattened. */
function allCopy() {
  const out = [];
  const walk = (value) => {
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'function') out.push(String(value(1)));
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(copy);
  return out;
}

describe('copy (ADR-0015 D15)', () => {
  it.each(allCopy())('%s', (text) => {
    // "safety" appears only in the required disclaimer; food is never called safe or checked.
    const withoutDisclaimer = text.replace(copy.LABELS.disclaimer, '');
    expect(withoutDisclaimer).not.toMatch(/\bsafe\b|safe to eat|safe until|safe time/i);
    expect(withoutDisclaimer).not.toMatch(/\b(certified|verified safe|approved food)\b/i);
    // AnnMitra records an admin-entered approval reference; it verifies nothing (PHASE-4-PLAN §28).
    expect(withoutDisclaimer).not.toMatch(/\bverified\s+(rules?|safe|food|safety)\b/i);
    expect(withoutDisclaimer).not.toMatch(/fresh until/i);
  });

  it('labels every category, storage and validation code', () => {
    for (const c of ALL_FOOD_CATEGORIES) expect(copy.CATEGORY_LABELS[c]).toBeTruthy();
    for (const s of ALL_STORAGE_CONDITIONS) expect(copy.STORAGE_LABELS[s]).toBeTruthy();
    for (const code of [
      'SAFETY_RULE_MISSING',
      'USE_BY_DATE_PASSED',
      'DECLARATION_VERSION_INVALID',
      'SAFE_UNTIL_EXCEEDS_RULE',
    ]) {
      expect(copy.CODE_MESSAGES[DONATION_VALIDATION_CODES[code]]).toBeTruthy();
    }
  });

  it('presents Best Before as not used, and the disclaimer exactly', () => {
    expect(copy.LABELS.bestBefore).toMatch(/not used to decide eligibility/);
    expect(copy.LABELS.disclaimer).toBe(
      'Donor-declared. AnnMitra does not inspect, test, certify or guarantee food safety.',
    );
  });

  it('contains no declaration text (none is approved, ADR-0015 D9)', () => {
    expect(allCopy().join(' ')).not.toMatch(/I declare|I confirm that this food/i);
  });
});

describe('Countdown', () => {
  it('formats remaining time', () => {
    expect(formatRemaining(2 * 3_600_000 + 5 * 60_000)).toBe('2 h 05 min');
    expect(formatRemaining(4 * 60_000 + 9_000)).toBe('4 min 09 s');
    expect(formatRemaining(0)).toBeNull();
    expect(formatRemaining(-1)).toBeNull();
    expect(formatRemaining(Number.NaN)).toBeNull();
  });

  it('announces only coarse steps', () => {
    // Announced as an upper bound, so it is never more than the time left.
    expect(announceBound(2.5 * 3_600_000)).toBe(3 * 3_600_000);
    expect(announceBound(3_600_000)).toBe(2 * 3_600_000);
    expect(announceBound(45 * 60_000)).toBe(60 * 60_000);
    expect(announceBound(12 * 60_000)).toBe(30 * 60_000);
    expect(announceBound(9 * 60_000)).toBe(10 * 60_000);
    expect(announceBound(1000)).toBe(10 * 60_000);
    expect(announceBound(-5)).toBe(0);
    expect([formatBound(3 * 3_600_000), formatBound(10 * 60_000)]).toEqual(['3 h', '10 min']);
    for (let ms = 1000; ms < 5 * 3_600_000; ms += 37_000) {
      expect(announceBound(ms)).toBeGreaterThan(ms);
    }
  });

  it('corrects a wrong device clock with the server offset and ticks', () => {
    vi.useFakeTimers();
    try {
      // The device clock is 1 hour fast; the server says 10:00, the target is 10:30.
      let device = Date.parse('2027-01-15T11:00:00Z');
      const now = () => device;
      render(
        <Countdown
          safeUntil="2027-01-15T10:30:00Z"
          serverTime="2027-01-15T10:00:00Z"
          receivedAt={device}
          now={now}
        />,
      );
      expect(screen.getByText('30 min 00 s')).toBeInTheDocument();
      act(() => {
        device += 5_000;
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByText('29 min 55 s')).toBeInTheDocument();
      // 9 minutes left: the screen-reader text must not say "less than 1 min" (it did).
      act(() => {
        device += (20 * 60 + 55) * 1000;
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByText('9 min 00 s')).toBeInTheDocument();
      expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(
        `${copy.LABELS.safeUntil}: less than 10 min left`,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the expired text after the use-by time, never a safety claim', () => {
    render(
      <Countdown
        safeUntil="2027-01-15T09:00:00Z"
        serverTime="2027-01-15T10:00:00Z"
        receivedAt={0}
        now={() => 0}
      />,
    );
    expect(screen.getAllByText(copy.LABELS.expired).length).toBeGreaterThan(0);
  });
});

const fixtureRule = {
  category: 'packaged_sealed',
  storage: 'room_temperature',
  basis: 'label_use_by_date',
  version: 1,
  citations: [
    { source: 'Fixture', provision: 'Reg 1', url: 'https://example.gov.in/a', binding: true },
  ],
};

describe('FoodPairSelector (fail closed)', () => {
  it('with no active rules, every category is disabled and explained', async () => {
    const { container } = render(
      <FoodPairSelector
        category=""
        storage="room_temperature"
        activeRules={[]}
        onChange={() => {}}
      />,
    );
    for (const radio of screen.getAllByRole('radio', { name: /./ })) {
      if (ALL_FOOD_CATEGORIES.includes(radio.value)) expect(radio).toBeDisabled();
    }
    expect(screen.getAllByText(copy.LABELS.pairUnavailable)).toHaveLength(
      ALL_FOOD_CATEGORIES.length,
    );
    expect(container.textContent).not.toMatch(/unsafe/i);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('enables only the pair with an active rule, and only for its storage', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FoodPairSelector
        category=""
        storage="room_temperature"
        activeRules={[fixtureRule]}
        onChange={onChange}
      />,
    );
    const packaged = screen.getByRole('radio', { name: 'Sealed packaged food' });
    expect(packaged).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Cooked meal' })).toBeDisabled();
    await userEvent.click(packaged);
    expect(onChange).toHaveBeenCalledWith({ category: 'packaged_sealed' });

    rerender(
      <FoodPairSelector
        category=""
        storage="frozen"
        activeRules={[fixtureRule]}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Sealed packaged food' })).toBeDisabled();
  });

  it('treats a malformed rule list as none', () => {
    expect(availablePairs(null).size).toBe(0);
    expect(availablePairs({ category: 'x' }).size).toBe(0);
  });
});

describe('SafetyCheckResult', () => {
  const run = (overrides) =>
    checkDonationSafety({
      items: [{ name: 'Biscuits', category: 'packaged_sealed' }],
      storage: 'room_temperature',
      preparedAt: undefined,
      safeUntil: new Date('2027-01-15T12:00:00Z'),
      pickupWindow: {
        start: new Date('2027-01-15T10:30:00Z'),
        end: new Date('2027-01-15T11:00:00Z'),
      },
      rules: [],
      now: new Date('2027-01-15T10:00:00Z'),
      useByCutoff: 'start_of_day',
      ...overrides,
    });

  it('explains a missing rule per item, without the word unsafe', async () => {
    const { container } = render(<SafetyCheckResult result={run()} itemNames={['Biscuits']} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Biscuits: Not accepted yet: no active rule for this food and storage.',
    );
    expect(container.textContent).not.toMatch(/unsafe/i);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('an ok result shows the disclaimer and does not call the food safe', () => {
    render(<SafetyCheckResult result={{ ok: true, errors: [] }} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(copy.LABELS.disclaimer);
    expect(status.textContent.replace(copy.LABELS.disclaimer, '')).not.toMatch(/\bsafe\b/i);
  });

  it('renders nothing without a result and de-duplicates repeated messages', () => {
    const { container } = render(<SafetyCheckResult result={null} />);
    expect(container).toBeEmptyDOMElement();
    render(
      <SafetyCheckResult
        result={{
          ok: false,
          errors: [
            { path: 'safeUntil', code: 'SAFE_UNTIL_PAST' },
            { path: 'safeUntil', code: 'SAFE_UNTIL_PAST' },
          ],
        }}
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});

const file = (name, type, size = 10) => new File([new Uint8Array(size)], name, { type });

describe('PhotoPicker', () => {
  it('device-side checks: type, HEIC, size and count', () => {
    expect(addPhotos([], [file('a.jpg', 'image/jpeg')])).toMatchObject({ code: null });
    expect(addPhotos([], [file('a.heic', '')]).code).toBe('PHOTO_HEIC_NOT_SUPPORTED');
    expect(addPhotos([], [file('a.webp', 'image/webp')]).code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(addPhotos([], [file('a.svg', 'image/svg+xml')]).code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect(addPhotos([], [file('a.png', 'image/png', 5 * 1024 * 1024 + 1)]).code).toBe(
      'FILE_TOO_LARGE',
    );
    const four = Array.from({ length: 4 }, (_, i) => file(`${i}.png`, 'image/png'));
    const result = addPhotos(four, [file('5.png', 'image/png')]);
    expect(result.files).toHaveLength(4);
    expect(result.code).toBe('PHOTO_LIMIT');
  });

  it('previews selected photos, removes them and revokes object URLs', async () => {
    const created = [];
    const revoked = [];
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (f) => {
        created.push(f.name);
        return `blob:${f.name}`;
      },
      revokeObjectURL: (u) => revoked.push(u),
    });
    try {
      const onChange = vi.fn();
      const photos = [file('a.jpg', 'image/jpeg'), file('b.png', 'image/png')];
      const { container, unmount } = render(<PhotoPicker value={photos} onChange={onChange} />);
      expect(screen.getByAltText('Photo 1 preview')).toHaveAttribute('src', 'blob:a.jpg');
      await userEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }));
      expect(onChange).toHaveBeenCalledWith([photos[1]]);
      // The removed button is gone; focus must not fall back to the page body.
      expect(screen.getByLabelText(copy.LABELS.photos)).toHaveFocus();
      expect(await axeViolations(container)).toEqual([]);
      unmount();
      expect(revoked).toEqual(expect.arrayContaining(['blob:a.jpg', 'blob:b.png']));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows a device-side refusal next to the input', async () => {
    const onChange = vi.fn();
    render(<PhotoPicker value={[]} onChange={onChange} />);
    await userEvent.upload(screen.getByLabelText(copy.LABELS.photos), file('x.gif', 'image/gif'), {
      applyAccept: false,
    });
    expect(screen.getByRole('alert')).toHaveTextContent(copy.CODE_MESSAGES.FILE_TYPE_NOT_ALLOWED);
    expect(screen.getByLabelText(copy.LABELS.photos)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows a fresh device refusal over an older form error, and the form error unannounced', async () => {
    const { rerender } = render(
      <PhotoPicker value={[]} onChange={vi.fn()} error={copy.CODE_MESSAGES.PHOTOS_REQUIRED} />,
    );
    // The form's error summary announces form errors; the picker must not repeat it.
    expect(screen.getByText(copy.CODE_MESSAGES.PHOTOS_REQUIRED)).not.toHaveAttribute('role');
    await userEvent.upload(screen.getByLabelText(copy.LABELS.photos), file('x.heic', ''), {
      applyAccept: false,
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      copy.CODE_MESSAGES.PHOTO_HEIC_NOT_SUPPORTED,
    );
    rerender(
      <PhotoPicker value={[]} onChange={vi.fn()} error={copy.CODE_MESSAGES.PHOTOS_REQUIRED} />,
    );
    expect(screen.queryByText(copy.CODE_MESSAGES.PHOTOS_REQUIRED)).not.toBeInTheDocument();
  });
});

describe('PackagedLabelFields', () => {
  it('labels Use-by and Best Before distinctly and reports changes', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <PackagedLabelFields value={{}} onChange={onChange} errors={{ useBy: 'Required' }} />,
    );
    expect(screen.getByLabelText(copy.LABELS.useBy)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Label Best before date/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: copy.LABELS.unopened }));
    expect(onChange).toHaveBeenCalledWith({ unopened: true });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('reads the label-condition error as the checkboxes’ description', () => {
    render(
      <PackagedLabelFields
        value={{}}
        onChange={vi.fn()}
        errors={{ unopened: 'Confirm it is unopened.' }}
      />,
    );
    expect(
      screen.getByRole('checkbox', { name: copy.LABELS.unopened }),
    ).toHaveAccessibleDescription('Confirm it is unopened.');
  });
});

describe('RuleActivationForm (ADR-0015 D16)', () => {
  it('caps the approval reference at the shared limit and lists duplicate citations', () => {
    const dup = { ...fixtureRule, citations: [fixtureRule.citations[0], fixtureRule.citations[0]] };
    render(<RuleActivationForm rule={dup} onActivate={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByLabelText(copy.LABELS.approvalReference, { exact: false })).toHaveAttribute(
      'maxlength',
      String(RULE_LIMITS.approvalReferenceMax),
    );
    expect(
      within(screen.getByRole('region', { name: 'Citations' })).getAllByRole('listitem'),
    ).toHaveLength(2);
  });

  it('requires an approval reference and sends only that', async () => {
    const onActivate = vi.fn();
    const { container } = render(
      <RuleActivationForm rule={fixtureRule} onActivate={onActivate} onCancel={() => {}} />,
    );
    await userEvent.click(screen.getByRole('button', { name: copy.LABELS.activate }));
    expect(onActivate).not.toHaveBeenCalled();
    expect(screen.getByText(copy.CODE_MESSAGES.APPROVAL_REFERENCE_REQUIRED)).toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText(copy.LABELS.approvalReference),
      '  ADR-0015 §8 C2, approved 2027-01-15 ',
    );
    await userEvent.click(screen.getByRole('button', { name: copy.LABELS.activate }));
    expect(onActivate).toHaveBeenCalledWith({
      approvalReference: 'ADR-0015 §8 C2, approved 2027-01-15',
    });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('cannot activate a rule without a binding citation', () => {
    const guidanceOnly = {
      ...fixtureRule,
      citations: [{ ...fixtureRule.citations[0], binding: false }],
    };
    render(<RuleActivationForm rule={guidanceOnly} onActivate={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByRole('button', { name: copy.LABELS.activate })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/no binding citation/);
    expect(screen.getByText(/guidance only/)).toBeInTheDocument();
  });

  it('shows the server error passed back', () => {
    render(
      <RuleActivationForm
        rule={fixtureRule}
        onActivate={vi.fn()}
        onCancel={() => {}}
        error="Someone else changed this rule."
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Someone else changed this rule.');
  });
});
