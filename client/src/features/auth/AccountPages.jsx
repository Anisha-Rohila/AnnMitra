import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { changePasswordSchema } from '@annmitra/shared';
import { apiRequest, signOutEverywhere } from '../../lib/api.js';
import { errorMessage, fieldErrorText } from '../../lib/errors.js';
import { deviceName, formatDateTime } from '../../lib/format.js';
import { clearSession, setSession } from '../../stores/authStore.js';
import { Button } from '../../components/ui/Button.jsx';
import { TextField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { useApiForm } from './useAuthForm.js';

/** Change password (ADR-0013 §3): the response carries this device's new token. */
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const { form, formError, submitWith } = useApiForm(changePasswordSchema, {
    currentPassword: '',
    newPassword: '',
  });
  const {
    register,
    reset,
    formState: { errors, isSubmitting },
  } = form;
  const onSubmit = submitWith(async (values) => {
    setDone(false);
    const body = await apiRequest('/auth/change-password', { method: 'POST', body: values });
    setSession({ accessToken: body.accessToken });
    reset();
    setDone(true);
  });
  return (
    <div className="max-w-lg">
      <PageHeading lead={t('auth.changeLead')}>{t('auth.changeTitle')}</PageHeading>
      <Card>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          {done && <Alert tone="success">{t('auth.changeDone')}</Alert>}
          {formError && (
            <Alert tone="error" focus>
              {errorMessage(t, formError)}
            </Alert>
          )}
          <TextField
            label={t('fields.currentPassword')}
            type="password"
            autoComplete="current-password"
            error={fieldErrorText(t, errors.currentPassword)}
            {...register('currentPassword')}
          />
          <TextField
            label={t('fields.newPassword')}
            hint={t('fields.passwordHint')}
            type="password"
            autoComplete="new-password"
            error={fieldErrorText(t, errors.newPassword)}
            {...register('newPassword')}
          />
          <Button type="submit" loading={isSubmitting}>
            {t('auth.changeButton')}
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** Devices: list and revoke sessions; revoking this device signs it out. */
export function SessionsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => apiRequest('/auth/sessions').then((body) => body.sessions),
  });
  const revoke = useMutation({
    mutationFn: (session) =>
      apiRequest(`/auth/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' }).then(
        () => session,
      ),
    onSuccess: (session) => {
      if (session.current) {
        clearSession(null);
        queryClient.clear();
        navigate('/login', { replace: true });
      } else {
        queryClient.invalidateQueries({ queryKey: ['sessions'] });
      }
    },
  });
  const revokeAll = useMutation({
    mutationFn: () => signOutEverywhere(),
    onSettled: () => {
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });

  return (
    <div className="max-w-2xl">
      <PageHeading lead={t('sessions.lead')}>{t('sessions.title')}</PageHeading>
      {sessions.isPending && <Spinner label={t('app.loading')} />}
      {sessions.isError && <Alert tone="error">{errorMessage(t, sessions.error)}</Alert>}
      {revoke.isError && <Alert tone="error">{errorMessage(t, revoke.error)}</Alert>}
      {sessions.data && (
        <ul className="grid gap-3">
          {sessions.data.map((session) => (
            <li key={session.id}>
              <Card as="div" className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {deviceName(session.userAgent) ?? t('sessions.unknownDevice')}
                    {session.current && (
                      <span className="ml-2 rounded-full bg-panel px-2 py-0.5 text-sm text-primary-800">
                        {t('sessions.current')}
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-ink-muted">
                    {t('sessions.lastUsed', {
                      time: formatDateTime(session.lastUsedAt, i18n.language),
                    })}
                    {' · '}
                    {t('sessions.signedIn', {
                      time: formatDateTime(session.createdAt, i18n.language),
                    })}
                    {session.persistent && ` · ${t('sessions.remembered')}`}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  loading={revoke.isPending && revoke.variables?.id === session.id}
                  onClick={() => revoke.mutate(session)}
                >
                  {t('sessions.revoke')}
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6">
        <Button variant="danger" loading={revokeAll.isPending} onClick={() => revokeAll.mutate()}>
          {t('sessions.revokeAll')}
        </Button>
      </div>
    </div>
  );
}
