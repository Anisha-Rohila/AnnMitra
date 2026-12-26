import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PageHeading } from '../../components/ui/Feedback.jsx';
import { DonationList } from './DonationList.jsx';
import * as donationsApi from './donationsApi.js';
import { MY_DONATIONS_LABELS } from './copy.js';

export { MY_DONATIONS_LABELS };

export const MY_DONATIONS_QUERY_KEY = Object.freeze(['donations', 'mine']);

/**
 * Donor page: the caller's listings (integration patch 6, needs patches 2 and 3). Read-only
 * apart from cancel; posting a new listing stays unavailable until a declaration text is
 * approved (ADR-0015 §8 items 4–5). Every cancel, successful or not, refreshes the list, so a
 * 409 shows the listing's real state.
 * @param {{ api?: Pick<typeof donationsApi, 'fetchMyDonations' | 'cancelDonation'> }} props
 */
export function MyDonationsPage({ api = donationsApi }) {
  useTranslation(); // re-render on a language change: the copy is read live
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...MY_DONATIONS_QUERY_KEY, page],
    queryFn: () => api.fetchMyDonations({ page }),
  });
  const state =
    query.isPending || (query.isError && query.isFetching)
      ? 'loading'
      : query.isError
        ? 'error'
        : 'ready';

  const cancel = async (id) => {
    try {
      await api.cancelDonation(id);
    } finally {
      await queryClient.invalidateQueries({ queryKey: MY_DONATIONS_QUERY_KEY });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeading lead={MY_DONATIONS_LABELS.lead}>{MY_DONATIONS_LABELS.title}</PageHeading>
      <DonationList
        state={state}
        data={query.data}
        onRetry={() => query.refetch()}
        onCancel={cancel}
        onPage={setPage}
      />
    </div>
  );
}
