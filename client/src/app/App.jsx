import { useEffect, useState } from 'react';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { I18nextProvider } from 'react-i18next';
import i18n, { setPublishedLocales } from '../i18n/index.js';
import { apiRequest, refreshSession } from '../lib/api.js';
import { ApiError } from '../lib/api.js';
import { clearSession } from '../stores/authStore.js';
import { routes } from './routes.jsx';

/** A query client that does not retry client errors (4xx) and never retries auth. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, error) =>
          !(error instanceof ApiError && error.status > 0 && error.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}

/**
 * Start-up (PHASE-1 §10): ask the server who we are with one refresh (the HttpOnly cookie
 * is the only credential that survives a reload), and load the published locales.
 */
export async function bootstrap(queryClient) {
  const config = apiRequest('/config/public', { auth: false })
    .then((body) => {
      queryClient.setQueryData(['publicConfig'], body);
      setPublishedLocales(body.i18n.publishedLocales);
    })
    .catch(() => {
      // Offline or server down: English stays available.
    });
  const session = refreshSession().catch(() => {
    // The server could not answer (e.g. offline): treat as signed out for now.
    clearSession(null);
  });
  await Promise.all([config, session]);
}

/** @param {{ router?: ReturnType<typeof createBrowserRouter>, queryClient?: QueryClient }} props */
export default function App({ router: givenRouter, queryClient: givenClient }) {
  const [queryClient] = useState(() => givenClient ?? createQueryClient());
  const [router] = useState(() => givenRouter ?? createBrowserRouter(routes));
  useEffect(() => {
    bootstrap(queryClient);
  }, [queryClient]);
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <RouterProvider router={router} />
        </MotionConfig>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
