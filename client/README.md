# AnnMitra web client

React 18 + Vite PWA. What it contains and how it talks to the API:
[docs/phases/PHASE-2.md](../docs/phases/PHASE-2.md).

```sh
npm run dev -w client        # http://localhost:5173, proxies /api to ANNMITRA_API_URL (default http://localhost:4000)
npm run build -w client      # production build with service worker (dist/)
npm run preview -w client    # serve the build on http://localhost:4173 (same /api proxy)
npm test -w client           # Vitest + Testing Library + axe (jsdom)
npm run test:e2e -w client   # Playwright in installed Google Chrome, against the real API
```

The end-to-end run starts its own API with an in-memory MongoDB (`e2e/stack.mjs`, test data
only) and needs ports 4100, 4173 and 4199 free.

Hindi and Punjabi are drafts. They are visible in development, or in a non-production build
with `VITE_I18N_PREVIEW=true`, and in production only once an admin publishes them.
