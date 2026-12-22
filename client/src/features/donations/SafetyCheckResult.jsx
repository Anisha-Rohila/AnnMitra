import { Alert } from '../../components/ui/Feedback.jsx';
import { DISCLAIMER, messageFor } from './copy.js';

/**
 * Presents a `checkDonationSafety` result (shared, PHASE-4 §4) as guidance. The server decides;
 * this only explains. An "ok" result is never worded as the food being safe (ADR-0015 D15).
 *
 * @param {{ result: { ok: boolean, errors: Array<{ path: string, code: string }> } | null,
 *   itemNames?: string[] }} props
 */
export function SafetyCheckResult({ result, itemNames = [] }) {
  if (!result) return null;
  if (result.ok) {
    return (
      <Alert tone="info">
        <p>Within the limits of the current rules.</p>
        <p className="mt-1 text-sm">{DISCLAIMER}</p>
      </Alert>
    );
  }
  // One line per distinct message, naming the item where the path points to one.
  const lines = [];
  const seen = new Set();
  for (const { path, code } of result.errors) {
    const match = /^items\.(\d+)/.exec(path ?? '');
    const name = match ? itemNames[Number(match[1])] : undefined;
    const line = name ? `${name}: ${messageFor(code)}` : messageFor(code);
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  return (
    <Alert tone="error">
      <p className="font-semibold">This listing cannot be posted yet.</p>
      <ul className="mt-1 list-disc pl-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Alert>
  );
}
