import { useQuery } from '@tanstack/react-query';
import { currentDeclarationVersion, DECLARATION_VERSIONS } from '@annmitra/shared';
import { Alert, PageHeading } from '../../components/ui/Feedback.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DonationForm } from './DonationForm.jsx';
import * as rulesApi from './rulesApi.js';
import { requestMessageFor } from './copy.js';

export const POST_FOOD_LABELS = Object.freeze({
  title: 'Post surplus food',
  lead: 'Three quick steps: photos and items, storage and timing, then pickup details.',
  loading: 'Loading food rules…',
  retry: 'Try again',
});

/** The current approved declaration, or null. Comes only from shared code (ADR-0015 D9). */
export function approvedDeclaration(versions = DECLARATION_VERSIONS) {
  const version = currentDeclarationVersion(versions);
  return version ? { version, text: versions[version] } : null;
}

/**
 * Donor "Post food" page (owner-approved 2026-12-22, permanently fail-closed). It reads the
 * active rules (`GET /food-safety-rules`) and the approved declaration from shared code, and
 * passes **no** `onSubmit`, so the form can be explored but never sent. The shared map holds
 * declaration `2026-12-v1` (ADR-0015 D9, a college-project choice, not legal approval), shown in
 * full before its checkbox. The server still refuses every post without that declaration and an
 * active, cited rule; none is active.
 *
 * @param {{ api?: Pick<typeof rulesApi, 'fetchActiveRules'>, declarations?: object }} props
 */
export function PostFoodPage({ api = rulesApi, declarations = DECLARATION_VERSIONS }) {
  const rules = useQuery({
    queryKey: ['food-safety-rules', 'active'],
    queryFn: api.fetchActiveRules,
    retry: false,
  });
  return (
    <div className="motion-safe:animate-[rise_0.35s_ease-out]">
      <PageHeading lead={POST_FOOD_LABELS.lead}>{POST_FOOD_LABELS.title}</PageHeading>
      <div className="mt-6">
        {rules.isPending ? (
          <p role="status" className="text-ink-muted">
            {POST_FOOD_LABELS.loading}
          </p>
        ) : rules.isError ? (
          <div className="space-y-3">
            <Alert tone="error">{requestMessageFor(rules.error?.code)}</Alert>
            <Button variant="secondary" onClick={() => rules.refetch()}>
              {POST_FOOD_LABELS.retry}
            </Button>
          </div>
        ) : (
          <DonationForm activeRules={rules.data} declaration={approvedDeclaration(declarations)} />
        )}
      </div>
    </div>
  );
}
