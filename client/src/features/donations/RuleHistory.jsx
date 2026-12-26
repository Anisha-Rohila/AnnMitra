import { CATEGORY_LABELS, STORAGE_LABELS, BASIS_LABELS, HISTORY_LABELS } from './copy.js';

/**
 * Every version of the food-safety rules, newest first per pair, as returned by
 * `GET /admin/food-safety-rules`. Inactive versions are labelled as such, never as approved.
 * Shown inside `RuleAdminPanel` (routed by patch 4).
 * @param {{ rules: Array<object>, onSelect?: (rule: object) => void }} props
 */
export function RuleHistory({ rules, onSelect }) {
  if (!Array.isArray(rules) || rules.length === 0) {
    return <p className="text-ink-muted">No rules yet. Posting is closed for every food.</p>;
  }
  const sorted = [...rules].sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.storage.localeCompare(b.storage) ||
      b.version - a.version,
  );
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">Food-safety rule versions</caption>
      <thead>
        <tr>
          <th scope="col">{HISTORY_LABELS.foodAndStorage}</th>
          <th scope="col">{HISTORY_LABELS.version}</th>
          <th scope="col">{HISTORY_LABELS.basis}</th>
          <th scope="col">{HISTORY_LABELS.bindingCitation}</th>
          <th scope="col">{HISTORY_LABELS.state}</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((rule) => {
          const binding = rule.citations?.some((c) => c.binding === true);
          return (
            <tr key={rule.id} className="border-t border-line">
              <td>
                {onSelect ? (
                  <button
                    type="button"
                    className="min-h-11 text-left text-primary-700 underline"
                    onClick={() => onSelect(rule)}
                  >
                    {CATEGORY_LABELS[rule.category]} · {STORAGE_LABELS[rule.storage]}
                  </button>
                ) : (
                  `${CATEGORY_LABELS[rule.category]} · ${STORAGE_LABELS[rule.storage]}`
                )}
              </td>
              <td>v{rule.version}</td>
              <td>
                {BASIS_LABELS[rule.basis]}
                {rule.maxHours ? HISTORY_LABELS.hours(rule.maxHours) : ''}
              </td>
              <td>{binding ? HISTORY_LABELS.bindingYes : HISTORY_LABELS.bindingNo}</td>
              <td>
                {rule.active
                  ? rule.approvalReference
                    ? HISTORY_LABELS.activeWithReference(rule.approvalReference)
                    : HISTORY_LABELS.active
                  : HISTORY_LABELS.inactive}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
