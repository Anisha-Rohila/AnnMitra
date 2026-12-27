import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ALL_DECLINE_REASONS,
  DECLINE_NOTE_REQUIRED_REASONS,
  OFFER_LIMITS,
  OFFER_STATUS,
  POLL_INTERVAL_MS,
} from '@annmitra/shared';
import { Alert, Card, PageHeading, Spinner } from '../../components/ui/Feedback.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField, TextAreaField } from '../../components/ui/Field.jsx';
import { errorMessage } from '../../lib/errors.js';
import * as offersApi from './offersApi.js';

export const MY_OFFERS_QUERY_KEY = Object.freeze(['offers', 'mine']);

/**
 * NGO page: the caller's offers, refreshed every 15 seconds (ADR-0016 decision 7). An open offer
 * can be accepted or declined with a structured reason (decision 21). Only the NGO's own offers
 * are shown; never scores or other NGOs (decision 18, P9).
 * @param {{ api?: typeof offersApi }} props
 */
export function OffersPage({ api = offersApi }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: MY_OFFERS_QUERY_KEY,
    queryFn: () => api.fetchMyOffers(),
    refetchInterval: POLL_INTERVAL_MS,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: MY_OFFERS_QUERY_KEY });

  return (
    <div className="space-y-6">
      <PageHeading lead={t('offers.lead')}>{t('offers.title')}</PageHeading>
      {query.isPending ? (
        <Spinner label={t('offers.loading')} />
      ) : query.isError ? (
        <Alert tone="error">{t('offers.loadError')}</Alert>
      ) : query.data.offers.length === 0 ? (
        <p>{t('offers.empty')}</p>
      ) : (
        <ul className="space-y-4">
          {query.data.offers.map((offer) => (
            <li key={offer.id}>
              <OfferCard offer={offer} api={api} onDone={refresh} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OfferCard({ offer, api, onDone }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState(ALL_DECLINE_REASONS[0]);
  const [note, setNote] = useState('');
  const noteRequired = DECLINE_NOTE_REQUIRED_REASONS.includes(reason);

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(t, caught));
    } finally {
      setBusy(false);
      await onDone();
    }
  };

  const donation = offer.donation;
  return (
    <Card className="space-y-3">
      <p className="font-semibold">{t(`offers.statuses.${offer.status}`)}</p>
      {donation && (
        <p>
          {donation.items.map((item) => item.name).join(', ')}
          {donation.servings ? ` · ${t('offers.servings', { n: donation.servings })}` : ''}
          {` · ${t('offers.distance', { km: offer.distanceKm })}`}
        </p>
      )}
      {error && (
        <Alert tone="error" focus>
          {error}
        </Alert>
      )}
      {offer.status === OFFER_STATUS.OPEN && !declining && (
        <div className="flex flex-wrap gap-2">
          <Button
            loading={busy}
            loadingText={t('offers.working')}
            onClick={() => run(() => api.acceptOffer(offer.id))}
          >
            {t('offers.accept')}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setDeclining(true)}>
            {t('offers.decline')}
          </Button>
        </div>
      )}
      {offer.status === OFFER_STATUS.OPEN && declining && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = note.trim();
            if (noteRequired && !trimmed) {
              setError(t('offers.noteRequired'));
              return;
            }
            run(() => api.declineOffer(offer.id, { reason, ...(trimmed && { note: trimmed }) }));
          }}
        >
          <SelectField
            label={t('offers.reason')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            options={ALL_DECLINE_REASONS.map((value) => ({
              value,
              label: t(`offers.reasons.${value}`),
            }))}
          />
          <TextAreaField
            label={noteRequired ? t('offers.noteRequiredLabel') : t('offers.noteOptional')}
            value={note}
            maxLength={OFFER_LIMITS.noteMax}
            aria-required={noteRequired}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" loading={busy} loadingText={t('offers.working')}>
              {t('offers.confirmDecline')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setDeclining(false)}>
              {t('offers.back')}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
