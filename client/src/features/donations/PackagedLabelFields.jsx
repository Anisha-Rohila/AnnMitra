import { useId } from 'react';
import { DONATION_LIMITS, LABEL_STORAGE_CONDITIONS } from '@annmitra/shared';
import { SelectField, TextField } from '../../components/ui/Field.jsx';
import { LABELS, STORAGE_LABELS } from './copy.js';

/**
 * Label data for one sealed packaged item (ADR-0015 D10). Controlled: `value` is the item's
 * `packaged` object, `errors` maps field names to messages. Best Before is recorded but labelled
 * as not used, and is never presented as a deadline.
 *
 * @param {{ value: Record<string, unknown>, onChange: (next: Record<string, unknown>) => void,
 *   errors?: Record<string, string> }} props
 */
export function PackagedLabelFields({ value, onChange, errors = {} }) {
  const uid = useId();
  const set = (field) => (event) =>
    onChange({
      ...value,
      [field]: event.target.type === 'checkbox' ? event.target.checked : event.target.value,
    });

  return (
    <fieldset className="space-y-3">
      <legend className="font-semibold text-ink">Label details</legend>
      <TextField
        type="date"
        label={LABELS.useBy}
        value={value.useBy ?? ''}
        onChange={set('useBy')}
        error={errors.useBy}
        required
      />
      <TextField
        type="date"
        label={LABELS.bestBefore}
        value={value.bestBefore ?? ''}
        onChange={set('bestBefore')}
        error={errors.bestBefore}
        optional
      />
      <SelectField
        label={LABELS.labelStorage}
        value={value.labelStorage ?? ''}
        onChange={set('labelStorage')}
        error={errors.labelStorage}
        options={[
          { value: '', label: LABELS.chooseShort },
          ...LABEL_STORAGE_CONDITIONS.map((s) => ({ value: s, label: STORAGE_LABELS[s] })),
        ]}
      />
      <TextField
        label={LABELS.batchNumber}
        value={value.batchNumber ?? ''}
        onChange={set('batchNumber')}
        error={errors.batchNumber}
        maxLength={DONATION_LIMITS.batchNumberMax}
      />
      {[
        ['unopened', LABELS.unopened],
        ['storedAsLabelled', LABELS.storedAsLabelled],
      ].map(([field, label]) => (
        <label key={field} className="flex min-h-11 items-start gap-2">
          <input
            type="checkbox"
            className="mt-1 size-5"
            checked={value[field] === true}
            onChange={set(field)}
            aria-invalid={errors[field] ? true : undefined}
            aria-describedby={errors[field] ? `${uid}-label-error` : undefined}
          />
          <span>{label}</span>
        </label>
      ))}
      {(errors.unopened || errors.storedAsLabelled) && (
        <p id={`${uid}-label-error`} className="text-sm font-medium text-danger">
          {errors.unopened ?? errors.storedAsLabelled}
        </p>
      )}
    </fieldset>
  );
}
