import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { LivePickupPreview, PREVIEW_LABELS } from './LivePickupPreview.jsx';
import { axeViolations } from '../../test/axe.js';

describe('LivePickupPreview (non-working preview, owner choice (a))', () => {
  it('is visibly marked as sample data and not live', () => {
    render(<LivePickupPreview />);
    expect(screen.getByText(PREVIEW_LABELS.sample)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(PREVIEW_LABELS.notLive);
  });

  it('offers no working action', () => {
    render(<LivePickupPreview />);
    for (const name of [PREVIEW_LABELS.call, PREVIEW_LABELS.message]) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('announces the progress steps and marks the current one', () => {
    render(<LivePickupPreview />);
    const list = within(screen.getByRole('region', { name: PREVIEW_LABELS.progress }));
    const current = list.getAllByRole('listitem').filter((li) => li.getAttribute('aria-current'));
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent('On the way to pickup (current step)');
    expect(screen.getByRole('img', { name: PREVIEW_LABELS.mapLabel })).toBeInTheDocument();
  });

  it('never claims food is safe, and passes axe', async () => {
    const { container } = render(<LivePickupPreview />);
    expect(container.textContent).not.toMatch(/\bsafe\b|certified|verified/i);
    expect(await axeViolations(container)).toEqual([]);
  });
});
