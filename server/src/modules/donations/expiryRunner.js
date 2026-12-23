/*
 * Expiry batch runner (PHASE-4 §7), decision-independent part only.
 *
 * It decides nothing about audit: `expireOne` is injected and must perform the conditional
 * `listed → expired` update **and** its audit entry in one transaction. Today no such function
 * exists, because a request-less audit entry needs ADR-0015 D17 (pending). Nothing in
 * `server/src` creates or schedules this runner; `server.js` is unchanged.
 *
 * Guarantees, given a correct `expireOne`:
 * - Idempotent: `findDue` returns only `listed` donations with `safeUntil ≤ now`, and
 *   `expireOne` updates conditionally, so a second runner or a retry is a no-op (`skipped`).
 * - Bounded: at most `batchLimit` donations per run; the rest wait for the next run.
 * - Isolated failures: one failing donation is logged (id and error name only) and counted;
 *   the others still run. A failed run is retried by the next scheduled run, not in a loop.
 * - Observable: every run returns and reports `{ due, expired, skipped, failed }`.
 */

/**
 * @param {{
 *   findDue: (now: Date, limit: number) => Promise<Array<{ _id: unknown }>>,
 *   expireOne: (id: unknown, now: Date) => Promise<boolean>,
 *   now?: () => Date,
 *   batchLimit?: number,
 *   logger: { info: Function, error: Function },
 *   onRun?: (summary: { due: number, expired: number, skipped: number, failed: number }) => void,
 * }} deps
 */
export function createExpiryRunner({
  findDue,
  expireOne,
  now = () => new Date(),
  batchLimit = 100,
  logger,
  onRun,
}) {
  if (typeof findDue !== 'function' || typeof expireOne !== 'function') {
    throw new TypeError('findDue and expireOne are required');
  }
  if (!Number.isInteger(batchLimit) || batchLimit < 1 || batchLimit > 1000) {
    throw new TypeError('batchLimit must be an integer from 1 to 1000');
  }
  let running = false;

  /** One run. Overlapping calls in the same process return null instead of running twice. */
  async function runOnce() {
    if (running) return null;
    running = true;
    const summary = { due: 0, expired: 0, skipped: 0, failed: 0 };
    try {
      const at = now();
      if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
        throw new TypeError('now() must return a valid Date');
      }
      const due = await findDue(at, batchLimit);
      const list = Array.isArray(due) ? due.slice(0, batchLimit) : [];
      summary.due = list.length;
      for (const donation of list) {
        try {
          if (await expireOne(donation._id, at)) summary.expired += 1;
          else summary.skipped += 1;
        } catch (error) {
          summary.failed += 1;
          logger.error(
            {
              event: 'donation_expiry_failed',
              donationId: String(donation._id),
              err: { name: error?.name },
            },
            'Donation expiry failed',
          );
        }
      }
    } catch (error) {
      summary.failed += 1;
      logger.error(
        { event: 'donation_expiry_run_failed', err: { name: error?.name } },
        'Expiry run failed',
      );
    } finally {
      running = false;
    }
    logger.info({ event: 'donation_expiry_run', ...summary }, 'Expiry run finished');
    onRun?.(summary);
    return summary;
  }

  return { runOnce };
}
