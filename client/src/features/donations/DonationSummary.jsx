import { CATEGORY_LABELS, DISCLAIMER, LABELS, STORAGE_LABELS } from './copy.js';
import { Countdown } from './Countdown.jsx';

const STATUS_LABELS = Object.freeze({
  listed: 'Listed',
  cancelled: 'Cancelled',
  expired: 'Use-by time passed',
});

const ist = (iso) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));

/**
 * Read-only summary of a donation as returned by the server (`donationToJSON`). Every time is
 * shown in Asia/Kolkata. Not routed. `receivedAt` is the device time when the response holding
 * `serverTime` arrived; it must come with that response (see `fetchMyDonations`). A time taken
 * here instead would be wrong after a reload or for cached data, and could show more time left
 * than there is.
 * @param {{ donation: object, serverTime: string, receivedAt: number }} props
 */
export function DonationSummary({ donation, serverTime, receivedAt }) {
  return (
    <article className="space-y-3 rounded-2xl border border-line bg-white p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-ink">{donation.items.map((i) => i.name).join(', ')}</h2>
        <span className="rounded-full bg-panel px-3 py-1 text-sm">
          {STATUS_LABELS[donation.status] ?? donation.status}
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-muted">Storage</dt>
        <dd>{STORAGE_LABELS[donation.storage]}</dd>
        <dt className="text-ink-muted">Food</dt>
        <dd>{[...new Set(donation.items.map((i) => CATEGORY_LABELS[i.category]))].join(', ')}</dd>
        {donation.servings && (
          <>
            <dt className="text-ink-muted">Feeds</dt>
            <dd>about {donation.servings} people</dd>
          </>
        )}
        <dt className="text-ink-muted">{LABELS.safeUntil}</dt>
        <dd>{ist(donation.safeUntil)}</dd>
        <dt className="text-ink-muted">Pickup</dt>
        <dd>
          {ist(donation.pickupWindow.start)} – {ist(donation.pickupWindow.end)}
        </dd>
      </dl>
      {donation.status === 'listed' && (
        <Countdown safeUntil={donation.safeUntil} serverTime={serverTime} receivedAt={receivedAt} />
      )}
      <p className="text-sm text-ink-muted">{DISCLAIMER}</p>
    </article>
  );
}
