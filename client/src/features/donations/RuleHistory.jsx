import { CATEGORY_LABELS, STORAGE_LABELS } from './copy.js';

const BASIS_LABELS = Object.freeze({
  max_hours_since_preparation: 'Hours since preparation',
  label_use_by_date: 'Label Use-by / Expiry date',
});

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
          <th scope="col">Food and storage</th>
          <th scope="col">Version</th>
          <th scope="col">Basis</th>
          <th scope="col">Binding citation</th>
          <th scope="col">State</th>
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
                {rule.maxHours ? ` (${rule.maxHours} h)` : ''}
              </td>
              <td>{binding ? 'Yes' : 'No — cannot be activated'}</td>
              <td>
                {rule.active
                  ? `Active${rule.approvalReference ? ` (${rule.approvalReference})` : ''}`
                  : 'Inactive'}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
