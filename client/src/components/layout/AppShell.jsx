import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest, signOut } from '../../lib/api.js';
import { useAuthStore } from '../../stores/authStore.js';
import { Button } from '../ui/Button.jsx';
import { Brand } from './Brand.jsx';
import { LanguageSwitcher } from './LanguageSwitcher.jsx';
import { ReauthDialog } from './ReauthDialog.jsx';
import { navigationFor } from './navigation.js';
import { useFocusOnNavigate } from './useFocusOnNavigate.js';

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** "Confirm your email" banner with a resend button (PHASE-1 D9, §10). */
function VerifyEmailBanner({ email }) {
  const { t } = useTranslation();
  const [state, setState] = useState('idle');
  return (
    <div role="region" aria-label={t('banner.verifyEmail')} className="bg-info-bg">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
        <p className="flex-1 text-ink">{t('banner.verifyEmail')}</p>
        {state === 'sent' ? (
          <p role="status" className="font-medium text-success">
            {t('banner.sent')}
          </p>
        ) : (
          <Button
            variant="secondary"
            loading={state === 'sending'}
            onClick={async () => {
              setState('sending');
              try {
                await apiRequest('/auth/resend-verification', {
                  method: 'POST',
                  body: { email },
                  auth: false,
                });
              } finally {
                setState('sent');
              }
            }}
          >
            {t('banner.resend')}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Signed-in layout (docs/Warm Saffron Post food@1x.png): a cream sidebar with the brand and role
 * navigation on desktop, a header with a menu button below `lg`, banners, and the page.
 */
export function AppShell() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const status = useAuthStore((state) => state.status);
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [menuPath, setMenuPath] = useState(null);
  const online = useOnline();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const mainRef = useFocusOnNavigate();

  const menuOpen = menuPath === pathname;

  // When the tab returns, re-read the user: the email may have been confirmed in another tab.
  useEffect(() => {
    const onFocus = () => queryClient.invalidateQueries({ queryKey: ['me'] });
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [queryClient]);

  const items = navigationFor(user?.role);
  const linkClass = ({ isActive }) =>
    `flex min-h-11 items-center rounded-xl px-3.5 no-underline transition-colors ${
      isActive ? 'bg-panel font-semibold text-ink' : 'text-ink hover:bg-panel/60'
    }`;

  const handleSignOut = async () => {
    await signOut().catch(() => {});
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-dvh bg-white lg:flex">
      <a href="#main" className="skip-link">
        {t('app.skipToContent')}
      </a>
      {/* Desktop: the sidebar of the Post food and Live pickup references. */}
      <aside className="hidden w-[13.75rem] shrink-0 flex-col border-r border-line bg-cream px-4 py-6 lg:sticky lg:top-0 lg:flex lg:h-dvh">
        <div className="px-2">
          <Brand />
        </div>
        <nav aria-label={t('nav.main')} className="mt-8">
          <ul className="grid gap-1">
            {items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={linkClass}>
                  {t(item.key)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-auto grid gap-3">
          <LanguageSwitcher compact />
          <Button variant="ghost" className="justify-start" onClick={handleSignOut}>
            {t('nav.signOut')}
          </Button>
        </div>
      </aside>
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <header className="border-b border-line bg-cream lg:hidden">
          <div className="flex items-center gap-4 px-4 py-2 sm:px-6">
            <Brand />
            <Button
              variant="ghost"
              className="ml-auto"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              onClick={() => setMenuPath(menuOpen ? null : pathname)}
            >
              {menuOpen ? t('nav.closeMenu') : t('nav.openMenu')}
            </Button>
          </div>
          {menuOpen && (
            <nav
              id="mobile-menu"
              aria-label={t('nav.main')}
              className="border-t border-line px-4 pb-4"
            >
              <ul className="mt-2 grid gap-1">
                {items.map((item) => (
                  <li key={item.to}>
                    <NavLink to={item.to} end={item.end} className={linkClass}>
                      {t(item.key)}
                    </NavLink>
                  </li>
                ))}
                <li>
                  <Button variant="ghost" className="w-full justify-start" onClick={handleSignOut}>
                    {t('nav.signOut')}
                  </Button>
                </li>
              </ul>
              <LanguageSwitcher className="mt-3" />
            </nav>
          )}
        </header>
        {!online && (
          <p role="status" className="bg-ink px-4 py-2 text-center text-cream">
            {t('pages.offline')}
          </p>
        )}
        {user && !user.isEmailVerified && <VerifyEmailBanner email={user.email} />}
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className="w-full max-w-6xl flex-1 px-4 py-8 outline-none sm:px-6 lg:px-9"
        >
          <Outlet />
        </main>
        <footer className="border-t border-line">
          <p className="px-4 py-4 text-sm text-ink-muted sm:px-6 lg:px-9">
            {t('app.notCertified')}
          </p>
        </footer>
      </div>
      {status === 'reauth' && <ReauthDialog />}
    </div>
  );
}
