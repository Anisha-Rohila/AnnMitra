import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Alert, Spinner } from '../../components/ui/Feedback.jsx';
import { DonationSummary } from './DonationSummary.jsx';
import { requestMessageFor } from './copy.js';
import { useSingleFlight } from './useSingleFlight.js';

export const LIST_LABELS = Object.freeze({
  loading: 'Loading your listings',
  empty: 'You have no listings yet.',
  loadError: 'Your listings could not be loaded. Try again.',
  retry: 'Try again',
  cancel: 'Cancel listing',
  confirm: 'Yes, cancel it',
  keep: 'Keep it',
  confirmText: 'Cancel this listing? This cannot be undone.',
  cancelling: 'Cancelling…',
  previous: 'Previous page',
  next: 'Next page',
  page: (page, pages) => `Page ${page} of ${pages}`,
});

/**
 * "My donations" (PHASE-4 §8) as a presentational component: the data comes from
 * `GET /donations/mine` through props, and `onCancel` calls `POST /donations/:id/cancel`.
 * Not routed: patch 6 routes it (`MyDonationsPage`), after patches 2 and 3 (PHASE-4-PLAN §22.3).
 *
 * @param {{
 *   state: 'loading' | 'error' | 'ready',
 *   data?: { items: object[], total: number, page: number, pageSize: number, serverTime: string },
 *   onRetry: () => void,
 *   onCancel: (id: string) => Promise<void>,
 *   onPage: (page: number) => void,
 * }} props
 */
export function DonationList({ state, data, onRetry, onCancel, onPage }) {
  const [confirming, setConfirming] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [cancelError, setCancelError] = useState(null);
  const singleFlight = useSingleFlight();

  if (state === 'loading') return <Spinner label={LIST_LABELS.loading} />;
  if (state === 'error') {
    return (
      <Alert tone="error">
        <p>{LIST_LABELS.loadError}</p>
        <Button variant="secondary" onClick={onRetry} className="mt-2">
          {LIST_LABELS.retry}
        </Button>
      </Alert>
    );
  }
  if (!data || data.items.length === 0) return <p>{LIST_LABELS.empty}</p>;

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const cancel = (id) =>
    singleFlight(async () => {
      setCancelling(id);
      setCancelError(null);
      try {
        await onCancel(id);
        setConfirming(null);
      } catch (error) {
        setCancelError({ id, code: error?.code });
      } finally {
        setCancelling(null);
      }
    });

  return (
    <div className="space-y-4">
      <ul className="space-y-4">
        {data.items.map((donation) => (
          <li key={donation.id} className="space-y-2">
            <DonationSummary donation={donation} serverTime={data.serverTime} />
            {cancelError?.id === donation.id && (
              <Alert tone="error" focus>
                {requestMessageFor(cancelError.code)}
              </Alert>
            )}
            {donation.status === 'listed' &&
              (confirming === donation.id ? (
                <div
                  role="group"
                  aria-label={LIST_LABELS.confirmText}
                  className="flex flex-wrap gap-2"
                >
                  <p className="self-center">{LIST_LABELS.confirmText}</p>
                  <Button
                    variant="danger"
                    loading={cancelling === donation.id}
                    loadingText={LIST_LABELS.cancelling}
                    onClick={() => cancel(donation.id)}
                  >
                    {LIST_LABELS.confirm}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={cancelling === donation.id}
                    onClick={() => setConfirming(null)}
                  >
                    {LIST_LABELS.keep}
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" onClick={() => setConfirming(donation.id)}>
                  {LIST_LABELS.cancel}
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav aria-label="Pagination" className="flex items-center gap-2">
          <Button variant="ghost" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
            {LIST_LABELS.previous}
          </Button>
          <span>{LIST_LABELS.page(data.page, pages)}</span>
          <Button
            variant="ghost"
            disabled={data.page >= pages}
            onClick={() => onPage(data.page + 1)}
          >
            {LIST_LABELS.next}
          </Button>
        </nav>
      )}
    </div>
  );
}
