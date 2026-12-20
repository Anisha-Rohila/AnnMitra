import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { REQUIRED_VOLUNTEER_DOCUMENTS, VOLUNTEER_DOCUMENT_KINDS } from '@annmitra/shared';
import { errorMessage } from '../../lib/errors.js';
import { useProfile } from '../../lib/queries.js';
import { Alert, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { DocumentsSection } from './DocumentsSection.jsx';
import { VerificationStatus } from './VerificationStatus.jsx';

/** Volunteer ID check (ARCHITECTURE §2, PHASE-3 §6). */
export function VolunteerVerificationPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const profile = useProfile();
  const update = (body) => queryClient.setQueryData(['me'], body.profile);
  const data = profile.data;
  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeading lead={t('verification.volunteerLead')}>
        {t('verification.volunteerTitle')}
      </PageHeading>
      {profile.isPending && <Spinner label={t('app.loading')} />}
      {profile.isError && <Alert tone="error">{errorMessage(t, profile.error)}</Alert>}
      {data?.idVerification && (
        <>
          <DocumentsSection
            documents={data.idVerification.documents}
            kinds={VOLUNTEER_DOCUMENT_KINDS}
            requiredKinds={REQUIRED_VOLUNTEER_DOCUMENTS}
            basePath="/users/me/id-verification/documents"
            locked={data.idVerification.status === 'pending'}
            canUpload={data.isEmailVerified}
            onChanged={update}
          />
          <VerificationStatus
            verification={data.idVerification}
            submitPath="/users/me/id-verification/submit"
            emailVerified={data.isEmailVerified}
            onChanged={update}
          />
        </>
      )}
    </div>
  );
}
