import { useState } from 'react';
import {
  ALL_FOOD_CATEGORIES,
  ALL_RULE_BASES,
  ALL_STORAGE_CONDITIONS,
  RULE_BASIS,
  createFoodSafetyRuleSchema,
  createFoodSafetyRuleVersionSchema,
} from '@annmitra/shared';
import { Button } from '../../components/ui/Button.jsx';
import {
  CheckboxField,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui/Field.jsx';
import { CATEGORY_LABELS, STORAGE_LABELS, messageFor } from './copy.js';

const emptyCitation = () => ({
  source: '',
  provision: '',
  publishedOn: '',
  url: '',
  binding: false,
});

/**
 * Admin form to create a rule, or a new version of `baseRule` (category and storage fixed).
 * The result is always **inactive** (ADR-0015 D16); activation is the separate
 * `RuleActivationForm`. Shown inside `RuleAdminPanel` (routed by patch 4).
 * @param {{ baseRule?: { category: string, storage: string } | null,
 *   onSubmit: (data: object) => void, busy?: boolean, serverError?: string | null }} props
 */
export function RuleForm({ baseRule = null, onSubmit, busy = false, serverError }) {
  const [form, setForm] = useState({
    category: baseRule?.category ?? '',
    storage: baseRule?.storage ?? '',
    basis: '',
    maxHours: '',
    citations: [emptyCitation()],
    rationale: '',
  });
  const [errors, setErrors] = useState({});
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const err = (path) => messageFor(errors[path]);

  function submit(event) {
    event.preventDefault();
    const body = {
      ...(!baseRule && {
        category: form.category || undefined,
        storage: form.storage || undefined,
      }),
      basis: form.basis || undefined,
      ...(form.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION && {
        maxHours: form.maxHours === '' ? undefined : Number(form.maxHours),
      }),
      citations: form.citations,
      rationale: form.rationale.trim(),
    };
    const schema = baseRule ? createFoodSafetyRuleVersionSchema : createFoodSafetyRuleSchema;
    const result = schema.safeParse(body);
    if (!result.success) {
      const found = {};
      for (const issue of result.error.issues)
        found[issue.path.join('.') || 'form'] ??= issue.message;
      setErrors(found);
      return;
    }
    setErrors({});
    onSubmit(result.data);
  }

  const setCitation = (i, patch) =>
    set({ citations: form.citations.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <p className="text-sm text-ink-muted">
        The rule is saved inactive. It changes nothing until it is activated separately with an
        owner approval reference.
      </p>
      {baseRule ? (
        <p className="font-medium">
          New version for {CATEGORY_LABELS[baseRule.category]} · {STORAGE_LABELS[baseRule.storage]}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Food"
            value={form.category}
            error={err('category')}
            options={[
              { value: '', label: 'Choose…' },
              ...ALL_FOOD_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
            ]}
            onChange={(e) => set({ category: e.target.value })}
          />
          <SelectField
            label="Storage"
            value={form.storage}
            error={err('storage')}
            options={[
              { value: '', label: 'Choose…' },
              ...ALL_STORAGE_CONDITIONS.map((s) => ({ value: s, label: STORAGE_LABELS[s] })),
            ]}
            onChange={(e) => set({ storage: e.target.value })}
          />
        </div>
      )}
      <SelectField
        label="Basis"
        value={form.basis}
        error={err('basis')}
        options={[
          { value: '', label: 'Choose…' },
          ...ALL_RULE_BASES.map((b) => ({
            value: b,
            label:
              b === RULE_BASIS.LABEL_USE_BY_DATE
                ? 'Label Use-by / Expiry date'
                : 'Hours since preparation',
          })),
        ]}
        onChange={(e) => set({ basis: e.target.value })}
      />
      {form.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION && (
        <TextField
          label="Maximum hours"
          type="number"
          inputMode="decimal"
          value={form.maxHours}
          error={err('maxHours')}
          onChange={(e) => set({ maxHours: e.target.value })}
        />
      )}
      {form.citations.map((c, i) => (
        <fieldset key={i} className="space-y-2 rounded-xl border border-line p-3">
          <legend className="px-1 font-medium">Citation {i + 1}</legend>
          <TextField
            label="Source"
            value={c.source}
            error={err(`citations.${i}.source`)}
            onChange={(e) => setCitation(i, { source: e.target.value })}
          />
          <TextField
            label="Exact provision"
            value={c.provision}
            error={err(`citations.${i}.provision`)}
            onChange={(e) => setCitation(i, { provision: e.target.value })}
          />
          <TextField
            label="Published on"
            type="date"
            value={c.publishedOn}
            error={err(`citations.${i}.publishedOn`)}
            onChange={(e) => setCitation(i, { publishedOn: e.target.value })}
          />
          <TextField
            label="Official URL (https)"
            type="url"
            value={c.url}
            error={err(`citations.${i}.url`)}
            onChange={(e) => setCitation(i, { url: e.target.value })}
          />
          <CheckboxField
            label="Binding regulation (not guidance)"
            checked={c.binding}
            onChange={(e) => setCitation(i, { binding: e.target.checked })}
          />
        </fieldset>
      ))}
      {err('citations') && <p className="text-sm text-danger">{err('citations')}</p>}
      <Button
        type="button"
        variant="secondary"
        disabled={form.citations.length >= 5}
        onClick={() => set({ citations: [...form.citations, emptyCitation()] })}
      >
        Add citation
      </Button>
      <TextAreaField
        label="Rationale"
        value={form.rationale}
        error={err('rationale')}
        onChange={(e) => set({ rationale: e.target.value })}
      />
      {serverError && (
        <p role="alert" className="text-danger">
          {serverError}
        </p>
      )}
      <Button type="submit" loading={busy}>
        Save inactive rule
      </Button>
    </form>
  );
}
