import { useId } from 'react';
import { ALL_FOOD_CATEGORIES, ALL_STORAGE_CONDITIONS } from '@annmitra/shared';
import { CATEGORY_LABELS, LABELS, STORAGE_LABELS } from './copy.js';

/**
 * Whether an active rule exists for a pair. `activeRules` comes from `GET /food-safety-rules`
 * (PHASE-4 §6); with no rules, nothing is selectable (fail closed).
 * @param {Array<{ category: string, storage: string }>} activeRules
 */
export const availablePairs = (activeRules) =>
  new Set(
    (Array.isArray(activeRules) ? activeRules : [])
      // Malformed entries never count as a rule (fail closed): unknown or missing values are skipped.
      .filter(
        (r) =>
          ALL_FOOD_CATEGORIES.includes(r?.category) && ALL_STORAGE_CONDITIONS.includes(r?.storage),
      )
      .map((r) => `${r.category}|${r.storage}`),
  );

/**
 * Category and storage choice. A category without an active rule for the chosen storage is
 * disabled and explained as "not accepted yet", never as "unsafe" (ADR-0015 D15).
 *
 * @param {{ category: string, storage: string, activeRules: Array<object>,
 *   onChange: (next: { category?: string, storage?: string }) => void }} props
 */
export function FoodPairSelector({ category, storage, activeRules, onChange }) {
  const pairs = availablePairs(activeRules);
  const uid = useId();
  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="font-medium text-ink">Storage</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {ALL_STORAGE_CONDITIONS.map((s) => (
            <label
              key={s}
              className="flex min-h-11 items-center gap-2 rounded-xl border border-line px-3"
            >
              <input
                type="radio"
                name={`${uid}-storage`}
                value={s}
                checked={storage === s}
                onChange={() => onChange({ storage: s })}
              />
              {STORAGE_LABELS[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="font-medium text-ink">Food</legend>
        <ul className="mt-1 space-y-1">
          {ALL_FOOD_CATEGORIES.map((c) => {
            const available = Boolean(storage) && pairs.has(`${c}|${storage}`);
            const hintId = `${uid}-${c}-hint`;
            return (
              <li key={c}>
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name={`${uid}-category`}
                    value={c}
                    checked={category === c}
                    disabled={!available}
                    aria-describedby={available ? undefined : hintId}
                    onChange={() => onChange({ category: c })}
                  />
                  <span>{CATEGORY_LABELS[c]}</span>
                </label>
                {!available && (
                  <p id={hintId} className="ml-7 text-sm text-ink-muted">
                    {LABELS.pairUnavailable}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>
    </div>
  );
}
