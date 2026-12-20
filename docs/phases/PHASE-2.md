# Phase 2: Design system, client foundation, auth UI, dashboards, PWA

Status: **Approved (2026-12-20).** Built together with Phase 3 in one
approved batch. Plan: [PHASE-2-PLAN.md](PHASE-2-PLAN.md). Decisions:
[ADR-0014](../decisions/0014-phase-2-3-client-and-verification.md) (including the answers to
O1–O4).

---

## 1. Stack (client)

React 18 and Vite; React Router 7 (data router, ADR-0014 D1); TanStack Query 5; Zustand;
React Hook Form with the **shared Zod schemas** (`@annmitra/shared`); Tailwind CSS v4 with the
Warm Saffron `@theme` tokens; Framer Motion (`MotionConfig reducedMotion="user"`);
i18next/react-i18next; Leaflet with OpenStreetMap tiles (loaded on demand); vite-plugin-pwa;
self-hosted fonts through Fontsource (Baloo 2, Baloo Paaji 2, Inter, Noto Sans Devanagari,
Noto Sans Gurmukhi; ADR-0010).

## 2. Structure

```
client/
├── e2e/                      # Playwright: stack.mjs (test-only API), constants, specs
├── public/icons/             # PWA icons (192, 512, maskable 512, SVG)
└── src/
    ├── app/                  # App (providers, start-up), routes, guards, error pages
    ├── components/
    │   ├── ui/               # Button, fields, Alert, Card, Spinner, StatusBadge, PageHeading
    │   ├── layout/           # AuthLayout, AppShell, navigation, language switcher, re-auth dialog
    │   └── map/              # LocationPicker
    ├── dashboards/           # DashboardPage: role-specific cards with real data only
    ├── features/
    │   ├── auth/             # login, register, email links, password, sessions
    │   ├── profile/          # profile form
    │   ├── organizations/    # organisation form
    │   ├── verification/     # documents, status, volunteer ID check
    │   └── admin/            # verification queue, review pages, settings
    ├── i18n/                 # setup, publication gate, locales/en|hi|pa
    ├── lib/                  # api client, errors, formatting, queries
    ├── stores/               # auth store (memory only)
    ├── styles/               # tokens, fonts
    └── test/                 # setup, axe helper, fetch mock, app renderer
```

ARCHITECTURE §12 shows one folder per role under `dashboards/`. With real data limited to
Phases 1 to 3, one dashboard page composes role cards; the per-role folders arrive with the
features that fill them.

## 3. Routes

| Path                                                                                           | Access                   | Page                              |
| ---------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------- |
| `/login`, `/register`, `/forgot-password`                                                      | signed out (else to `/`) | auth forms                        |
| `/check-email`, `/verify-email`, `/resend-verification`, `/reset-password`                     | anyone                   | email link pages                  |
| `/`                                                                                            | signed in                | dashboard                         |
| `/profile`, `/sessions`, `/security`                                                           | signed in                | profile, devices, change password |
| `/organization`                                                                                | NGO, partner, donor      | organisation and its verification |
| `/verification`                                                                                | volunteer                | volunteer ID check                |
| `/admin/verifications`, `/admin/organizations/:id`, `/admin/volunteers/:id`, `/admin/settings` | admin                    | queue, reviews, settings          |
| anything else                                                                                  | signed in                | not found                         |

Route guards only shape navigation; the API enforces every permission. A signed-out visit to
a protected page goes to `/login` and returns afterwards (same-origin paths only). A wrong
role sees "Not available for your account". Heavy pages (admin, organisation, profile, the
map) are split into separate chunks.

## 4. Integration with the API

- **Client:** `src/lib/api.js` wraps `fetch` for `/api/v1` with `credentials: 'include'`.
  Errors become `ApiError { status, code, details, retryAfter }`; a network failure is
  `NETWORK_ERROR`.
- **Tokens:** the access token is kept only in memory (Zustand). The refresh cookie is
  HttpOnly. Nothing is written to `localStorage` or `sessionStorage` except the signed-out
  language choice.
- **Refresh:** start-up calls `POST /auth/refresh` once. A 401 `AUTH_REQUIRED` triggers one
  single-flight refresh (shared promise in the tab, Web Locks across tabs) and one retry.
  `AUTH_REAUTH_REQUIRED` opens a password dialog over the current page so unsaved input
  survives. `SESSION_EXPIRED`, `REFRESH_REUSED` and `ACCOUNT_SUSPENDED` sign the tab out with
  a message.
- **Forms:** validate with the same shared Zod schemas as the server. Server `details` are
  mapped onto fields, and every error code has an English message (tested).
- **Email links:** the `#token=` fragment is read and removed from the address before any
  request (PHASE-1 §10).
- **Dev and preview:** Vite proxies `/api` to `ANNMITRA_API_URL` (default
  `http://localhost:4000`), so the browser stays same-origin, as in production behind one
  host.

## 5. Accessibility, motion, i18n, PWA

- WCAG 2.2 AA targets: semantic landmarks, a skip link, one `h1` per page that receives focus
  on navigation, visible focus rings, targets of at least 44 px, labelled fields with
  described errors (`aria-invalid`, `aria-describedby`), and status and alert regions for
  results.
- Contrast: small text and links use `primary-700 #9E4316` (ADR-0010). The end-to-end tests
  run axe with the colour-contrast rule in Chrome.
- Motion: entrance animations are skipped entirely when the user prefers reduced motion
  (tested both ways).
- i18n: English is complete and published. Hindi and Punjabi are partial drafts, shown only in
  development or a non-production preview build (`VITE_I18N_PREVIEW=true`), or once an admin
  publishes them (`i18n.publishedLocales`, ADR-0009). Missing keys fall back to English.
- PWA: manifest, icons, installability, and an offline app shell. The service worker never
  caches `/api` (`navigateFallbackDenylist`, no runtime caching), so personal data is never
  stored offline. An offline banner shows when the network is lost.

## 6. Tests

- **Client (Vitest, jsdom, Testing Library, axe-core):**
  - API client (`lib/api.test.js`): single flight, retry once, every refresh outcome, Web Locks, token never
    stored.
  - i18n (`i18n/i18n.test.js`): every server code has an English message; drafts only use English keys; the
    publication gate with and without preview.
  - Auth flows (`features/auth/auth.test.jsx`): login, register, email links (token removed from the address), guards,
    sessions, re-authentication keeping form input.
  - Phase 3 pages (`features/phase3.test.jsx`): organisation create, upload and lock;
    volunteer ID check; admin dashboard, queue, review and settings; review ids encoded so
    a crafted link stays on the reviewed record.
  - axe on each page, and reduced motion (`components/layout/motion*.test.jsx`).
- **End-to-end (`e2e/verification.spec.js`; Playwright, real Chrome, real API, production
  build):**
  - protected-route redirect;
  - registration and confirmation through the real email link;
  - sign-in, a profile update that survives a reload, the wrong-role page;
  - organisation creation, document upload and download, submission;
  - admin review and verification, with the email to the owner;
  - the owner seeing "Verified";
  - admin settings saved and reloaded;
  - axe with colour contrast on each main screen.

  Run with `npm run test:e2e -w client`. It needs Google Chrome installed and ports 4100, 4173
  and 4199 free. CI runs it in the `e2e` job after `check` (ADR-0014 D12), with `forbidOnly`
  and `retries: 0`.

## 7. Known limitations

- Hindi and Punjabi are drafts with partial coverage; they need native-speaker review before
  publication (ADR-0009).
- Map tiles come from the public OpenStreetMap tile server, which is fine for the pilot but
  has a usage policy. A tile provider or self-hosting is a Phase 11 deployment decision.
- No install-prompt button: browsers' own install UI is used.
- The entry bundle is about 215 kB gzipped.
