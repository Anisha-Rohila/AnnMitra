import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ROLES } from '@annmitra/shared';
import { apiRequest } from '../lib/api.js';
import { errorMessage } from '../lib/errors.js';
import { useOrganization, useProfile } from '../lib/queries.js';
import { useAuthStore } from '../stores/authStore.js';
import { Alert, Card, PageHeading, Spinner, StatusBadge } from '../components/ui/Feedback.jsx';

/*
 * Role dashboards (PHASE-2 §5, 2.7). They show only real Phase 1–3 data: the account, the
 * organisation or ID check, and (for admins) the review queue. Donation features arrive in
 * later phases and are not shown before then (ADR-0012).
 */

const linkClass = 'inline-flex min-h-11 items-center font-semibold';

function ProfileCard({ user }) {
  const { t } = useTranslation();
  return (
    <Card aria-labelledby="profile-card">
      <h2 id="profile-card" className="text-xl font-bold">
        {t('dashboard.profileCard')}
      </h2>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-ink-muted">{t('fields.role')}</dt>
        <dd className="font-medium">
          {t(`roles.${user.role}`)}
          {user.partnerType && ` · ${t(`partnerTypes.${user.partnerType}`)}`}
        </dd>
        <dt className="text-ink-muted">{t('dashboard.emailStatus')}</dt>
        <dd className="font-medium">
          {user.isEmailVerified ? t('dashboard.emailVerified') : t('dashboard.emailUnverified')}
        </dd>
      </dl>
      <Link to="/profile" className={linkClass}>
        {t('dashboard.completeProfile')}
      </Link>
    </Card>
  );
}

function OrganizationCard({ role }) {
  const { t } = useTranslation();
  const organization = useOrganization();
  return (
    <Card aria-labelledby="org-card">
      <h2 id="org-card" className="text-xl font-bold">
        {t('dashboard.organizationCard')}
      </h2>
      {organization.isPending && <Spinner label={t('app.loading')} />}
      {organization.isError && <Alert tone="error">{errorMessage(t, organization.error)}</Alert>}
      {organization.data === null && (
        <>
          <p className="mt-2 text-ink-muted">
            {role === ROLES.DONOR
              ? t('dashboard.businessOptional')
              : t('dashboard.organizationMissing')}
          </p>
          <Link to="/organization" className={linkClass}>
            {t('dashboard.addOrganization')}
          </Link>
        </>
      )}
      {organization.data && (
        <>
          <p className="mt-2 font-semibold">{organization.data.name}</p>
          <p className="mt-1 flex items-center gap-2">
            <span className="text-ink-muted">{t('dashboard.status')}:</span>
            <StatusBadge
              status={organization.data.verification.status}
              label={t(`status.${organization.data.verification.status}`)}
            />
          </p>
          <Link to="/organization" className={linkClass}>
            {t('dashboard.viewOrganization')}
          </Link>
        </>
      )}
    </Card>
  );
}

function VolunteerCard() {
  const { t } = useTranslation();
  const profile = useProfile();
  const status = profile.data?.idVerification?.status;
  return (
    <Card aria-labelledby="id-card">
      <h2 id="id-card" className="text-xl font-bold">
        {t('dashboard.verificationCard')}
      </h2>
      {status ? (
        <p className="mt-2">
          <StatusBadge status={status} label={t(`status.${status}`)} />
        </p>
      ) : (
        <Spinner label={t('app.loading')} />
      )}
      <Link to="/verification" className={linkClass}>
        {t('dashboard.viewVerification')}
      </Link>
    </Card>
  );
}

function AdminQueueCard() {
  const { t } = useTranslation();
  const overview = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => apiRequest('/admin/overview'),
  });
  return (
    <Card aria-labelledby="queue-card" className="sm:col-span-2">
      <h2 id="queue-card" className="text-xl font-bold">
        {t('dashboard.adminQueue')}
      </h2>
      {overview.isPending && <Spinner label={t('app.loading')} />}
      {overview.isError && <Alert tone="error">{errorMessage(t, overview.error)}</Alert>}
      {overview.data && (
        <dl className="mt-3 grid grid-cols-2 gap-4">
          {[
            ['pendingOrganizations', 'organizations'],
            ['pendingVolunteers', 'volunteers'],
          ].map(([key, tab]) => (
            <div key={key} className="rounded-xl bg-cream p-4">
              <dt className="text-ink-muted">{t(`dashboard.${key}`)}</dt>
              <dd className="font-heading text-4xl font-bold text-primary">{overview.data[key]}</dd>
              <dd>
                <Link to={`/admin/verifications?tab=${tab}`} className={linkClass}>
                  {t('dashboard.review')}
                </Link>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  useProfile();
  const isAdmin = user.role === ROLES.ADMIN;
  return (
    <>
      <PageHeading lead={isAdmin ? undefined : t('dashboard.emptyActivity')}>
        {t('dashboard.greeting', { name: user.name })}
      </PageHeading>
      <div className="grid gap-6 sm:grid-cols-2">
        {isAdmin ? <AdminQueueCard /> : <ProfileCard user={user} />}
        {[ROLES.NGO, ROLES.PARTNER, ROLES.DONOR].includes(user.role) && (
          <OrganizationCard role={user.role} />
        )}
        {user.role === ROLES.VOLUNTEER && <VolunteerCard />}
      </div>
    </>
  );
}
