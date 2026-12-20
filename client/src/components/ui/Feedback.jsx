import { useEffect, useRef } from 'react';

const TONES = {
  info: 'bg-info-bg text-ink ring-primary/30',
  success: 'bg-success-bg text-success ring-success/30',
  error: 'bg-danger-bg text-danger ring-danger/30',
};

/**
 * Message box. Errors use role="alert" (announced at once); others role="status".
 * `focus` moves keyboard focus to it, e.g. after a failed submit.
 */
export function Alert({ tone = 'info', children, focus = false, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus, children]);
  return (
    <div
      ref={ref}
      tabIndex={focus ? -1 : undefined}
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-xl px-4 py-3 ring-1 ring-inset ${TONES[tone]} ${className}`}
    >
      {children}
    </div>
  );
}

export function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return (
    <Tag
      className={`rounded-[var(--radius-card)] bg-white p-5 shadow-[var(--shadow-card)] sm:p-6 ${className}`}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function Spinner({ label }) {
  return (
    <div role="status" className="flex items-center gap-3 py-8 text-ink-muted">
      <span
        aria-hidden="true"
        className="size-5 rounded-full border-2 border-primary border-r-transparent motion-safe:animate-spin"
      />
      <span>{label}</span>
    </div>
  );
}

const BADGES = {
  unsubmitted: 'bg-panel text-ink',
  pending: 'bg-info-bg text-primary-800 ring-1 ring-primary/30',
  verified: 'bg-success-bg text-success',
  rejected: 'bg-danger-bg text-danger',
};

export function StatusBadge({ status, label }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-semibold ${BADGES[status] ?? BADGES.unsubmitted}`}
    >
      {label}
    </span>
  );
}

/**
 * The page's main heading. Layouts move focus to it after client-side navigation, so screen
 * reader users hear the new page (PHASE-2 §5, 2.9).
 */
export function PageHeading({ children, lead }) {
  return (
    <header className="mb-6">
      <h1 tabIndex={-1} className="text-3xl font-bold text-ink outline-none sm:text-4xl">
        {children}
      </h1>
      {lead && <p className="mt-2 max-w-prose text-ink-muted">{lead}</p>}
    </header>
  );
}
