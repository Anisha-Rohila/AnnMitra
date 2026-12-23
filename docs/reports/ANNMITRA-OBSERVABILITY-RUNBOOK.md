# Observability and incident runbook (2026-12-22)

Status: **Recommendation only** for anything that needs infrastructure. Nothing was connected to
a monitoring service.

## What exists (Verified by code reading; tests where noted)

| Signal                          | Implementation                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Structured logs                 | pino JSON (`config/logger.js`), secret keys redacted at every depth up to `REDACT_DEPTH` (tested)   |
| Health / readiness              | `GET /api/health`: 200 with `db: up`, 503 with `db: down`, `Cache-Control: no-store` (`app.js`)      |
| Startup failures                | invalid environment or unreachable MongoDB → logged and `process.exit(1)` (`server.js`)              |
| Graceful shutdown               | SIGINT/SIGTERM: stop accepting, drain emails, close DB, hard exit after 10 s (`server.js`, `utils/shutdown.js`) |
| Donation failure events         | `donation_photo_processing_failed`, `donation_photo_cleanup_failed`, `donation_commit_unknown` (logged with error name only) |
| Expiry events (not scheduled)   | `donation_expiry_failed`, `donation_expiry_run_failed`, `donation_expiry_run` summary                |
| Audit trail                     | `auditlogs` collection for auth, verification, rules, donations (written in the same transaction)   |

## Gaps

| ID | Pri | Gap                                                                    | Recommendation                                                                            |
| -- | --- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| O1 | P1  | No request/correlation id in logs                                       | Add pino-http or a small middleware setting `req.id` from `X-Request-Id` (needs approval if a dependency is added) |
| O2 | P1  | No alerting on the failure events above                                 | Log-based alerts in the hosting platform                                                  |
| O3 | P2  | No metrics (latency, error rate)                                        | Platform metrics first; no code needed for the pilot                                      |
| O4 | P2  | Audit log has no read route or UI                                       | Admin audit view (needs scope decision)                                                   |
| O5 | P2  | Behaviour after losing the database mid-run is untested                 | Test with a stopped in-memory server before the pilot                                     |

## Runbooks (proposals; none rehearsed)

**Database outage.** Symptom: `/api/health` 503, request errors. Check the cluster status and
network access. Do not restart repeatedly: the MongoDB driver normally reconnects on its own (untested here, O5). After
recovery, check the newest `auditlogs` entry and that `/api/health` is 200.

**Storage (Cloudinary) outage.** Symptom: `donation_photo_processing_failed` or 503 on uploads;
document uploads fail. Posting is closed today, so only documents are affected. After recovery,
run the orphan-photo report (service function) and record its output; deleting orphans needs
the retention policy.

**Authentication compromise.** Rotate `JWT_ACCESS_SECRET` (invalidates current access tokens)
and revoke refresh sessions in the database (they are stored there, not signed by that
secret). Review `auth.*` audit entries for the account; force password resets as needed.

**Upload failures.** Check the error code users see (`FILE_TOO_LARGE`, `PHOTO_LIMIT`,
`PHOTO_HEIC_NOT_SUPPORTED`, 503). HEIC is refused by design; advise JPEG.

**Expiry-job failures.** Not applicable: expiry is not scheduled (D17).

**Unexpected data inconsistencies.** Stop writes (scale to zero or maintenance mode), take a
snapshot, compare documents with their audit entries, and restore only after owner review.
