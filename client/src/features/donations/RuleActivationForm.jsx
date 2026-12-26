import { useState } from 'react';
import { RULE_LIMITS, activateFoodSafetyRuleSchema, hasBindingCitation } from '@annmitra/shared';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Feedback.jsx';
import { TextField } from '../../components/ui/Field.jsx';
import { ACTIVATION_LABELS, CATEGORY_LABELS, LABELS, STORAGE_LABELS, messageFor } from './copy.js';

/**
 * Admin confirmation before activating a rule version (ADR-0015 D16). Shows what will be
 * activated and its citations, requires the owner approval reference, and refuses on the device
 * when no citation is binding. The server repeats every check; `onActivate` performs the request
 * and its errors are shown through `error`.
 *
 * @param {{ rule: { category: string, storage: string, version: number, basis: string,
 *   maxHours?: number, citations: Array<{ source: string, provision: string, url: string,
 *   binding: boolean }> },
 *   onActivate: (body: { approvalReference: string }) => Promise<void> | void,
 *   onCancel: () => void, busy?: boolean, error?: string }} props
 */
export function RuleActivationForm({ rule, onActivate, onCancel, busy = false, error }) {
  const [reference, setReference] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const binding = hasBindingCitation(rule);

  return (
    <form
      noValidate
      aria-labelledby="activate-rule-title"
      onSubmit={async (event) => {
        event.preventDefault();
        const parsed = activateFoodSafetyRuleSchema.safeParse({ approvalReference: reference });
        if (!parsed.success) {
          setFieldError(messageFor(parsed.error.issues[0]?.message));
          return;
        }
        setFieldError(null);
        await onActivate(parsed.data);
      }}
      className="space-y-4"
    >
      <h2 id="activate-rule-title" className="text-lg font-semibold">
        {LABELS.confirmActivation}
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-muted">{ACTIVATION_LABELS.food}</dt>
        <dd>{CATEGORY_LABELS[rule.category] ?? rule.category}</dd>
        <dt className="text-ink-muted">{ACTIVATION_LABELS.storage}</dt>
        <dd>{STORAGE_LABELS[rule.storage] ?? rule.storage}</dd>
        <dt className="text-ink-muted">{ACTIVATION_LABELS.version}</dt>
        <dd>{rule.version}</dd>
        <dt className="text-ink-muted">{ACTIVATION_LABELS.limit}</dt>
        <dd>
          {rule.basis === 'max_hours_since_preparation'
            ? ACTIVATION_LABELS.hoursAfterPreparation(rule.maxHours)
            : ACTIVATION_LABELS.labelUseBy}
        </dd>
      </dl>
      <section aria-label={ACTIVATION_LABELS.citations}>
        <h3 className="font-medium">{ACTIVATION_LABELS.citations}</h3>
        <ul className="mt-1 list-disc pl-5 text-sm">
          {rule.citations.map((c, i) => (
            <li key={i}>
              {c.source}, {c.provision} —{' '}
              {c.binding ? ACTIVATION_LABELS.binding : ACTIVATION_LABELS.guidanceOnly}
            </li>
          ))}
        </ul>
      </section>
      {!binding && <Alert tone="error">{ACTIVATION_LABELS.noBinding}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <TextField
        label={LABELS.approvalReference}
        hint={LABELS.approvalReferenceHint}
        value={reference}
        maxLength={RULE_LIMITS.approvalReferenceMax}
        onChange={(event) => setReference(event.target.value)}
        error={fieldError ?? undefined}
        required
      />
      <div className="flex gap-3">
        <Button
          type="submit"
          disabled={!binding}
          loading={busy}
          loadingText={ACTIVATION_LABELS.activating}
        >
          {LABELS.activate}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          {LABELS.cancel}
        </Button>
      </div>
    </form>
  );
}
