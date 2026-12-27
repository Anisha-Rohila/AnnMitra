import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axeViolations } from '../../test/axe.js';
import { DonationList, LIST_LABELS } from './DonationList.jsx';
import { LABELS } from './copy.js';

const item = (id, status = 'listed') => ({
  id,
  status,
  items: [{ name: `Biscuits ${id}`, category: 'packaged_sealed' }],
  servings: 10,
  storage: 'room_temperature',
  safeUntil: '2026-12-23T18:30:00.000Z',
  pickupWindow: { start: '2026-12-23T04:30:00.000Z', end: '2026-12-23T06:30:00.000Z' },
});
const data = (items, extra = {}) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  serverTime: '2026-12-23T12:00:00.000Z',
  ...extra,
});
const noop = () => {};

describe('DonationList', () => {
  it('shows a labelled loading state', () => {
    render(<DonationList state="loading" onRetry={noop} onCancel={noop} onPage={noop} />);
    expect(screen.getByText(LIST_LABELS.loading)).toBeInTheDocument();
  });

  it('shows an error with a working retry', async () => {
    const onRetry = vi.fn();
    render(<DonationList state="error" onRetry={onRetry} onCancel={noop} onPage={noop} />);
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.retry }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('counts down from when its response arrived, so cached data never shows extra time', () => {
    // The page (server time 12:00) arrived 10 minutes before this render, as when cached data
    // is shown again: 6 h 20 min of the 6 h 30 min are left. Counting from the render instead
    // would show 6 h 30 min, more time than is left.
    const arrived = Date.parse('2026-12-23T12:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(arrived + 10 * 60_000);
    try {
      render(
        <DonationList
          state="ready"
          data={data([item('a')], { receivedAt: arrived })}
          onRetry={noop}
          onCancel={noop}
          onPage={noop}
        />,
      );
      expect(screen.getByText('6 h 20 min')).toBeInTheDocument();
      expect(screen.queryByText('6 h 30 min')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('shows an empty state', () => {
    render(
      <DonationList state="ready" data={data([])} onRetry={noop} onCancel={noop} onPage={noop} />,
    );
    expect(screen.getByText(LIST_LABELS.empty)).toBeInTheDocument();
  });

  it('offers cancel only for listed donations and asks for confirmation first', async () => {
    const onCancel = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <DonationList
        state="ready"
        data={data([item('a'), item('b', 'cancelled'), item('c', 'expired')])}
        onRetry={noop}
        onCancel={onCancel}
        onPage={noop}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: LIST_LABELS.cancel });
    expect(buttons).toHaveLength(1);
    // Every status is shown in words; expiry is never described as "unsafe" (ADR-0015 D15).
    for (const label of ['Listed', 'Cancelled', 'Use-by time passed']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    await userEvent.click(buttons[0]);
    expect(onCancel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.keep }));
    expect(onCancel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.cancel }));
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.confirm }));
    expect(onCancel).toHaveBeenCalledWith('a');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows the server conflict message when the cancel loses a race', async () => {
    const onCancel = vi.fn().mockRejectedValue({ code: 'DONATION_STATE_CONFLICT' });
    render(
      <DonationList
        state="ready"
        data={data([item('a')])}
        onRetry={noop}
        onCancel={onCancel}
        onPage={noop}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.cancel }));
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.confirm }));
    expect(await screen.findByText(/can no longer be cancelled/)).toBeInTheDocument();
  });

  it.each(['NETWORK_ERROR', 'INTERNAL_ERROR', 'RATE_LIMITED'])(
    'shows the request-failed message (not a field message) when a cancel fails with %s',
    async (code) => {
      const onCancel = vi.fn().mockRejectedValue({ code });
      render(
        <DonationList
          state="ready"
          data={data([item('a')])}
          onRetry={noop}
          onCancel={onCancel}
          onPage={noop}
        />,
      );
      await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.cancel }));
      await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.confirm }));
      expect(await screen.findByRole('alert')).toHaveTextContent(LABELS.requestFailed);
      expect(screen.queryByText('Check this field.')).not.toBeInTheDocument();
    },
  );

  it('pages with the server total and disables out-of-range buttons', async () => {
    const onPage = vi.fn();
    render(
      <DonationList
        state="ready"
        data={data([item('a')], { total: 41 })}
        onRetry={noop}
        onCancel={noop}
        onPage={onPage}
      />,
    );
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: LIST_LABELS.previous })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.next }));
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it('sends one cancel for a double click, and keeps "Keep" disabled while it runs', async () => {
    let finish;
    const onCancel = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    render(
      <DonationList
        state="ready"
        data={data([item('a')])}
        onRetry={noop}
        onCancel={onCancel}
        onPage={noop}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: LIST_LABELS.cancel }));
    const confirm = screen.getByRole('button', { name: LIST_LABELS.confirm });
    act(() => {
      confirm.click();
      confirm.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: LIST_LABELS.keep })).toBeDisabled();
    await act(async () => finish());
    expect(screen.queryByRole('button', { name: LIST_LABELS.keep })).toBeNull();
  });

  it('keeps keyboard focus inside the cancel confirmation and restores it when it closes (B1)', async () => {
    const user = userEvent.setup();
    const props = { state: 'ready', onRetry: noop, onPage: noop };
    // As on the real page, the cancelled listing is re-fetched before the cancel resolves.
    const onCancel = vi.fn(async (id) => {
      view.rerender(
        <DonationList {...props} data={data([item(id, 'cancelled')])} onCancel={onCancel} />,
      );
    });
    const view = render(<DonationList {...props} data={data([item('a')])} onCancel={onCancel} />);

    await user.tab();
    expect(screen.getByRole('button', { name: LIST_LABELS.cancel })).toHaveFocus();
    // Opening the confirmation focuses the safe choice, not the destructive one.
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: LIST_LABELS.keep })).toHaveFocus();
    // "Keep it" returns focus to the button that opened the confirmation.
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: LIST_LABELS.cancel })).toHaveFocus();
    expect(onCancel).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: LIST_LABELS.confirm })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onCancel).toHaveBeenCalledWith('a');
    // After a successful cancel the listing itself has focus, not the document body.
    await waitFor(() => expect(screen.getByRole('listitem')).toHaveFocus());
    expect(screen.queryByRole('button', { name: LIST_LABELS.cancel })).toBeNull();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });
});
