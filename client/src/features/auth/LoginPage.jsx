import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loginSchema } from '@annmitra/shared';
import { signIn } from '../../lib/api.js';
import { errorMessage, fieldErrorText } from '../../lib/errors.js';
import { useAuthStore } from '../../stores/authStore.js';
import { Button } from '../../components/ui/Button.jsx';
import { CheckboxField, TextField } from '../../components/ui/Field.jsx';
import { Alert, PageHeading } from '../../components/ui/Feedback.jsx';
import { useApiForm } from './useAuthForm.js';

const ROLE_CARDS = ['donor', 'ngo', 'volunteer'];

/** Line icons for the role cards (decorative). */
const ROLE_ICONS = {
  donor: 'M5 11h14a7 7 0 0 1-14 0zM4 11h16M12 3v4m-2-2 2-2 2 2',
  ngo: 'M4 11 12 4l8 7v9H4zM12 17l-2.2-2a1.5 1.5 0 0 1 2.2-2 1.5 1.5 0 0 1 2.2 2z',
  volunteer: 'M6 18a3 3 0 1 0 0-.01M18 18a3 3 0 1 0 0-.01M6 18l4-7h5l3 7M10 11 8.5 7H7m8 4-1-4h2',
};

function RoleIcon({ role }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="size-6 text-primary"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ROLE_ICONS[role]} />
    </svg>
  );
}

function EyeIcon({ open }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {!open && <path d="M4 4l16 16" />}
    </svg>
  );
}

/**
 * Login (PHASE-1 §3.1): email and password only (D12), "Remember me" (D13). The role cards
 * describe who uses AnnMitra and send nothing (D14); the phone code button is hidden (D15).
 */
export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const reason = useAuthStore((state) => state.reason);
  const [showPassword, setShowPassword] = useState(false);
  const { form, formError, submitWith } = useApiForm(loginSchema, {
    email: '',
    password: '',
    rememberMe: false,
  });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;

  const onSubmit = submitWith(async (values) => {
    await signIn(values);
    const from = location.state?.from;
    navigate(
      typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/',
      {
        replace: true,
      },
    );
  });

  return (
    <>
      <PageHeading lead={t('auth.loginLead')}>{t('auth.loginTitle')}</PageHeading>
      <section aria-labelledby="who-uses">
        <h2 id="who-uses" className="text-sm font-semibold text-ink">
          {t('auth.loginRoleHint')}
        </h2>
        <ul className="mt-2 grid grid-cols-3 gap-3">
          {ROLE_CARDS.map((role) => (
            <li
              key={role}
              title={t(`roleHints.${role}`)}
              className="flex flex-col items-center gap-2 rounded-2xl bg-white px-2 py-4 text-center font-medium text-ink ring-1 ring-inset ring-line"
            >
              <RoleIcon role={role} />
              {t(`roles.${role}`)}
            </li>
          ))}
        </ul>
      </section>
      <form onSubmit={onSubmit} noValidate className="mt-6 grid gap-4">
        {reason && !formError && (
          <Alert tone="info">
            {t(`errors.${reason}`, { defaultValue: t('auth.signedOutReason') })}
          </Alert>
        )}
        {formError && (
          <Alert tone="error" focus>
            {errorMessage(t, formError)}
          </Alert>
        )}
        <TextField
          label={t('fields.email')}
          placeholder={t('auth.emailPlaceholder')}
          type="email"
          autoComplete="email"
          inputMode="email"
          error={fieldErrorText(t, errors.email)}
          {...register('email')}
        />
        <TextField
          label={t('fields.password')}
          placeholder={t('auth.passwordPlaceholder')}
          type={showPassword ? 'text' : 'password'}
          autoComplete="current-password"
          error={fieldErrorText(t, errors.password)}
          trailing={
            <button
              type="button"
              aria-pressed={showPassword}
              aria-label={t('auth.showPassword')}
              onClick={() => setShowPassword((shown) => !shown)}
              className="inline-flex size-11 items-center justify-center rounded-lg text-ink-muted hover:text-ink"
            >
              <EyeIcon open={!showPassword} />
            </button>
          }
          {...register('password')}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CheckboxField label={t('fields.rememberMe')} {...register('rememberMe')} />
          <Link to="/forgot-password" className="inline-flex min-h-11 items-center font-semibold">
            {t('auth.forgotLink')}
          </Link>
        </div>
        <Button
          type="submit"
          loading={isSubmitting}
          loadingText={t('auth.signingIn')}
          className="min-h-13 rounded-2xl text-lg"
        >
          {t('auth.loginButton')}
          {!isSubmitting && <span aria-hidden="true">→</span>}
        </Button>
        <p className="text-center text-ink-muted">
          {t('auth.noAccount')}{' '}
          <Link to="/register" className="font-semibold">
            {t('nav.register')}
          </Link>
        </p>
      </form>
    </>
  );
}
