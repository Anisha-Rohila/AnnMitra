import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiRequest } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';
import { Button } from '../../components/ui/Button.jsx';
import { Alert, Card, StatusBadge } from '../../components/ui/Feedback.jsx';

/**
 * Verification state and the submit button (PHASE-3 §6).
 * @param {{ verification: any, submitPath: string, emailVerified: boolean,
 *   onChanged: (body: any) => void }} props
 */
export function VerificationStatus({ verification, submitPath, emailVerified, onChanged }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const { status } = verification;
  const canSubmit = status === 'unsubmitted' || status === 'rejected';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await apiRequest(submitPath, { method: 'POST' }));
      setSubmitted(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card aria-labelledby="verification-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="verification-title" className="text-2xl font-bold">
          {t('verification.title')}
        </h2>
        <StatusBadge status={status} label={t(`status.${status}`)} />
      </div>
      <div className="mt-3 grid gap-3">
        {status === 'pending' && <p>{t('verification.pendingNote')}</p>}
        {status === 'verified' && (
          <p>
            {t('verification.verifiedNote', {
              time: formatDateTime(verification.reviewedAt, i18n.language),
            })}
          </p>
        )}
        {status === 'unsubmitted' && <p>{t('verification.unsubmittedNote')}</p>}
        {status === 'rejected' && (
          <Alert tone="error">
            <p className="font-semibold">{t('verification.rejectedNote')}</p>
            <p className="mt-1 whitespace-pre-wrap">{verification.rejectionReason}</p>
          </Alert>
        )}
        {submitted && status === 'pending' && (
          <Alert tone="success">{t('verification.submitted')}</Alert>
        )}
        {error && (
          <Alert tone="error" focus>
            {errorMessage(t, error)}
          </Alert>
        )}
        {canSubmit && (
          <div>
            <Button
              onClick={submit}
              loading={busy}
              loadingText={t('verification.submitting')}
              disabled={!emailVerified}
              aria-describedby={emailVerified ? undefined : 'submit-email-first'}
            >
              {t('verification.submit')}
            </Button>
            {!emailVerified && (
              <p id="submit-email-first" className="mt-2 text-sm text-ink-muted">
                {t('verification.emailFirst')}
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
