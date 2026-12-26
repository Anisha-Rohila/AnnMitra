import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../i18n/index.js';
import en from '../../i18n/locales/en.js';
import hi from '../../i18n/locales/hi.js';
import pa from '../../i18n/locales/pa.js';
import { CODE_MESSAGES, FORM_LABELS, LABELS, LIST_LABELS, messageFor } from './copy.js';
import { PostFoodPage, POST_FOOD_LABELS } from './PostFoodPage.jsx';

/** Every string of a catalogue branch. */
const stringsOf = (node) =>
  Object.values(node).flatMap((v) => (v && typeof v === 'object' ? stringsOf(v) : [v]));

afterEach(async () => {
  i18n.removeResourceBundle('hi', 'translation');
  i18n.addResourceBundle('hi', 'translation', hi, true, true);
  await act(() => i18n.changeLanguage('en'));
});

describe('Phase 4 copy in the i18n catalogue (PHASE-4-PLAN §12 batch 8)', () => {
  it('reads English from en.js, with values filled in and plurals chosen', () => {
    expect(FORM_LABELS.post).toBe(en.donations.form.post);
    expect(FORM_LABELS.item(2)).toBe('Item 2');
    expect(FORM_LABELS.reviewPeople(1)).toBe('1 person');
    expect(FORM_LABELS.reviewPeople(5)).toBe('5 people');
    expect(FORM_LABELS.fixErrors(1)).toBe('Fix 1 problem to continue.');
    expect(FORM_LABELS.fixErrors(3)).toBe('Fix 3 problems to continue.');
    expect(LIST_LABELS.page(2, 7)).toBe('Page 2 of 7');
    expect(LABELS.removePhoto(3)).toBe('Remove photo 3');
  });

  it('leaves no unfilled placeholder in any message a code can show', () => {
    for (const message of Object.values(CODE_MESSAGES)) expect(message).not.toMatch(/\{\{/);
  });

  it('keeps Hindi and Punjabi without Phase 4 copy: food-safety wording awaits review', () => {
    expect(hi.donations).toBeUndefined();
    expect(pa.donations).toBeUndefined();
  });

  it('falls back to English for a draft locale with no Phase 4 strings', async () => {
    await act(() => i18n.changeLanguage('hi'));
    expect(FORM_LABELS.post).toBe('Post listing');
    expect(messageFor('SAFETY_RULE_MISSING')).toBe(
      'Not accepted yet: no active rule for this food and storage.',
    );
  });

  it('reads the current language on every access, and a page re-renders when it changes', async () => {
    const api = { fetchActiveRules: vi.fn(async () => []) };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PostFoodPage api={api} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: POST_FOOD_LABELS.title })).toBeVisible();

    // A test-only string stands in for a reviewed translation; nothing here is shipped.
    i18n.addResourceBundle(
      'hi',
      'translation',
      { donations: { postFood: { title: 'TEST-hi title' } } },
      true,
      true,
    );
    await act(() => i18n.changeLanguage('hi'));
    expect(screen.getByRole('heading', { name: 'TEST-hi title' })).toBeVisible();
    // Untranslated strings on the same page stay English.
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toHaveTextContent(
      'Post listing',
    );
    expect(screen.getByRole('button', { name: FORM_LABELS.post })).toBeDisabled();
  });

  it('every Phase 4 string is non-empty English text', () => {
    for (const text of stringsOf(en.donations)) {
      expect(typeof text).toBe('string');
      expect(text.trim()).not.toBe('');
    }
  });
});
