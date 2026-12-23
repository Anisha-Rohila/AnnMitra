import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DONATION_LIMITS } from '@annmitra/shared';
import userEvent from '@testing-library/user-event';
import { axeViolations } from '../../test/axe.js';
import { DonationForm } from './DonationForm.jsx';
import { DonationSummary } from './DonationSummary.jsx';
import { RuleForm } from './RuleForm.jsx';
import { RuleHistory } from './RuleHistory.jsx';
import { FORM_LABELS, LABELS, messageFor } from './copy.js';
import {
  emptyForm,
  emptyItem,
  isDirty,
  istToIso,
  isoToIst,
  toPayload,
  validateForm,
} from './donationForm.js';

// In-test fixtures only: no real rule or declaration text exists in the client.
const FIXTURE_RULES = [{ category: 'packaged_sealed', storage: 'room_temperature' }];
const FIXTURE_DECLARATION = { version: 'fixture-v1', text: 'Fixture declaration text.' };

function validForm() {
  const item = {
    ...emptyItem(),
    name: 'Biscuits',
    category: 'packaged_sealed',
    quantityValue: '2',
    quantityUnit: 'packets',
    allergenStatus: 'declared',
    allergenItems: ['gluten_cereals'],
    packaged: {
      useBy: '2099-01-10',
      labelStorage: 'room_temperature',
      batchNumber: 'B1',
      unopened: true,
      storedAsLabelled: true,
    },
  };
  return {
    ...emptyForm(),
    items: [item],
    servings: '10',
    estKg: '1.5',
    storage: 'room_temperature',
    safeUntil: '2099-01-09T18:00',
    pickupStart: '2099-01-09T10:00',
    pickupEnd: '2099-01-09T12:00',
    address: {
      line1: '1 Main Road',
      city: 'Mohali',
      state: 'Punjab',
      postalCode: '140307',
      landmark: '',
    },
    lat: '30.68',
    lng: '76.66',
    declarationAccepted: true,
  };
}

describe('IST conversion', () => {
  it('reads datetime-local as IST regardless of the device time zone', () => {
    expect(istToIso('2026-12-24T00:00')).toBe('2026-12-23T18:30:00.000Z');
    expect(istToIso('2026-12-21T05:29')).toBe('2026-12-20T23:59:00.000Z');
  });

  it.each(['', '2026-12-24', '2026-12-24T00:00:00Z', '2026-13-01T00:00', 'x', null, 5])(
    'refuses %s',
    (value) => expect(istToIso(value)).toBeUndefined(),
  );

  it('round-trips through isoToIst', () => {
    expect(isoToIst('2026-12-23T18:30:00.000Z')).toBe('2026-12-24T00:00');
    expect(isoToIst(istToIso('2027-03-01T23:59'))).toBe('2027-03-01T23:59');
    expect(isoToIst('nope')).toBe('');
  });
});

describe('toPayload and validateForm', () => {
  it('builds a payload the shared schema accepts', () => {
    const { data, errors } = validateForm(validForm(), 'fixture-v1');
    expect(errors).toEqual({});
    expect(data.items[0].packaged.useBy).toBe('2099-01-10');
    expect(data.declaration).toEqual({ accepted: true, version: 'fixture-v1' });
    expect(data).not.toHaveProperty('preparedAt');
  });

  it('omits packaged details for non-packaged items and requires preparedAt', () => {
    const form = validForm();
    form.items[0] = { ...form.items[0], category: 'cooked_meal' };
    const payload = toPayload(form, 'v');
    expect(payload.items[0]).not.toHaveProperty('packaged');
    expect(validateForm(form, 'v').errors.preparedAt).toBe('PREPARED_AT_REQUIRED');
  });

  it('sends no allergen items unless declared', () => {
    const form = validForm();
    form.items[0] = { ...form.items[0], allergenStatus: 'none', allergenItems: ['milk'] };
    expect(toPayload(form, 'v').items[0].allergens).toEqual({ status: 'none', items: [] });
  });

  it('never sends Best Before unless entered, and sends it only as recorded data', () => {
    const form = validForm();
    expect(toPayload(form, 'v').items[0].packaged).not.toHaveProperty('bestBefore');
    form.items[0].packaged.bestBefore = '2098-01-01';
    expect(toPayload(form, 'v').items[0].packaged.bestBefore).toBe('2098-01-01');
  });

  it('reports field paths for an empty form', () => {
    const { data, errors } = validateForm(emptyForm(), undefined);
    expect(data).toBeNull();
    expect(errors['items.0.name']).toBeDefined();
    expect(errors.storage).toBeDefined();
    expect(errors.safeUntil).toBeDefined();
  });

  it('refuses an unticked declaration', () => {
    const form = { ...validForm(), declarationAccepted: false };
    expect(validateForm(form, 'v').errors['declaration.accepted']).toBe('DECLARATION_REQUIRED');
  });

  it('tracks unsaved changes', () => {
    expect(isDirty(emptyForm())).toBe(false);
    expect(isDirty({ ...emptyForm(), notes: 'x' })).toBe(true);
  });
});

describe('DonationForm', () => {
  it('is closed when no declaration version is approved (production state)', () => {
    render(<DonationForm activeRules={FIXTURE_RULES} declaration={null} onSubmit={vi.fn()} />);
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
    expect(screen.getByText(messageFor('DECLARATION_VERSION_INVALID'))).toBeInTheDocument();
    expect(screen.queryByText(FORM_LABELS.acceptDeclaration)).toBeNull();
  });

  it('caps text fields at the shared limits, so typing cannot exceed what the server accepts', () => {
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getAllByLabelText(FORM_LABELS.itemName)[0]).toHaveAttribute(
      'maxlength',
      String(DONATION_LIMITS.itemNameMax),
    );
    expect(screen.getByLabelText(FORM_LABELS.notes)).toHaveAttribute(
      'maxlength',
      String(DONATION_LIMITS.notesMax),
    );
  });

  it('is closed when no rule is active, even with a declaration', () => {
    render(<DonationForm activeRules={[]} declaration={FIXTURE_DECLARATION} onSubmit={vi.fn()} />);
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
    expect(screen.getByText(FORM_LABELS.noRules)).toBeInTheDocument();
  });

  it('disables categories without an active rule and never says "unsafe"', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    await user.click(screen.getByLabelText('Room temperature'));
    const select = screen.getByLabelText(FORM_LABELS.category);
    const options = within(select).getAllByRole('option');
    expect(options.find((o) => o.value === 'packaged_sealed')).not.toBeDisabled();
    expect(options.find((o) => o.value === 'cooked_meal')).toBeDisabled();
    expect(container.textContent.toLowerCase()).not.toMatch(/\bunsafe\b|safe to eat/);
  });

  it('adds and removes items, up to 20', async () => {
    const user = userEvent.setup();
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: FORM_LABELS.addItem }));
    expect(screen.getByRole('group', { name: 'Item 2' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: FORM_LABELS.removeItem(2) }));
    expect(screen.queryByRole('group', { name: 'Item 2' })).toBeNull();
    expect(screen.queryByRole('button', { name: FORM_LABELS.removeItem(1) })).toBeNull();
    for (let i = 1; i < 20; i += 1) {
      fireEvent.click(screen.getByRole('button', { name: FORM_LABELS.addItem }));
    }
    expect(screen.getByRole('button', { name: FORM_LABELS.addItem })).toBeDisabled();
  });

  it('shows packaged label fields only for sealed packaged food', async () => {
    const user = userEvent.setup();
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText(LABELS.useBy)).toBeNull();
    await user.click(screen.getByLabelText('Room temperature'));
    await user.selectOptions(screen.getByLabelText(FORM_LABELS.category), 'packaged_sealed');
    expect(screen.getByLabelText(LABELS.useBy)).toBeInTheDocument();
    expect(screen.queryByLabelText(FORM_LABELS.preparedAt)).toBeNull();
  });

  it('blocks submit with an error summary, focuses it, and calls nothing', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={onSubmit}
      />,
    );
    await user.click(screen.getByRole('button', { name: FORM_LABELS.post }));
    const summary = screen.getByRole('alert');
    expect(summary).toHaveFocus();
    expect(summary.textContent).toMatch(/Fix \d+ problems/);
    expect(within(summary).getByText(messageFor('PHOTOS_REQUIRED'))).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('links each field error to its field, so it is read when the field is reached', async () => {
    const user = userEvent.setup();
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: FORM_LABELS.post }));
    const storage = screen.getByRole('group', { name: FORM_LABELS.storage });
    expect(storage).toHaveAccessibleDescription(/.+/);
    const category = screen.getByLabelText(FORM_LABELS.category);
    expect(category).toHaveAttribute('aria-invalid', 'true');
    expect(category).toHaveAccessibleDescription(/.+/);
  });

  it('shows the server error passed by the parent (no fake success)', () => {
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
        serverError="Something went wrong."
      />,
    );
    expect(screen.getByText('Something went wrong.')).toBeInTheDocument();
  });

  it('disables posting while busy', () => {
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
        busy
      />,
    );
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
  });

  it('warns before leaving with unsaved changes', async () => {
    const user = userEvent.setup();
    render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    await user.type(screen.getByLabelText(FORM_LABELS.notes), 'x');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('has no axe violations', async () => {
    const { container } = render(
      <DonationForm
        activeRules={FIXTURE_RULES}
        declaration={FIXTURE_DECLARATION}
        onSubmit={vi.fn()}
      />,
    );
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('RuleForm', () => {
  const fill = async (user, { binding = true } = {}) => {
    await user.selectOptions(screen.getByLabelText('Food'), 'packaged_sealed');
    await user.selectOptions(screen.getByLabelText('Storage'), 'room_temperature');
    await user.selectOptions(screen.getByLabelText('Basis'), 'label_use_by_date');
    await user.type(screen.getByLabelText('Source'), 'Fixture regulation');
    await user.type(screen.getByLabelText('Exact provision'), 'Reg 1');
    fireEvent.change(screen.getByLabelText('Published on'), { target: { value: '2020-01-01' } });
    await user.type(screen.getByLabelText('Official URL (https)'), 'https://example.org/reg.pdf');
    if (binding) await user.click(screen.getByLabelText('Binding regulation (not guidance)'));
    await user.type(screen.getByLabelText('Rationale'), 'Fixture');
  };

  it('submits a parsed rule with no state fields', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<RuleForm onSubmit={onSubmit} />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Save inactive rule' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const data = onSubmit.mock.calls[0][0];
    expect(data).toMatchObject({ category: 'packaged_sealed', basis: 'label_use_by_date' });
    expect(data).not.toHaveProperty('active');
    expect(data).not.toHaveProperty('version');
  });

  it('refuses a non-https URL', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<RuleForm onSubmit={onSubmit} />);
    await fill(user);
    const url = screen.getByLabelText('Official URL (https)');
    await user.clear(url);
    await user.type(url, 'http://example.org');
    await user.click(screen.getByRole('button', { name: 'Save inactive rule' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(messageFor('URL_INVALID'))).toBeInTheDocument();
  });

  it('asks for maximum hours only for the hours basis', async () => {
    const user = userEvent.setup();
    render(<RuleForm onSubmit={vi.fn()} />);
    expect(screen.queryByLabelText('Maximum hours')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Basis'), 'max_hours_since_preparation');
    expect(screen.getByLabelText('Maximum hours')).toBeInTheDocument();
  });

  it('a new version fixes category and storage and omits them', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <RuleForm baseRule={{ category: 'dairy', storage: 'refrigerated' }} onSubmit={onSubmit} />,
    );
    expect(screen.queryByLabelText('Food')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Basis'), 'label_use_by_date');
    await user.type(screen.getByLabelText('Source'), 'S');
    await user.type(screen.getByLabelText('Exact provision'), 'P');
    fireEvent.change(screen.getByLabelText('Published on'), { target: { value: '2020-01-01' } });
    await user.type(screen.getByLabelText('Official URL (https)'), 'https://example.org');
    await user.type(screen.getByLabelText('Rationale'), 'R');
    await user.click(screen.getByRole('button', { name: 'Save inactive rule' }));
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('category');
  });

  it('caps citations at five and has no axe violations', async () => {
    const user = userEvent.setup();
    const { container } = render(<RuleForm onSubmit={vi.fn()} />);
    const add = screen.getByRole('button', { name: 'Add citation' });
    for (let i = 0; i < 4; i += 1) await user.click(add);
    expect(add).toBeDisabled();
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('RuleHistory and DonationSummary', () => {
  const rules = [
    {
      id: 'a',
      category: 'packaged_sealed',
      storage: 'room_temperature',
      version: 1,
      basis: 'label_use_by_date',
      citations: [{ binding: false }],
      active: false,
    },
    {
      id: 'b',
      category: 'packaged_sealed',
      storage: 'room_temperature',
      version: 2,
      basis: 'label_use_by_date',
      citations: [{ binding: true }],
      active: true,
      approvalReference: 'FIXTURE-REF',
    },
  ];

  it('shows an empty, fail-closed state', () => {
    render(<RuleHistory rules={[]} />);
    expect(screen.getByText(/Posting is closed for every food/)).toBeInTheDocument();
  });

  it('lists newest version first, marks inactive and uncited versions', async () => {
    const onSelect = vi.fn();
    const { container } = render(<RuleHistory rules={rules} onSelect={onSelect} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('v2')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Active (FIXTURE-REF)')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Inactive')).toBeInTheDocument();
    expect(within(rows[1]).getByText('No — cannot be activated')).toBeInTheDocument();
    await userEvent.setup().click(within(rows[1]).getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith(rules[0]);
    expect(await axeViolations(container)).toEqual([]);
  });

  const donation = {
    id: 'd1',
    status: 'listed',
    items: [{ name: 'Biscuits', category: 'packaged_sealed' }],
    servings: 10,
    storage: 'room_temperature',
    safeUntil: '2026-12-23T18:30:00.000Z',
    pickupWindow: { start: '2026-12-23T04:30:00.000Z', end: '2026-12-23T06:30:00.000Z' },
  };

  it('shows times in IST, the disclaimer and a countdown only while listed', async () => {
    const serverTime = '2026-12-23T12:00:00.000Z';
    const { container, rerender } = render(
      <DonationSummary
        donation={donation}
        serverTime={serverTime}
        receivedAt={Date.parse(serverTime)}
      />,
    );
    expect(container.textContent).toMatch(/24 Dec 2026/);
    expect(container.textContent).toMatch(/AnnMitra does not inspect/);
    expect(screen.getByText('about 10 people')).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
    rerender(
      <DonationSummary donation={{ ...donation, status: 'expired' }} serverTime={serverTime} />,
    );
    expect(screen.getByText('Use-by time passed')).toBeInTheDocument();
    expect(container.querySelector('[aria-live]')).toBeNull();
  });
});
