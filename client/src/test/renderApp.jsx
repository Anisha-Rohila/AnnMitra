import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router-dom';
import App, { createQueryClient } from '../app/App.jsx';
import { routes } from '../app/routes.jsx';

/**
 * Render the whole app at `path` with a memory router (start-up refresh included).
 * @param {string} path may include a hash, e.g. `/verify-email#token=abc`
 */
export function renderApp(path = '/') {
  const url = new URL(path, 'http://localhost');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  const router = createMemoryRouter(routes, {
    initialEntries: [url.pathname + url.search + url.hash],
  });
  const queryClient = createQueryClient();
  const view = render(<App router={router} queryClient={queryClient} />);
  return { ...view, router, queryClient };
}
