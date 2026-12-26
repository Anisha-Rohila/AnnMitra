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
import {
  CATEGORY_LABELS,
  STORAGE_LABELS,
  messageFor,
  BASIS_LABELS,
  RULE_FORM_LABELS,
} from './copy.js';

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
      <p className="text-sm text-ink-muted">{RULE_FORM_LABELS.savedInactive}</p>
      {baseRule ? (
        <p className="font-medium">
          {RULE_FORM_LABELS.newVersionFor(
            `${CATEGORY_LABELS[baseRule.category]} · ${STORAGE_LABELS[baseRule.storage]}`,
          )}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label={RULE_FORM_LABELS.food}
            value={form.category}
            error={err('category')}
            options={[
              { value: '', label: RULE_FORM_LABELS.choose },
              ...ALL_FOOD_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
            ]}
            onChange={(e) => set({ category: e.target.value })}
          />
          <SelectField
            label={RULE_FORM_LABELS.storage}
            value={form.storage}
            error={err('storage')}
            options={[
              { value: '', label: RULE_FORM_LABELS.choose },
              ...ALL_STORAGE_CONDITIONS.map((s) => ({ value: s, label: STORAGE_LABELS[s] })),
            ]}
            onChange={(e) => set({ storage: e.target.value })}
          />
        </div>
      )}
      <SelectField
        label={RULE_FORM_LABELS.basis}
        value={form.basis}
        error={err('basis')}
        options={[
          { value: '', label: RULE_FORM_LABELS.choose },
          ...ALL_RULE_BASES.map((b) => ({
            value: b,
            label:
              b === RULE_BASIS.LABEL_USE_BY_DATE
                ? BASIS_LABELS.label_use_by_date
                : BASIS_LABELS.max_hours_since_preparation,
          })),
        ]}
        onChange={(e) => set({ basis: e.target.value })}
      />
      {form.basis === RULE_BASIS.MAX_HOURS_SINCE_PREPARATION && (
        <TextField
          label={RULE_FORM_LABELS.maxHours}
          type="number"
          inputMode="decimal"
          value={form.maxHours}
          error={err('maxHours')}
          onChange={(e) => set({ maxHours: e.target.value })}
        />
      )}
      {form.citations.map((c, i) => (
        <fieldset key={i} className="space-y-2 rounded-xl border border-line p-3">
          <legend className="px-1 font-medium">{RULE_FORM_LABELS.citation(i + 1)}</legend>
          <TextField
            label={RULE_FORM_LABELS.source}
            value={c.source}
            error={err(`citations.${i}.source`)}
            onChange={(e) => setCitation(i, { source: e.target.value })}
          />
          <TextField
            label={RULE_FORM_LABELS.provision}
            value={c.provision}
            error={err(`citations.${i}.provision`)}
            onChange={(e) => setCitation(i, { provision: e.target.value })}
          />
          <TextField
            label={RULE_FORM_LABELS.publishedOn}
            type="date"
            value={c.publishedOn}
            error={err(`citations.${i}.publishedOn`)}
            onChange={(e) => setCitation(i, { publishedOn: e.target.value })}
          />
          <TextField
            label={RULE_FORM_LABELS.url}
            type="url"
            value={c.url}
            error={err(`citations.${i}.url`)}
            onChange={(e) => setCitation(i, { url: e.target.value })}
          />
          <CheckboxField
            label={RULE_FORM_LABELS.binding}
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
        {RULE_FORM_LABELS.addCitation}
      </Button>
      <TextAreaField
        label={RULE_FORM_LABELS.rationale}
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
        {RULE_FORM_LABELS.save}
      </Button>
    </form>
  );
}
