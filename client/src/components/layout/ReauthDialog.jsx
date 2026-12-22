import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { signIn } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { clearSession, useAuthStore } from '../../stores/authStore.js';
import { Button } from '../ui/Button.jsx';
import { TextField } from '../ui/Field.jsx';
import { Alert } from '../ui/Feedback.jsx';

/**
 * Password prompt for `AUTH_REAUTH_REQUIRED` (PHASE-1 §10). A modal over the current page, so
 * unsaved form data stays where it is. Uses the native <dialog> for focus trapping and Esc.
 */
export function ReauthDialog() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const ref = useRef(null);
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn({ email: user.email, password });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby="reauth-title"
      onCancel={(event) => event.preventDefault()}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-[var(--radius-card)] p-6 shadow-[var(--shadow-card)] backdrop:bg-ink/50"
    >
      <h2 id="reauth-title" className="text-2xl font-bold">
        {t('reauth.title')}
      </h2>
      <p className="mt-2 text-ink-muted">{t('reauth.body')}</p>
      <form onSubmit={submit} className="mt-4 grid gap-4">
        {error && <Alert tone="error">{errorMessage(t, error)}</Alert>}
        <TextField
          label={t('fields.password')}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          autoFocus
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy}>
            {t('reauth.button')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              clearSession(null);
              navigate('/login', { replace: true });
            }}
          >
            {t('reauth.signOutInstead')}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
