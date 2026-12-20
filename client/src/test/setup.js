import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { resetAuth } from '../stores/authStore.js';

afterEach(() => {
  cleanup();
  resetAuth();
  window.history.replaceState(null, '', '/');
});

// jsdom has no matchMedia; tests that need reduced motion override this.
if (!window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  });
}
window.scrollTo = () => {};
import '@testing-library/jest-dom/vitest';
