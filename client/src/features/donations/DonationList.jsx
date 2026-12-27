import { DONOR_CANCELLABLE_STATUSES } from '@annmitra/shared';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { Alert, Spinner } from '../../components/ui/Feedback.jsx';
import { DonationSummary } from './DonationSummary.jsx';
import { LIST_LABELS, requestMessageFor } from './copy.js';

export { LIST_LABELS };
import { useSingleFlight } from './useSingleFlight.js';

/**
 * "My donations" (PHASE-4 §8) as a presentational component: the data comes from
 * `GET /donations/mine` through props, and `onCancel` calls `POST /donations/:id/cancel`.
 * Not routed: patch 6 routes it (`MyDonationsPage`), after patches 2 and 3 (PHASE-4-PLAN §22.3).
 *
 * @param {{
 *   state: 'loading' | 'error' | 'ready',
 *   data?: { items: object[], total: number, page: number, pageSize: number, serverTime: string,
 *     receivedAt: number },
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
  // Keyboard focus would be lost when the confirmation replaces the button that had it (B1), so
  // the handler that swaps them names the element to focus once the new markup has rendered.
  const focusTargets = useRef(new Map());
  const pendingFocus = useRef(null);
  useEffect(() => {
    const key = pendingFocus.current;
    if (key === null) return;
    pendingFocus.current = null;
    focusTargets.current.get(key)?.focus();
  });
  const focusTarget = (key) => (element) => {
    if (element) focusTargets.current.set(key, element);
    else focusTargets.current.delete(key);
  };
  const openConfirm = (id) => {
    pendingFocus.current = `keep:${id}`;
    setConfirming(id);
  };
  const closeConfirm = (id, focusKey) => {
    pendingFocus.current = `${focusKey}:${id}`;
    setConfirming(null);
  };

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
        // The listing is no longer cancellable, so focus moves to the listing itself.
        closeConfirm(id, 'item');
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
          <li
            key={donation.id}
            ref={focusTarget(`item:${donation.id}`)}
            tabIndex={-1}
            className="space-y-2"
          >
            <DonationSummary
              donation={donation}
              serverTime={data.serverTime}
              receivedAt={data.receivedAt}
            />
            {cancelError?.id === donation.id && (
              <Alert tone="error" focus>
                {requestMessageFor(cancelError.code)}
              </Alert>
            )}
            {DONOR_CANCELLABLE_STATUSES.includes(donation.status) &&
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
                    ref={focusTarget(`keep:${donation.id}`)}
                    variant="ghost"
                    disabled={cancelling === donation.id}
                    onClick={() => closeConfirm(donation.id, 'cancel')}
                  >
                    {LIST_LABELS.keep}
                  </Button>
                </div>
              ) : (
                <Button
                  ref={focusTarget(`cancel:${donation.id}`)}
                  variant="secondary"
                  onClick={() => openConfirm(donation.id)}
                >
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
