# Database assessment (2026-12-22)

Method: model reading plus `explain('executionStats')` on **isolated in-memory data**
(MongoMemoryServer, 5 000 donations across 50 donors, 2 photos each; script run from the
server folder and deleted afterwards). No production or shared database was touched.

## Donation indexes (Verified: listed by the script)

`_id_`, `location_2dsphere`, `status_1_safeUntil_1`, `donor_1_createdAt_-1`,
`one_donation_per_idempotency_key` (unique on `{ donor, idempotencyKey }`, partial: only when
`idempotencyKey` is a string).

## Query plans (Verified)

| Query                                   | Plan     | Index                    | Returned | Keys | Docs  | ms |
| --------------------------------------- | -------- | ------------------------ | -------- | ---- | ----- | -- |
| My listings, page 1                     | IXSCAN   | `donor_1_createdAt_-1`   | 20       | 20   | 20    | 9  |
| My listings, page 5 (skip 80)           | IXSCAN   | `donor_1_createdAt_-1`   | 20       | 100  | 20    | 0  |
| My listings, `status=cancelled`         | IXSCAN   | `donor_1_createdAt_-1`   | 0        | 100  | 100   | 7  |
| Expiry sweep (limit 100)                | IXSCAN   | `status_1_safeUntil_1`   | 100      | 100  | 100   | 3  |
| Idempotency lookup                      | IXSCAN   | `donor_1_createdAt_-1`   | 1        | 1    | 1     | 1  |
| Donor export (one donor, all)           | IXSCAN   | `donor_1_createdAt_-1`   | 100      | 100  | 100   | 1  |
| Orphan check (`$in` 100 storage keys)   | COLLSCAN | —                        | 100      | 0    | 5 000 | 19 |

Sorting is done by the index (no in-memory SORT stage) for every donor query.

## Findings

| ID | Pri | Finding                                                                                                     | Recommendation                                                                                                                      |
| -- | --- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| D1 | P2  | Orphan-photo report scans the whole collection per batch (COLLSCAN, 5 000 docs for 100 keys)                | Report-only and not mounted; add `{ 'photos.storageKey': 1 }` only when it is scheduled. Cost: one index entry per photo (≤ 4 per donation) on every insert |
| D2 | P3  | A status filter on My listings reads the donor's listings and filters (100 keys for 0 results)              | Bounded by one donor's listings; no index needed at pilot scale                                                                    |
| D3 | P3  | `skip` pagination cost grows with page number                                                              | Fine at 20 per page for one donor; cursor pagination only if donors have thousands of listings                                    |
| D4 | P2  | Donor export returns all of a donor's listings in one response                                              | Not mounted; add a size limit before exposing it                                                                                    |

## Integrity (Inspection, with test evidence)

- **Transactions:** donation create, cancel, expiry and rule activation each write the document
  and its audit entry in one transaction (`donation.service.js`, `expireOne.js`,
  `foodSafety.service.js`); failure tests show no partial writes (`donations.test.js`
  "rolls back when the audit write fails…", `foodSafetyRules.test.js`).
- **Races:** cancel and expiry are conditional updates (`status: 'listed'`); tests "lets exactly
  one of two concurrent cancels win", "refuses a cancel on an already expired listing (expiry and
  cancel race)" and "races a donor cancel: exactly one wins, with one audit entry" (`donations.test.js`).
- **Duplicates:** the partial unique index makes a repeated `Idempotency-Key` return the first
  listing (test "is idempotent with an Idempotency-Key, including concurrent retries").
- **Deletion:** donations are never hard-deleted (status `cancelled` / `expired`); stored photos
  are removed only on a failed create. Sessions expire by TTL index on `absoluteExpiresAt`.
- **Orphans:** photos stored before a failed commit whose cleanup also failed are logged
  (`donation_photo_cleanup_failed`) and found by the report; nothing deletes them (retention
  policy pending).
- **Time:** use-by cut-off is computed in IST from the date only (`start_of_day`), independent of
  server time zone (18 boundary tests in `shared/tests/unit/donations-safety.test.js`).

## Backup and restore (Recommendation only)

Production needs a MongoDB replica set (transactions require it). Proposal: daily snapshots
plus point-in-time restore where the host supports it; a restore test into an isolated
cluster before the pilot, checking indexes (list above), document counts and the newest audit
entry. Retention of backups is an owner decision. None of this has been configured or tested.
