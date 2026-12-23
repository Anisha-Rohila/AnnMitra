# Performance baseline (2026-12-22)

All numbers measured locally (Windows, Node 26.15.1 build). No load test was run.

## Client bundle (Verified: `client/dist/assets` after `npm run build`)

| Asset                          | Raw       | gzip      |
| ------------------------------ | --------- | --------- |
| Main entry `index-*.js`        | 690 011 B | 219 034 B |
| Leaflet (lazy chunk)           | 148 284 B | 42 697 B  |
| Post food page chunk           | 17 701 B  | 5 769 B   |
| Food-safety rules page chunk   | 10 815 B  | 3 792 B   |
| My listings page chunk         | 6 298 B   | 2 720 B   |
| All JavaScript                 | 913 356 B | 284 872 B |
| `dist` total (incl. fonts)     | 3.1 MB    | —         |

The main entry contains Zod and i18next. Fonts for Devanagari and Gurmukhi are the largest
static files (up to ~98 KB each as woff); browsers download only the fonts a page uses.

| ID | Pri | Finding                                                         | Recommendation                                                                  |
| -- | --- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| P1 | P2  | 219 KB gzip main entry                                          | Measure on a low-end phone over 3G before optimising; lazy-load Zod schemas per page only if it matters |
| P2 | P3  | Leaflet already split into its own chunk                         | Keep                                                                            |

## Database (Verified, isolated data)

See `ANNMITRA-DATABASE-ASSESSMENT.md`: every donor query uses an index; the orphan report is a
collection scan (19 ms for 5 000 donations).

## Server

- Photo processing: `sharp` with cache off and concurrency 1, photos processed one at a time,
  pixel limit checked before decoding (tests in `photoProcessor.sharp.test.js`). Peak memory
  was not measured. **P2:** measure with four 5 MiB photos before the pilot.
- No N+1 pattern found in the donation and admin list services (Inspection): each list is one
  query plus a count. Other services were not reviewed for this.
