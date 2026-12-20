import { vi } from 'vitest';

/**
 * Replace `fetch` with a table of handlers: `'POST /auth/login': (body, call) => response`.
 * A handler returns `{ status, body, headers }`, or a Response. Calls are recorded in order.
 * Unknown routes fail the test loudly with 599.
 * @param {Record<string, Function | object>} handlers
 */
export function mockApi(handlers) {
  const calls = [];
  const fetchMock = vi.fn(async (url, init = {}) => {
    const path = String(url).replace(/^\/api\/v1/, '');
    const method = init.method ?? 'GET';
    const key = `${method} ${path.split('?')[0]}`;
    let body;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    else if (init.body instanceof FormData) body = Object.fromEntries(init.body.entries());
    const call = { method, path, body, headers: init.headers ?? {}, credentials: init.credentials };
    calls.push(call);
    const match =
      handlers[key] ??
      Object.entries(handlers).find(([pattern]) => {
        const [m, p] = pattern.split(' ');
        return (
          m === method && new RegExp(`^${p.replace(/:[^/]+/g, '[^/]+')}$`).test(path.split('?')[0])
        );
      })?.[1];
    const result = typeof match === 'function' ? await match(body, call) : match;
    if (result instanceof Response) return result;
    if (!result)
      return new Response(JSON.stringify({ error: { code: 'NOT_MOCKED' } }), { status: 599 });
    const { status = 200, body: payload, headers = {} } = result;
    return new Response(payload === undefined ? null : JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

export const signedOutRefresh = {
  status: 401,
  body: { error: { code: 'REFRESH_INVALID' } },
};

export const publicConfig = {
  body: {
    i18n: { publishedLocales: ['en'] },
    pilot: { name: 'CEC Landran', center: null, serviceRadiusKm: null },
  },
};

/** A user object as the server sends it (PHASE-1 §5). */
export function userFixture(overrides = {}) {
  return {
    id: '64b000000000000000000001',
    name: 'Asha Verma',
    email: 'asha@example.org',
    phone: '+919876543210',
    role: 'donor',
    partnerType: null,
    language: 'en',
    isEmailVerified: true,
    standing: 'active',
    ...overrides,
  };
}
