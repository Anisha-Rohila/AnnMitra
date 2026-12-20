# ADR-0014: Phase 2 and 3 decisions (client stack, documents, verification)

- Status: **Accepted (2026-12-20)**. All decisions D1–D12 are accepted: D2–D6, D9 and D10 with
  the approved Phase 2 and 3 batch; D1, D7 (including one organisation per account and the
  provisional dietary values), D8, D11 and D12 confirmed separately by the project owner.
- Amends: [ADR-0001](0001-technology-stack.md) (React Router major version, E2E tooling);
  ARCHITECTURE §8 (Organization and User fields), §11 (technology table).
- Phase documents: [PHASE-2.md](../phases/PHASE-2.md), [PHASE-3.md](../phases/PHASE-3.md).

## Context

ADR-0001 named React Router 6, and ARCHITECTURE §8 sketched the Organization verification
fields only loosely. Implementing Phases 2 and 3 raised
questions these documents do not answer: a security advisory in the chosen router, an
advisory in the PWA build chain, how documents are stored and downloaded safely, and the
exact verification rules. The four open questions of the Phase 2 plan (O1–O4) also needed an
answer.

## Decisions

### D1. React Router 7 instead of 6 (amends ADR-0001)

`npm audit` reports high-severity advisories for `react-router` 6.0.0–7.18.2 (open redirects
in `<Link>`/`useNavigate` and `redirect()`, a ReDoS in `matchPath`/`matchRoutes`, an SSR
hydration injection). The last 6.x release (6.30.x) is inside the affected range, so there is
no fix in the 6.x line. The client uses **React Router 7.18.8** (`react-router-dom`) in its
data-router mode (`createBrowserRouter`). The API is the same for this use, and no framework mode or
server rendering is used. React Router 7 needs React 18 or later and Node 20 or later; the
project uses React 18.3 and Node 22.12 or later. Everything else in ADR-0001 stands.

### D2. `glob` override for the PWA build chain

`vite-plugin-pwa` 2 depends on `workbox-build`, which pins `glob` 11 (moderate advisories in
`glob` and `minimatch`). The root `package.json` overrides `workbox-build`'s `glob` to
`^15.0.9`, and the client lists `glob` as a dev dependency so the override resolves. The
production build and service-worker generation are verified with it. `npm audit` reports 0
vulnerabilities. Remove the override when `workbox-build` updates.

### D3. Phase 2 open questions

- **O1:** `Retry-After` is exposed through CORS (`exposedHeaders`), together with
  `Content-Disposition` for document downloads. Tested.
- **O2:** the implied helper packages are used: `@hookform/resolvers`, `jsdom`,
  `@testing-library/user-event`, `@testing-library/jest-dom`, `axe-core`.
- **O3:** the language preference is stored on the server through `PATCH /users/me`
  (`language`), and in `localStorage` (`annmitra.language`) only for the signed-out screens.
  Drafts stay hidden unless published (ADR-0009).
- **O4:** Tailwind CSS v4, CSS-first (`@theme` in `client/src/styles/index.css`) with the
  approved Warm Saffron tokens (ADR-0010) unchanged.

### D4. End-to-end tests with Playwright

`@playwright/test` runs the production build of the client (`vite preview`) against the real
API, using an in-memory MongoDB replica set, an in-memory mailer and memory document storage
(`client/e2e/stack.mjs`, test-only). Tests use the installed Google Chrome
(`channel: 'chrome'`), so no browser is downloaded. axe-core runs in the real browser, where
colour contrast can be checked (jsdom cannot).

### D5. Document storage: Cloudinary REST, private, downloaded through the API

- Cloudinary (named in ARCHITECTURE §11) is called through its signed REST API, without the
  SDK: signed upload, download and delete requests. This avoids a large dependency for three
  calls. Each request times out after 30 seconds.
- Files are stored as `raw` resources with `type=authenticated`, under `annmitra/documents`,
  with a random storage key (48 hex characters and an extension). Cloudinary URLs and keys are
  never sent to clients.
- Downloads are streamed by the API to the owner or an admin with
  `Content-Disposition: attachment`, `Content-Security-Policy: default-src 'none'; sandbox`,
  `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`.
- Accepted types are PDF, JPEG and PNG, **detected from the file's bytes**, never from the
  declared type or name. The maximum is 5 MiB a file and 5 documents a subject. Uploads are
  rate-limited per user (`RATE_LIMIT_UPLOADS_PER_USER`, default 20 per window).
- Cloudinary credentials are required in production. Development without them stores files in
  `.dev-uploads/` (git-ignored); tests keep them in memory.

### D6. Verification state machine (organisations and volunteers)

```
unsubmitted ──submit──▶ pending ──verify──▶ verified
     ▲                    │  ▲                 │
     │                 reject │ resubmit     reject (revoke)
     │                    ▼  │                 ▼
     └── identity change ── rejected ◀─────────┘
        or document change (from verified only)
```

- Submit needs a verified email and every required document (`REQUIRED_DOCUMENTS_BY_TYPE`;
  volunteers need a government ID).
- While `pending`, identity fields and documents are locked (409
  `VERIFICATION_IN_PROGRESS`), so the admin reviews exactly what was submitted.
- Changing an identity field (name, registration number, FSSAI number, address, location), or
  adding or removing a document, of a `verified` subject resets it to `unsubmitted`
  (audited as `verification.reset`).
- Every transition is a conditional update on the observed status inside a transaction with
  its audit entry. A concurrent change returns 409 `VERIFICATION_STATE_CONFLICT`. A rejection
  needs a reason (at most 500 characters), and the owner is emailed the decision.

### D7. Organisation model shape (amends ARCHITECTURE §8)

ARCHITECTURE §8 originally listed flat `documents[], verificationStatus, verifiedBy/At` on
Organization. They are replaced by one nested sub-document, `verification: { status,
documents[], submittedAt, reviewedAt, reviewedBy, rejectionReason }`, so the same
sub-document and service serve the volunteer ID check (`User.idVerification`). The
information is the same plus `submittedAt` and `rejectionReason`. The index
`type+verificationStatus` becomes `type+verification.status`.

Migration impact: none. The Organization collection is first created in Phase 3, so no stored
data or deployed client uses the flat shape. The API returns the nested shape
([PHASE-3.md](../phases/PHASE-3.md) §2.5).

Other decisions:

- One organisation per owner account (unique `owner`).
- A donor may optionally add a food business (type `food_business`, FSSAI number required).
- `acceptsTiers` is derived from the organisation type, not sent by clients.
- `dietaryAccepts` is `veg` / `non_veg` (provisional until the ADR-0011 rule values are
  approved).

### D8. Volunteer ID check

Volunteers upload a government photo ID (`government_id`) and submit it for admin review. The
status is shown to the volunteer and the admin. **Phase 3 does not block any volunteer action
on it**; it stays record-only until Phase 6, where using it as a pickup precondition needs its
own approval.

### D9. System settings

All ARCHITECTURE §10 keys are stored with their approved defaults and edited by admins with
per-key validation and an audit entry (before and after). Keys used by later phases are
labelled "Takes effect in Phase N" in the UI and change nothing yet. `animalTier.enabled` is
read-only `false` (ADR-0007, ADR-0011). Only `i18n.publishedLocales` and the `pilot.*` keys are
public (`GET /config/public`).

### D10. Unchanged

Email is not changeable from the profile (it is the login identifier, ADR-0013). Phone
verification and SMS stay deferred.

### D11. Malware scanning: ClamAV before production (not integrated yet)

Uploaded documents are not scanned in Phases 2 and 3. Current mitigations: type detected from
the file's bytes (PDF, JPEG, PNG only), 5 MiB limit, per-user upload rate limit, private
storage, and download only as an attachment with a sandbox CSP and `nosniff` (D5). The
remaining risk is an admin opening a malicious file in a viewer on their own computer.

**ClamAV scanning is mandatory before production deployment (Phase 11):** every upload is
scanned before it is stored, and an infected or unscannable file is refused. Its deployment
(sidecar or service, signature updates, timeouts, failure policy) is designed in Phase 11.

### D12. End-to-end tests in CI

The GitHub Actions workflow runs the Playwright suite in an `e2e` job after `check`, on
`ubuntu-latest` with the runner's Google Chrome, and keeps traces of failed tests as an
artifact.

## Verification gaps (recorded 2026-12-20)

- **Live Cloudinary not tested.** The adapter is tested against Cloudinary's documented
  signature example and an in-process fake that checks the API key, signature and download
  expiry (`server/tests/integration/documents.cloudinary.test.js`). It has never called a real
  account. A live test is deferred until the owner provides a test account and credentials;
  until then the real download endpoint's behaviour (for example, whether `raw` resources
  need a `format` parameter) is unverified and must be checked before Phase 11.
- **First Playwright failure: root cause unknown.** The first end-to-end run during
  implementation failed; it was not recorded (no report, trace or log was kept), and its root
  cause cannot be established from the repository. The suite now passes with `retries: 0` and
  no skipped, focused or `fixme` tests, and the test-only relaxations are limited to
  `client/e2e/stack.mjs` (D4, PHASE-2 §6).
- **No committed Phase 1 baseline.** Only Phase 0 is committed (`a48cfe1`). Phase 1 code and
  tests were never committed, so changes made to Phase 1 tests while building Phases 2 and 3
  cannot be compared with a baseline. Phase 0 tests were compared: none were removed or
  weakened. The Phase 1 security assertions are checked by reading the current suite, not by
  diff.

## Consequences

- ADR-0001 and ARCHITECTURE §8 and §11 are amended as above.
- ClamAV scanning (D11) is a Phase 11 deployment blocker.
- The `glob` override must be revisited when `workbox-build` releases a fixed version.
- Production deployment (Phase 11) must provide the three `CLOUDINARY_*` variables.
