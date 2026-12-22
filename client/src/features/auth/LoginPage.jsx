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
        <ul className="mt-2 grid grid-cols-3 gap-2">
          {ROLE_CARDS.map((role) => (
            <li
              key={role}
              title={t(`roleHints.${role}`)}
              className="rounded-xl bg-cream px-2 py-3 text-center text-sm font-medium ring-1 ring-inset ring-line"
            >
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
          type="email"
          autoComplete="email"
          inputMode="email"
          error={fieldErrorText(t, errors.email)}
          {...register('email')}
        />
        <div>
          <TextField
            label={t('fields.password')}
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            error={fieldErrorText(t, errors.password)}
            {...register('password')}
          />
          <CheckboxField
            label={t('auth.showPassword')}
            checked={showPassword}
            onChange={(event) => setShowPassword(event.target.checked)}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CheckboxField label={t('fields.rememberMe')} {...register('rememberMe')} />
          <Link to="/forgot-password" className="inline-flex min-h-11 items-center font-semibold">
            {t('auth.forgotLink')}
          </Link>
        </div>
        <Button type="submit" loading={isSubmitting} loadingText={t('auth.signingIn')}>
          {t('auth.loginButton')}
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
