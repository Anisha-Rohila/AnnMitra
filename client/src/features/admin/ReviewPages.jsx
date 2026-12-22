import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { REASON_MAX_LENGTH } from '@annmitra/shared';
import { apiRequest, downloadDocument } from '../../lib/api.js';
import { errorMessage, fieldErrorText } from '../../lib/errors.js';
import { formatBytes, formatDateTime } from '../../lib/format.js';
import { Button } from '../../components/ui/Button.jsx';
import { TextAreaField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner, StatusBadge } from '../../components/ui/Feedback.jsx';

function DocumentList({ documents, basePath }) {
  const { t, i18n } = useTranslation();
  const [error, setError] = useState(null);
  return (
    <Card aria-labelledby="review-docs">
      <h2 id="review-docs" className="text-xl font-bold">
        {t('documents.title')}
      </h2>
      {error && <Alert tone="error">{errorMessage(t, error)}</Alert>}
      {documents.length === 0 ? (
        <p className="mt-2 text-ink-muted">{t('documents.none')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-semibold">{t(`documents.kinds.${doc.kind}`)}</p>
                <p className="text-sm text-ink-muted">
                  {doc.fileName} · {formatBytes(doc.size)} ·{' '}
                  {formatDateTime(doc.uploadedAt, i18n.language)}
                </p>
              </div>
              <Button
                variant="secondary"
                aria-label={`${t('common.download')}: ${doc.fileName}`}
                onClick={() =>
                  downloadDocument(`${basePath}/${doc.id}`, doc.fileName).catch(setError)
                }
              >
                {t('common.download')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Verify / reject (or revoke) with a reason the owner reads (PHASE-3 §6). */
function DecisionForm({ status, path, onDecided }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const decide = useMutation({
    mutationFn: (body) => apiRequest(path, { method: 'POST', body }),
    onSuccess: (body) => {
      setReason('');
      onDecided(body);
    },
  });
  if (status !== 'pending' && status !== 'verified') return null;
  const reasonError = decide.error?.details?.find((d) => d.path === 'reason');
  return (
    <Card aria-labelledby="decision-title">
      <h2 id="decision-title" className="text-xl font-bold">
        {t('admin.decisionTitle')}
      </h2>
      <div className="mt-3 grid gap-3">
        {decide.isSuccess && <Alert tone="success">{t('admin.decided')}</Alert>}
        {decide.isError && !reasonError && (
          <Alert tone="error">{errorMessage(t, decide.error)}</Alert>
        )}
        <TextAreaField
          label={t('admin.reason')}
          maxLength={REASON_MAX_LENGTH}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          error={reasonError ? fieldErrorText(t, { message: reasonError.code }) : undefined}
        />
        <div className="flex flex-wrap gap-3">
          {status === 'pending' && (
            <Button
              loading={decide.isPending && decide.variables?.decision === 'verify'}
              onClick={() => decide.mutate({ decision: 'verify' })}
            >
              {t('admin.verify')}
            </Button>
          )}
          <Button
            variant="danger"
            loading={decide.isPending && decide.variables?.decision === 'reject'}
            onClick={() => decide.mutate({ decision: 'reject', reason })}
          >
            {status === 'verified' ? t('admin.revoke') : t('admin.reject')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Detail({ label, children }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-medium break-words">{children ?? '—'}</dd>
    </>
  );
}

function Back() {
  const { t } = useTranslation();
  return (
    <Link
      to="/admin/verifications"
      className="mb-2 inline-flex min-h-11 items-center font-semibold"
    >
      ← {t('common.back')}
    </Link>
  );
}

export function OrganizationReviewPage() {
  const { t, i18n } = useTranslation();
  // The route parameter is decoded: encode it again so it stays one path segment.
  const id = encodeURIComponent(useParams().id);
  const queryClient = useQueryClient();
  const key = ['admin', 'organization', id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiRequest(`/admin/organizations/${id}`),
  });
  if (query.isPending) return <Spinner label={t('app.loading')} />;
  if (query.isError) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;
  const { organization: org, owner } = query.data;
  const v = org.verification;
  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Back />
        <PageHeading>{org.name}</PageHeading>
        <p className="-mt-4 flex items-center gap-3">
          {t(`organizationTypes.${org.type}`)}
          <StatusBadge status={v.status} label={t(`status.${v.status}`)} />
        </p>
      </div>
      {v.status === 'rejected' && v.rejectionReason && (
        <Alert tone="info">
          {t('verification.rejectedNote')} {v.rejectionReason}
        </Alert>
      )}
      <Card aria-labelledby="org-details">
        <h2 id="org-details" className="text-xl font-bold">
          {t('admin.reviewTitle')}
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          <Detail label={t('organization.registrationNo')}>{org.registrationNo}</Detail>
          <Detail label={t('organization.fssaiNo')}>{org.fssaiNo}</Detail>
          <Detail label={t('organization.address')}>
            {[
              org.address.line1,
              org.address.line2,
              org.address.city,
              org.address.state,
              org.address.postalCode,
            ]
              .filter(Boolean)
              .join(', ')}
          </Detail>
          <Detail label={t('fields.location')}>
            {org.location && (
              <a
                href={`https://www.openstreetmap.org/?mlat=${org.location.lat}&mlon=${org.location.lng}#map=16/${org.location.lat}/${org.location.lng}`}
                target="_blank"
                rel="noreferrer noopener"
              >
                {org.location.lat}, {org.location.lng}
              </a>
            )}
          </Detail>
          {org.dailyCapacityServings && (
            <Detail label={t('organization.dailyCapacityServings')}>
              {org.dailyCapacityServings}
            </Detail>
          )}
          {org.beneficiaryCount && (
            <Detail label={t('organization.beneficiaryCount')}>{org.beneficiaryCount}</Detail>
          )}
          {org.dietaryAccepts.length > 0 && (
            <Detail label={t('organization.dietaryAccepts')}>
              {org.dietaryAccepts.map((d) => t(`organization.diet.${d}`)).join(', ')}
            </Detail>
          )}
          <Detail label={t('admin.submittedAt')}>
            {v.submittedAt && formatDateTime(v.submittedAt, i18n.language)}
          </Detail>
          {owner && (
            <Detail label={t('admin.owner')}>
              {owner.name} · {owner.email} · {owner.phone} ·{' '}
              {owner.isEmailVerified
                ? t('dashboard.emailVerified')
                : t('dashboard.emailUnverified')}
            </Detail>
          )}
        </dl>
      </Card>
      <DocumentList documents={v.documents} basePath={`/admin/organizations/${id}/documents`} />
      <DecisionForm
        status={v.status}
        path={`/admin/organizations/${id}/verification`}
        onDecided={(body) => {
          queryClient.setQueryData(key, body);
          queryClient.invalidateQueries({ queryKey: ['admin'] });
        }}
      />
    </div>
  );
}

export function VolunteerReviewPage() {
  const { t, i18n } = useTranslation();
  // The route parameter is decoded: encode it again so it stays one path segment.
  const id = encodeURIComponent(useParams().id);
  const queryClient = useQueryClient();
  const key = ['admin', 'volunteer', id];
  const query = useQuery({ queryKey: key, queryFn: () => apiRequest(`/admin/volunteers/${id}`) });
  if (query.isPending) return <Spinner label={t('app.loading')} />;
  if (query.isError) return <Alert tone="error">{errorMessage(t, query.error)}</Alert>;
  const { volunteer } = query.data;
  const v = volunteer.idVerification;
  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <Back />
        <PageHeading>{volunteer.name}</PageHeading>
        <p className="-mt-4">
          <StatusBadge status={v.status} label={t(`status.${v.status}`)} />
        </p>
      </div>
      <Card aria-labelledby="vol-details">
        <h2 id="vol-details" className="text-xl font-bold">
          {t('admin.contact')}
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          <Detail label={t('fields.email')}>{volunteer.email}</Detail>
          <Detail label={t('fields.phone')}>{volunteer.phone}</Detail>
          <Detail label={t('fields.vehicleCapacityKg')}>{volunteer.vehicleCapacityKg}</Detail>
          <Detail label={t('admin.submittedAt')}>
            {v.submittedAt && formatDateTime(v.submittedAt, i18n.language)}
          </Detail>
        </dl>
      </Card>
      <DocumentList documents={v.documents} basePath={`/admin/volunteers/${id}/documents`} />
      <DecisionForm
        status={v.status}
        path={`/admin/volunteers/${id}/verification`}
        onDecided={(body) => {
          queryClient.setQueryData(key, body);
          queryClient.invalidateQueries({ queryKey: ['admin'] });
        }}
      />
    </div>
  );
}
