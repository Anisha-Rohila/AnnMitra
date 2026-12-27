import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DONATION_STATUS, POLL_INTERVAL_MS } from '@annmitra/shared';
import { Alert, Card, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField } from '../../components/ui/Field.jsx';
import { errorMessage } from '../../lib/errors.js';
import * as offersApi from './offersApi.js';

const STATUSES = [
  DONATION_STATUS.REVIEW_REQUIRED,
  DONATION_STATUS.UNALLOCATED,
  DONATION_STATUS.LISTED,
  DONATION_STATUS.ACCEPTED,
];

/**
 * Admin page: donations by allocation status, polled every 15 seconds (decision 7). Relisting
 * is offered only for `review_required` (decisions 12–13); `unallocated` is view only
 * (decision 23). Scores are visible here only (decision 18, P9).
 * @param {{ api?: typeof offersApi }} props
 */
export function AllocationPage({ api = offersApi }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(STATUSES[0]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const query = useQuery({
    queryKey: ['admin', 'allocation', status],
    queryFn: () => api.fetchAllocationDonations(status),
    refetchInterval: POLL_INTERVAL_MS,
  });

  const relist = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await api.relistDonation(id);
    } catch (caught) {
      setError(errorMessage(t, caught));
    } finally {
      setBusy(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'allocation'] });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeading lead={t('allocation.lead')}>{t('allocation.title')}</PageHeading>
      <SelectField
        label={t('allocation.status')}
        value={status}
        onChange={(event) => setStatus(event.target.value)}
        options={STATUSES.map((value) => ({ value, label: t(`donations.statuses.${value}`) }))}
      />
      {error && (
        <Alert tone="error" focus>
          {error}
        </Alert>
      )}
      {query.isPending ? (
        <Spinner label={t('allocation.loading')} />
      ) : query.isError ? (
        <Alert tone="error">{t('allocation.loadError')}</Alert>
      ) : query.data.donations.length === 0 ? (
        <p>{t('allocation.empty')}</p>
      ) : (
        <ul className="space-y-4">
          {query.data.donations.map((donation) => (
            <li key={donation.id}>
              <Card className="space-y-2">
                <p className="font-semibold">
                  {donation.items.map((item) => item.name).join(', ')}
                </p>
                <p>{t('allocation.round', { n: donation.allocationRound })}</p>
                {donation.status === DONATION_STATUS.REVIEW_REQUIRED && (
                  <Button
                    loading={busy === donation.id}
                    loadingText={t('allocation.relisting')}
                    onClick={() => relist(donation.id)}
                  >
                    {t('allocation.relist')}
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
