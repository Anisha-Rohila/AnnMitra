# Phase 3: Profiles, organisations, documents, verification, system settings

Status: **Approved (2026-12-20).** Scope: ARCHITECTURE §13 row 3, plus
complete user profiles, organisation profiles and the NGO and partner verification workflow.
Decisions: [ADR-0014](../decisions/0014-phase-2-3-client-and-verification.md). The client is
described in [PHASE-2.md](PHASE-2.md).

---

## 1. Scope

**Built:**

- Profiles for every role: name, phone, language, location (map picker), and vehicle capacity
  for volunteers. Email stays fixed (ADR-0013).
- Organisations for NGOs, partners (animal shelter, compost) and, optionally, a donor's food
  business. The fields depend on the type (§4).
- Verification documents (PDF, JPEG, PNG; at most 5 MiB and 5 a subject), stored privately and
  downloaded through the API only.
- Submission for review, the admin verification queue, review pages, verify, reject with a
  reason, revoke, and an email to the owner about the decision.
- A volunteer ID check with the same workflow. It is recorded only: nothing is blocked on it
  until Phase 6 (ADR-0014 D8).
- System settings: every ARCHITECTURE §10 key with validation, labels for later phases and an
  audit trail; public settings for the client (published locales, pilot).

**Not built:** donations, food-safety rules, allocation, pickups and everything from Phase 4
onward. Settings for those phases are stored and editable but change nothing yet.

## 2. API

Conventions are those of [PHASE-1.md](PHASE-1.md) §5: base `/api/v1`, JSON errors
`{ error: { code, details? } }`, `details` as `{ path, code }` with the shared
`VALIDATION_CODES`. "Owner" means `authenticate` plus the listed roles; "writer" adds
`requireVerifiedEmail` (403 `EMAIL_NOT_VERIFIED`). Every route can also return 401, 403
`ACCOUNT_SUSPENDED`, 429 and 500 as in Phase 1.

### 2.1 Public

| Method and path      | Auth | Success                                                                        |
| -------------------- | ---- | ------------------------------------------------------------------------------ |
| `GET /config/public` | none | `200 { i18n: { publishedLocales }, pilot: { name, center, serviceRadiusKm } }` |

### 2.2 Profile (`/users`)

| Method and path                                          | Auth                            | Request                                                                                    | Success                 | Errors                                                                                                                                                                  |
| -------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /users/me`                                          | access                          | none                                                                                       | `200 { profile }`       |                                                                                                                                                                         |
| `PATCH /users/me`                                        | access                          | any of `{ name, phone, language, location: {lat,lng} \| null, vehicleCapacityKg \| null }` | `200 { profile }`       | 400 `VALIDATION_ERROR` (`EMPTY_UPDATE`, `LOCATION_INVALID`, …; `vehicleCapacityKg` from a non-volunteer: `FIELD_NOT_ALLOWED`)                                           |
| `POST /users/me/id-verification/documents`               | volunteer, writer, upload limit | multipart `kind=government_id`, `file`                                                     | `201 { profile }`       | 400 `FILE_REQUIRED`, `FILE_TOO_LARGE`, `FILE_TYPE_NOT_ALLOWED`, `VALIDATION_ERROR`; 409 `VERIFICATION_IN_PROGRESS`, `DOCUMENT_LIMIT_REACHED`; 503 `STORAGE_UNAVAILABLE` |
| `DELETE /users/me/id-verification/documents/:documentId` | volunteer, writer               | none                                                                                       | `200 { profile }`       | 404 `NOT_FOUND`; 409 `VERIFICATION_IN_PROGRESS`                                                                                                                         |
| `GET /users/me/id-verification/documents/:documentId`    | volunteer                       | none                                                                                       | `200` file (attachment) | 404 `NOT_FOUND`; 503 `STORAGE_UNAVAILABLE`                                                                                                                              |
| `POST /users/me/id-verification/submit`                  | volunteer, writer               | none                                                                                       | `200 { profile }`       | 409 `DOCUMENTS_REQUIRED`, `VERIFICATION_IN_PROGRESS`, `VERIFICATION_STATE_CONFLICT`                                                                                     |

`profile` is the Phase 1 `user` plus `location`, `organizationId`, `vehicleCapacityKg` and,
for volunteers, `idVerification` (§3).

### 2.3 Organisation (`/organizations`)

Roles: NGO, partner, donor.

| Method and path                                  | Auth                 | Request                                          | Success                        | Errors                                                                                           |
| ------------------------------------------------ | -------------------- | ------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `GET /organizations/me`                          | owner                | none                                             | `200 { organization \| null }` |                                                                                                  |
| `POST /organizations/me`                         | writer               | fields for the user's type (§4)                  | `201 { organization }`         | 400 `VALIDATION_ERROR` (`FIELD_NOT_ALLOWED` for another type's field); 409 `ORGANIZATION_EXISTS` |
| `PATCH /organizations/me`                        | writer               | any of those fields; optional ones may be `null` | `200 { organization }`         | 400; 409 `ORGANIZATION_REQUIRED`, `VERIFICATION_IN_PROGRESS` (identity field while pending)      |
| `POST /organizations/me/documents`               | writer, upload limit | multipart `kind`, `file`                         | `201 { organization }`         | as for volunteer documents; `kind` must be an organisation document kind                         |
| `DELETE /organizations/me/documents/:documentId` | writer               | none                                             | `200 { organization }`         | 404; 409                                                                                         |
| `GET /organizations/me/documents/:documentId`    | owner                | none                                             | `200` file (attachment)        | 404; 503                                                                                         |
| `POST /organizations/me/submit`                  | writer               | none                                             | `200 { organization }`         | 409 `DOCUMENTS_REQUIRED`, `VERIFICATION_IN_PROGRESS`, `VERIFICATION_STATE_CONFLICT`              |

### 2.4 Admin (`/admin`, admin role only)

| Method and path                                                                                                                                | Request                                                      | Success                                                                                                   | Errors                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /admin/overview`                                                                                                                          | none                                                         | `200 { pendingOrganizations, pendingVolunteers }`                                                         |                                                                                     |
| `GET /admin/organizations`                                                                                                                     | query `status` (default `pending`), `type`, `page`           | `200 { items, total, page, pageSize: 20 }`; pending oldest first                                          | 400 (`STATUS_INVALID`, `PAGE_INVALID`)                                              |
| `GET /admin/organizations/:id`                                                                                                                 | none                                                         | `200 { organization, owner }` (owner contact summary)                                                     | 404                                                                                 |
| `POST /admin/organizations/:id/verification`                                                                                                   | `{ decision: "verify" }` or `{ decision: "reject", reason }` | `200 { organization, owner }`; the owner is emailed                                                       | 400 (`REASON_REQUIRED`, `DECISION_INVALID`); 404; 409 `VERIFICATION_STATE_CONFLICT` |
| `GET /admin/organizations/:id/documents/:documentId`                                                                                           | none                                                         | `200` file                                                                                                | 404; 503                                                                            |
| `GET /admin/volunteers`, `/admin/volunteers/:id`, `POST /admin/volunteers/:id/verification`, `GET /admin/volunteers/:id/documents/:documentId` | as above                                                     | `{ volunteer }` instead of `{ organization, owner }`                                                      | as above                                                                            |
| `GET /admin/config`                                                                                                                            | none                                                         | `200 { settings: [{ key, value, default, isDefault, provisional, readOnly, usedFromPhase, updatedAt }] }` |                                                                                     |
| `PUT /admin/config/:key`                                                                                                                       | `{ value }`                                                  | `200 { setting }`; audited with before and after                                                          | 400 `CONFIG_VALUE_INVALID`; 404 unknown key; 409 `CONFIG_READ_ONLY`                 |

`verify` is allowed only from `pending`; `reject` from `pending` (reject) or `verified`
(revoke).

### 2.5 Example: organisation shape (ADR-0014 D7)

`GET /organizations/me` for an NGO after submitting; `POST`/`PATCH /organizations/me`, the
document routes and the admin routes return the same `organization` object.

```json
{
  "organization": {
    "id": "6650c0a1e4b0f1a2b3c4d5e6",
    "owner": "6650c09fe4b0f1a2b3c4d5e1",
    "type": "ngo",
    "name": "Annapurna Seva Trust",
    "registrationNo": "PB/2019/0042",
    "fssaiNo": null,
    "address": {
      "line1": "12 Main Road",
      "line2": null,
      "city": "Landran",
      "state": "Punjab",
      "postalCode": "140307"
    },
    "location": { "lat": 30.6794, "lng": 76.6094 },
    "dailyCapacityServings": 300,
    "beneficiaryCount": 120,
    "acceptsTiers": ["human"],
    "dietaryAccepts": ["veg"],
    "selfPickupEnabled": false,
    "verification": {
      "status": "pending",
      "submittedAt": "2026-12-20T10:15:00.000Z",
      "reviewedAt": null,
      "rejectionReason": null,
      "documents": [
        {
          "id": "6650c0b7e4b0f1a2b3c4d5e9",
          "kind": "registration_certificate",
          "fileName": "certificate.pdf",
          "mimeType": "application/pdf",
          "size": 48213,
          "uploadedAt": "2026-12-20T10:14:12.000Z"
        }
      ]
    },
    "createdAt": "2026-12-20T10:12:40.000Z",
    "updatedAt": "2026-12-20T10:15:00.000Z"
  }
}
```

## 3. Verification

The verification object is
`{ status, submittedAt, reviewedAt, rejectionReason, documents: [{ id, kind, fileName, mimeType, size, uploadedAt }] }`.
`reviewedBy`, storage keys and Cloudinary URLs are never returned. A volunteer's
`profile.idVerification` has the same shape. The state machine and locking rules are
ADR-0014 D6.

Required documents: NGO, animal shelter and compost partner need `registration_certificate`; a
food business needs `fssai_licence`; a volunteer needs `government_id`. Optional organisation
documents: `address_proof`, `other`.

## 4. Organisation fields by type

| Field                                   | NGO      | Animal shelter, compost | Food business |
| --------------------------------------- | -------- | ----------------------- | ------------- |
| name, address, location (inside India)  | required | required                | required      |
| registrationNo                          | required | required                | optional      |
| fssaiNo (14 digits)                     | optional | not allowed             | required      |
| dailyCapacityServings, beneficiaryCount | required | not allowed             | not allowed   |
| dietaryAccepts (`veg`, `non_veg`)       | required | not allowed             | not allowed   |
| selfPickupEnabled (ADR-0008)            | optional | not allowed             | not allowed   |

`acceptsTiers` is derived from the type (`human`, `animal`, `compost`).

## 5. Security and privacy

- Role checks on every route, and ownership by construction: owner routes only ever load the
  caller's own organisation or user (`/me`), never an id from the request.
- Admin decisions and settings changes are audited (`verification.*`,
  `system_config.updated`), together with profile and organisation changes. Audit entries
  record which fields changed, never document contents or personal values.
- File type from magic bytes; HTML, SVG and anything else is refused (400
  `FILE_TYPE_NOT_ALLOWED`). File names are sanitised (no path, quotes or control characters;
  Indian scripts kept), and downloads cannot render in the browser (attachment, sandbox CSP, `nosniff`, `no-store`).
- A stored file is deleted again if the database write fails, so no orphaned documents are
  left.
- Uploads are rate-limited per user. Multer limits size, file count and field count, and
  multipart is accepted only on upload routes.
- Mongoose `sanitizeFilter` stays on; the single trusted `$in` uses `mongoose.trusted`.

## 6. Tests

Server integration (Supertest, in-memory replica set): `profile.test.js`,
`organizations.test.js`, `verification.admin.test.js`, `systemConfig.test.js`,
`documents.cloudinary.test.js` (the private upload, download and delete flow through the real
API and the Cloudinary adapter, against an in-process fake that checks the API key, signature
and expiry; access control never reaches storage; storage failure is 503). Server unit:
`storage.test.js` (Cloudinary signature against the documented vector; signed upload,
download and delete requests; timeouts; malformed keys refused), `documents.test.js`
(type detection, file names, `Content-Disposition`). Shared unit: `phase3-schemas.test.js`.
Client and end-to-end tests are listed in [PHASE-2.md](PHASE-2.md) §6.

### 6.1 Final verification (2026-12-20, local Windows, Node 26)

Results for the whole repository (Phases 0–3) at approval:

- `npm run check` (format, lint, tests, build): passed.
- Vitest: shared 135 (5 files), server 689 (25 files), client 123 (6 files); 947 tests.
- Playwright: 7 passed with `CI=1` (`forbidOnly`, `retries: 0`); 954 tests in all.
- `npm audit` with and without dev dependencies: 0 vulnerabilities. `git diff --check`:
  clean. No skipped, focused, `todo` or `fixme` tests.

Not verified: a live Cloudinary account (no credentials; ADR-0014 "Verification gaps"), the
`e2e` CI job on GitHub (not yet pushed), and production deployment.

## 7. Known limitations

- The volunteer ID check is recorded, not enforced, until Phase 6 (ADR-0014 D8).
- Documents are not virus-scanned yet. They are never rendered by AnnMitra and download only as
  attachments, but an admin opening a file on their own computer relies on its viewer.
  **ClamAV scanning is mandatory before production deployment in Phase 11** (ADR-0014 D11).
- The Cloudinary adapter is tested against Cloudinary's documented signature example and an
  in-process fake, not against a live account. A live test waits for a test account and
  credentials from the owner (ADR-0014, Verification gaps).
- `dietaryAccepts` values `veg` / `non_veg` are provisional (ADR-0014 D7).
- No admin search by name in the queues yet; filters are status, type and page (Phase 10
  completes the admin panel).
