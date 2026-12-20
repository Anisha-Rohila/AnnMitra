import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp } from '../../test/renderApp.jsx';
import { mockApi, publicConfig, signedOutRefresh } from '../../test/mockApi.js';

// Framer Motion caches the preference per module instance, so this case has its own file.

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

describe('motion without a reduced-motion preference', () => {
  it('the card slides in (so the test above is meaningful)', async () => {
    prefersReducedMotion(false);
    mockApi({ 'GET /config/public': publicConfig, 'POST /auth/refresh': signedOutRefresh });
    renderApp('/login');
    const heading = await screen.findByRole('heading', { name: 'Welcome back' });
    expect(heading.closest('.max-w-md').style.transform).toMatch(/translateY\((?!0)/);
  });
});
