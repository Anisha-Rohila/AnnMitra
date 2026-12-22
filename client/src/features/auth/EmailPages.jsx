import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  forgotPasswordSchema,
  resendVerificationSchema,
  resetPasswordSchema,
} from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { errorMessage, fieldErrorText } from '../../lib/errors.js';
import { Button } from '../../components/ui/Button.jsx';
import { TextField } from '../../components/ui/Field.jsx';
import { Alert, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { takeTokenFromHash, useApiForm } from './useAuthForm.js';

const ToLogin = () => {
  const { t } = useTranslation();
  return (
    <Link to="/login" className="inline-flex min-h-11 items-center font-semibold">
      {t('auth.toLogin')}
    </Link>
  );
};

export function CheckEmailPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeading lead={t('auth.checkEmailBody')}>{t('auth.checkEmailTitle')}</PageHeading>
      <div className="flex flex-wrap gap-4">
        <Link to="/resend-verification" className="inline-flex min-h-11 items-center font-semibold">
          {t('auth.resendLink')}
        </Link>
        <ToLogin />
      </div>
    </>
  );
}

/** `/verify-email#token=…`: the token is removed from the address before the request. */
export function VerifyEmailPage() {
  const { t } = useTranslation();
  const [token] = useState(() => takeTokenFromHash());
  const [state, setState] = useState(token ? 'working' : 'failed');
  const started = useRef(false);
  useEffect(() => {
    // StrictMode runs effects twice in development; verify once.
    if (started.current || !token) return;
    started.current = true;
    apiRequest('/auth/verify-email', { method: 'POST', body: { token }, auth: false }).then(
      () => setState('done'),
      () => setState('failed'),
    );
  }, [token]);
  if (state === 'working') return <Spinner label={t('auth.verifyTitle')} />;
  if (state === 'done') {
    return (
      <>
        <PageHeading lead={t('auth.verifiedBody')}>{t('auth.verifiedTitle')}</PageHeading>
        <ToLogin />
      </>
    );
  }
  return (
    <>
      <PageHeading lead={t('auth.verifyFailedBody')}>{t('auth.verifyFailedTitle')}</PageHeading>
      <Link to="/resend-verification" className="inline-flex min-h-11 items-center font-semibold">
        {t('auth.resendTitle')}
      </Link>
    </>
  );
}

/** One-field email form with a neutral result (the same whether or not the account exists). */
function NeutralEmailForm({ schema, path, title, lead, button, done }) {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const { form, formError, submitWith } = useApiForm(schema, { email: '' });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;
  const onSubmit = submitWith(async (values) => {
    await apiRequest(path, { method: 'POST', body: values, auth: false });
    setSent(true);
  });
  return (
    <>
      <PageHeading lead={lead}>{title}</PageHeading>
      {sent ? (
        <>
          <Alert tone="success">{done}</Alert>
          <div className="mt-4">
            <ToLogin />
          </div>
        </>
      ) : (
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError && (
            <Alert tone="error" focus>
              {errorMessage(t, formError)}
            </Alert>
          )}
          <TextField
            label={t('fields.email')}
            type="email"
            autoComplete="email"
            error={fieldErrorText(t, errors.email)}
            {...register('email')}
          />
          <Button type="submit" loading={isSubmitting}>
            {button}
          </Button>
          <ToLogin />
        </form>
      )}
    </>
  );
}

export function ResendVerificationPage() {
  const { t } = useTranslation();
  return (
    <NeutralEmailForm
      schema={resendVerificationSchema}
      path="/auth/resend-verification"
      title={t('auth.resendTitle')}
      button={t('auth.resendButton')}
      done={t('auth.resendDone')}
    />
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  return (
    <NeutralEmailForm
      schema={forgotPasswordSchema}
      path="/auth/forgot-password"
      title={t('auth.forgotTitle')}
      lead={t('auth.forgotLead')}
      button={t('auth.forgotButton')}
      done={t('auth.forgotDone')}
    />
  );
}

/** `/reset-password#token=…`: the token is read once and removed from the address. */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [token] = useState(() => takeTokenFromHash() ?? '');
  const [done, setDone] = useState(false);
  const { form, formError, submitWith } = useApiForm(resetPasswordSchema, {
    token,
    newPassword: '',
  });
  const {
    register,
    formState: { errors, isSubmitting },
  } = form;
  const onSubmit = submitWith(async (values) => {
    await apiRequest('/auth/reset-password', { method: 'POST', body: values, auth: false });
    setDone(true);
  });
  if (!token) {
    return (
      <>
        <PageHeading lead={t('auth.verifyFailedBody')}>{t('auth.verifyFailedTitle')}</PageHeading>
        <Link to="/forgot-password" className="inline-flex min-h-11 items-center font-semibold">
          {t('auth.forgotTitle')}
        </Link>
      </>
    );
  }
  return (
    <>
      <PageHeading>{t('auth.resetTitle')}</PageHeading>
      {done ? (
        <>
          <Alert tone="success">{t('auth.resetDone')}</Alert>
          <div className="mt-4">
            <ToLogin />
          </div>
        </>
      ) : (
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {formError && (
            <Alert tone="error" focus>
              {errorMessage(t, formError)}
            </Alert>
          )}
          <TextField
            label={t('fields.newPassword')}
            hint={t('fields.passwordHint')}
            type="password"
            autoComplete="new-password"
            error={fieldErrorText(t, errors.newPassword)}
            {...register('newPassword')}
          />
          <Button type="submit" loading={isSubmitting}>
            {t('auth.resetButton')}
          </Button>
        </form>
      )}
    </>
  );
}
