import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh } from '../../test/mockApi.js';

/** matchMedia that reports the user's reduced-motion preference. */
function prefersReducedMotion(reduce) {
  vi.stubGlobal('matchMedia', (query) => ({
    matches: reduce && query.includes('prefers-reduced-motion') && !query.includes('no-preference'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  window.matchMedia = globalThis.matchMedia;
}

describe('motion (ADR-0010: MotionConfig reducedMotion="user")', () => {
  it('with reduced motion requested, the card appears without a transform animation', async () => {
    prefersReducedMotion(true);
    mockApi({ 'GET /config/public': publicConfig, 'POST /auth/refresh': signedOutRefresh });
    renderApp('/login');
    const heading = await screen.findByRole('heading', { name: 'Welcome back' });
    const card = heading.closest('.max-w-md');
    // Framer Motion skips transform animations: the first frame is already in place.
    expect(card.style.transform).not.toMatch(/translateY\((?!0)/);
  });
});
