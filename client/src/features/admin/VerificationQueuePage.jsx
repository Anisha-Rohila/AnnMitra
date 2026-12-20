import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ALL_ORGANIZATION_TYPES, ALL_VERIFICATION_STATUSES } from '@annmitra/shared';
import { apiRequest } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/format.js';
import { Button } from '../../components/ui/Button.jsx';
import { SelectField } from '../../components/ui/Field.jsx';
import { Alert, Card, PageHeading, Spinner, StatusBadge } from '../../components/ui/Feedback.jsx';

const TABS = ['organizations', 'volunteers'];

/** Admin verification queue (PHASE-3 §5): pending items oldest first. */
export function VerificationQueuePage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'organizations';
  const status = ALL_VERIFICATION_STATUSES.includes(params.get('status'))
    ? params.get('status')
    : 'pending';
  const type = ALL_ORGANIZATION_TYPES.includes(params.get('type')) ? params.get('type') : '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const query = new URLSearchParams({ status, page: String(page) });
  if (tab === 'organizations' && type) query.set('type', type);
  const list = useQuery({
    queryKey: ['admin', tab, status, type, page],
    queryFn: () => apiRequest(`/admin/${tab}?${query}`),
  });
  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next);
  };
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <>
      <PageHeading>{t('admin.queueTitle')}</PageHeading>
      <div role="tablist" aria-label={t('admin.queueTitle')} className="mb-4 flex gap-2">
        {TABS.map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            onClick={() => update({ tab: value, page: '', type: '' })}
            className={`min-h-11 rounded-xl px-4 font-semibold ${
              tab === value
                ? 'bg-primary text-white'
                : 'bg-white text-ink ring-1 ring-inset ring-line hover:bg-panel'
            }`}
          >
            {t(`admin.${value}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={t(`admin.${tab}`)}>
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <SelectField
            label={t('admin.filterStatus')}
            value={status}
            onChange={(event) => update({ status: event.target.value, page: '' })}
            options={ALL_VERIFICATION_STATUSES.map((value) => ({
              value,
              label: t(`status.${value}`),
            }))}
          />
          {tab === 'organizations' && (
            <SelectField
              label={t('admin.filterType')}
              value={type}
              onChange={(event) => update({ type: event.target.value, page: '' })}
              options={[
                { value: '', label: t('admin.allTypes') },
                ...ALL_ORGANIZATION_TYPES.map((value) => ({
                  value,
                  label: t(`organizationTypes.${value}`),
                })),
              ]}
            />
          )}
        </div>
        {list.isPending && <Spinner label={t('app.loading')} />}
        {list.isError && <Alert tone="error">{errorMessage(t, list.error)}</Alert>}
        {list.data && list.data.items.length === 0 && (
          <p className="text-ink-muted">{t('admin.empty')}</p>
        )}
        {list.data && list.data.items.length > 0 && (
          <ul className="grid gap-3">
            {list.data.items.map((item) => (
              <li key={item.id}>
                <Card as="div" className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {item.name}
                      {item.type && (
                        <span className="ml-2 text-ink-muted">
                          · {t(`organizationTypes.${item.type}`)}
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-ink-muted">
                      {item.owner?.email ?? item.email}
                      {item.submittedAt &&
                        ` · ${t('admin.submittedAt')} ${formatDateTime(item.submittedAt, i18n.language)}`}
                      {` · ${t('admin.documents')}: ${item.documentCount}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={item.status} label={t(`status.${item.status}`)} />
                    <Link
                      to={`/admin/${tab}/${item.id}`}
                      aria-label={`${t('admin.open')}: ${item.name}`}
                      className="inline-flex min-h-11 items-center font-semibold"
                    >
                      {t('admin.open')}
                    </Link>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {list.data && pages > 1 && (
          <nav
            aria-label={t('common.pageOf', { page, pages })}
            className="mt-4 flex items-center gap-3"
          >
            <Button
              variant="secondary"
              disabled={page <= 1}
              onClick={() => update({ page: String(page - 1) })}
            >
              {t('common.previous')}
            </Button>
            <span>{t('common.pageOf', { page, pages })}</span>
            <Button
              variant="secondary"
              disabled={page >= pages}
              onClick={() => update({ page: String(page + 1) })}
            >
              {t('common.next')}
            </Button>
          </nav>
        )}
      </div>
    </>
  );
}
