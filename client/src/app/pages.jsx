import { Link, useRouteError } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageHeading } from '../components/ui/Feedback.jsx';

function Message({ title, body }) {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl py-12">
      <PageHeading lead={body}>{title}</PageHeading>
      <Link to="/" className="inline-flex min-h-11 items-center font-semibold">
        {t('pages.home')}
      </Link>
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation();
  return <Message title={t('pages.notFoundTitle')} body={t('pages.notFoundBody')} />;
}

export function ForbiddenPage() {
  const { t } = useTranslation();
  return <Message title={t('pages.forbiddenTitle')} body={t('pages.forbiddenBody')} />;
}

/** Router error boundary: no stack or message is shown to users. */
export function ErrorPage() {
  const { t } = useTranslation();
  const error = useRouteError();
  if (import.meta.env.DEV) console.error(error);
  return (
    <main id="main" className="px-4">
      <Message title={t('pages.errorTitle')} body={t('pages.errorBody')} />
    </main>
  );
}
