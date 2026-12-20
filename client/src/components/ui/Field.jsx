import { forwardRef, useId } from 'react';

const inputClass = (invalid) =>
  `mt-1 block w-full min-h-11 rounded-xl border bg-white px-3.5 py-2.5 text-ink placeholder:text-ink-muted/70 focus:border-primary-700 ${
    invalid ? 'border-danger' : 'border-line'
  }`;

/** Label, hint and error wired to the control with aria-describedby (WCAG 1.3.1, 3.3.1). */
function FieldShell({ id, label, hint, error, optional, optionalText, children, className = '' }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block font-medium text-ink">
        {label}
        {optional && (
          <span className="ml-1 text-sm font-normal text-ink-muted">({optionalText})</span>
        )}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mt-0.5 text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id, hint, error) =>
  [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;

export const TextField = forwardRef(function TextField(
  { label, hint, error, optional, optionalText = 'optional', className, type = 'text', ...rest },
  ref,
) {
  const id = useId();
  return (
    <FieldShell {...{ id, label, hint, error, optional, optionalText, className }}>
      <input
        ref={ref}
        id={id}
        type={type}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass(error)}
        {...rest}
      />
    </FieldShell>
  );
});

export const SelectField = forwardRef(function SelectField(
  { label, hint, error, options, className, ...rest },
  ref,
) {
  const id = useId();
  return (
    <FieldShell {...{ id, label, hint, error, className }}>
      <select
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass(error)}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
});

export const TextAreaField = forwardRef(function TextAreaField(
  { label, hint, error, className, ...rest },
  ref,
) {
  const id = useId();
  return (
    <FieldShell {...{ id, label, hint, error, className }}>
      <textarea
        ref={ref}
        id={id}
        rows={3}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={inputClass(error)}
        {...rest}
      />
    </FieldShell>
  );
});

export const CheckboxField = forwardRef(function CheckboxField(
  { label, hint, error, className = '', ...rest },
  ref,
) {
  const id = useId();
  return (
    <div className={className}>
      <div className="flex min-h-11 items-center gap-3">
        <input
          ref={ref}
          id={id}
          type="checkbox"
          aria-describedby={describedBy(id, hint, error)}
          className="size-5 rounded accent-primary"
          {...rest}
        />
        <label htmlFor={id} className="text-ink">
          {label}
        </label>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="ml-8 text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="ml-8 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
});
