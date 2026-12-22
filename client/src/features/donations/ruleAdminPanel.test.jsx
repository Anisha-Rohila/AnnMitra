import { describe, expect, it, vi } from 'vitest';
import { act, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { axeViolations } from '../../test/axe.js';
import { PANEL_LABELS, RuleAdminPanel } from './RuleAdminPanel.jsx';
import { REQUEST_FAILED } from './copy.js';

const binding = {
  source: 'FIXTURE source',
  provision: 'FIXTURE provision',
  url: 'https://example.test/rule.pdf',
  binding: true,
};
const inactive = {
  id: 'r1',
  category: 'packaged_sealed',
  storage: 'room_temperature',
  version: 1,
  basis: 'label_use_by_date',
  citations: [binding],
  active: false,
};
const active = { ...inactive, id: 'r2', storage: 'refrigerated', active: true };

function fakeApi(overrides = {}) {
  return {
    fetchRules: vi.fn(async () => [inactive, active]),
    createRule: vi.fn(async () => ({})),
    createRuleVersion: vi.fn(async () => ({})),
    activateRule: vi.fn(async () => ({})),
    deactivateRule: vi.fn(async () => ({})),
    ...overrides,
  };
}

/** The row of the selectable pair whose storage label matches. */
const rowFor = (rows, storage) => rows.find((row) => within(row).queryByText(new RegExp(storage)));

/** Render inside a fresh query client with no automatic retries. */
const render = (ui) =>
  rtlRender(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const conflict = (code) => Object.assign(new Error(code), { status: 409, code });

describe('RuleAdminPanel', () => {
  it('shows loading, then the rule history, and passes axe', async () => {
    const api = fakeApi();
    const { container } = render(<RuleAdminPanel api={api} />);
    expect(screen.getByText(PANEL_LABELS.loading)).toBeInTheDocument();
    expect(await screen.findAllByRole('row')).toHaveLength(3);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows the fail-closed empty state with no rules', async () => {
    render(<RuleAdminPanel api={fakeApi({ fetchRules: vi.fn(async () => []) })} />);
    expect(await screen.findByText(/Posting is closed for every food/)).toBeInTheDocument();
  });

  it('shows a load error with a working retry', async () => {
    const fetchRules = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([inactive]);
    render(<RuleAdminPanel api={fakeApi({ fetchRules })} />);
    await userEvent.click(await screen.findByRole('button', { name: PANEL_LABELS.retry }));
    expect(await screen.findAllByRole('row')).toHaveLength(2);
    expect(fetchRules).toHaveBeenCalledTimes(2);
  });

  it('activates only through the approval-reference form, then reloads and announces', async () => {
    const api = fakeApi();
    render(<RuleAdminPanel api={api} />);
    const rows = await screen.findAllByRole('row');
    await userEvent.click(within(rowFor(rows, 'Room temperature')).getByRole('button'));
    expect(screen.queryByRole('button', { name: PANEL_LABELS.deactivate })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.activate }));
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 3, name: /Room temperature · v1/ }),
    );
    await userEvent.type(screen.getByLabelText(/Owner approval reference/), 'OWNER-REF-1');
    await userEvent.click(screen.getByRole('button', { name: 'Activate rule' }));
    await waitFor(() => expect(api.activateRule).toHaveBeenCalledWith('r1', 'OWNER-REF-1'));
    expect(await screen.findByRole('status')).toHaveTextContent(PANEL_LABELS.activated);
    expect(api.fetchRules).toHaveBeenCalledTimes(2);
  });

  it('keeps the form open and shows the server reason when activation is refused', async () => {
    const api = fakeApi({
      activateRule: vi.fn(async () => {
        throw conflict('RULE_STATE_CONFLICT');
      }),
    });
    render(<RuleAdminPanel api={api} />);
    const rows = await screen.findAllByRole('row');
    await userEvent.click(within(rowFor(rows, 'Room temperature')).getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.activate }));
    await userEvent.type(screen.getByLabelText(/Owner approval reference/), 'REF');
    await userEvent.click(screen.getByRole('button', { name: 'Activate rule' }));
    expect(await screen.findByText(/This rule changed since you opened it/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Owner approval reference/)).toBeInTheDocument();
    // A 409 means the rule changed underneath: the history is reloaded.
    await waitFor(() => expect(api.fetchRules).toHaveBeenCalledTimes(2));
  });

  it('deactivates an active rule only after confirmation; "keep" changes nothing', async () => {
    const api = fakeApi();
    render(<RuleAdminPanel api={api} />);
    const rows = await screen.findAllByRole('row');
    const activeRow = rowFor(rows, 'Refrigerated');
    await userEvent.click(within(activeRow).getByRole('button'));
    expect(screen.queryByRole('button', { name: PANEL_LABELS.activate })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.deactivate }));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.keep }));
    expect(api.deactivateRule).not.toHaveBeenCalled();
    await userEvent.click(within(activeRow).getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.deactivate }));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.confirmDeactivate }));
    await waitFor(() => expect(api.deactivateRule).toHaveBeenCalledWith('r2'));
    expect(await screen.findByRole('status')).toHaveTextContent(PANEL_LABELS.deactivated);
  });

  it('opens the create form, and a new version form fixed to the selected pair', async () => {
    render(<RuleAdminPanel api={fakeApi()} />);
    await userEvent.click(await screen.findByRole('button', { name: PANEL_LABELS.newRule }));
    expect(screen.getByRole('heading', { level: 3, name: PANEL_LABELS.newRule })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.close }));
    const rows = await screen.findAllByRole('row');
    await userEvent.click(within(rowFor(rows, 'Room temperature')).getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.newVersion }));
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('v1');
  });

  it('sends one deactivation for a double click', async () => {
    let finish;
    const api = fakeApi({ deactivateRule: vi.fn(() => new Promise((r) => (finish = r))) });
    render(<RuleAdminPanel api={api} />);
    const rows = await screen.findAllByRole('row');
    await userEvent.click(within(rowFor(rows, 'Refrigerated')).getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.deactivate }));
    const confirm = screen.getByRole('button', { name: PANEL_LABELS.confirmDeactivate });
    act(() => {
      confirm.click();
      confirm.click();
    });
    expect(api.deactivateRule).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(await screen.findByRole('status')).toHaveTextContent(PANEL_LABELS.deactivated);
  });

  // `apiRequest` always sets a code (NETWORK_ERROR, INTERNAL_ERROR, …), so test those, not
  // only a bare Error: a field-level "Check this field." here would point at no field.
  it.each([
    ['no code', new Error('offline')],
    ['NETWORK_ERROR', { status: 0, code: 'NETWORK_ERROR' }],
    ['INTERNAL_ERROR', { status: 500, code: 'INTERNAL_ERROR' }],
    ['RATE_LIMITED', { status: 429, code: 'RATE_LIMITED' }],
  ])('shows the request-failed message for a refusal with %s', async (_name, failure) => {
    const api = fakeApi({
      deactivateRule: vi.fn(async () => {
        throw failure;
      }),
    });
    render(<RuleAdminPanel api={api} />);
    const rows = await screen.findAllByRole('row');
    await userEvent.click(within(rowFor(rows, 'Refrigerated')).getByRole('button'));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.deactivate }));
    await userEvent.click(screen.getByRole('button', { name: PANEL_LABELS.confirmDeactivate }));
    expect(await screen.findByText(REQUEST_FAILED)).toBeInTheDocument();
    expect(screen.queryByText('Check this field.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: PANEL_LABELS.confirmDeactivate })).toBeEnabled();
  });
});
