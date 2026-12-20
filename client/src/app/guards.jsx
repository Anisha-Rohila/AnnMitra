import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../stores/authStore.js';
import { Spinner } from '../components/ui/Feedback.jsx';
import { ForbiddenPage } from './pages.jsx';

/** Signed-in routes. While the start-up refresh runs, show a spinner, not the login page. */
export function RequireAuth() {
  const { t } = useTranslation();
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === 'unknown') return <Spinner label={t('app.loading')} />;
  if (status === 'signedOut') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}

/**
 * Role gate for navigation (ADR-0003: the server still decides). A wrong role sees a
 * "not available" page rather than a redirect, so the URL stays meaningful.
 * @param {{ roles: string[] }} props
 */
export function RequireRole({ roles }) {
  const role = useAuthStore((state) => state.user?.role);
  if (!roles.includes(role)) return <ForbiddenPage />;
  return <Outlet />;
}

/** Public auth pages: a signed-in user goes to the dashboard instead. */
export function PublicOnly() {
  const status = useAuthStore((state) => state.status);
  if (status === 'signedIn') return <Navigate to="/" replace />;
  return <Outlet />;
}
