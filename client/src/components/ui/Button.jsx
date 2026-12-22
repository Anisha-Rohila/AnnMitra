import { forwardRef } from 'react';

const VARIANTS = {
  primary: 'bg-primary text-white hover:bg-primary-700 disabled:bg-primary/60',
  secondary:
    'bg-cream text-primary-700 ring-1 ring-inset ring-primary-700/40 hover:bg-panel disabled:opacity-60',
  ghost: 'text-primary-700 hover:bg-panel disabled:opacity-60',
  danger: 'bg-danger text-white hover:bg-danger/90 disabled:opacity-60',
};

/**
 * Button with a 44 px minimum target (WCAG 2.2 target size). `loading` disables it and
 * shows `loadingText` while keeping the accessible name meaningful.
 */
export const Button = forwardRef(function Button(
  {
    variant = 'primary',
    loading = false,
    loadingText,
    className = '',
    children,
    type = 'button',
    disabled,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 py-2.5 font-semibold transition-colors motion-safe:transition-transform motion-safe:active:scale-[0.98] disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="size-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
        />
      )}
      {loading && loadingText ? loadingText : children}
    </button>
  );
});
