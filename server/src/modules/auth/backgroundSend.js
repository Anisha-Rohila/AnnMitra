/**
 * Send emails after the HTTP response, without awaiting them (decision B3).
 *
 * DELIVERY LIMITATION (PHASE-1 §4): delivery is best effort and at most once. There is no
 * durable queue and no retry. A failed send is logged and dropped; a send still pending at
 * shutdown after the drain timeout, or lost to a crash, is dropped too. A `202` therefore
 * never confirms delivery; the user recovers with resend-verification or forgot-password.
 *
 * Safety:
 * - `send` never rejects and never throws, so no unhandled rejection can escape.
 * - A failure is logged with only `{ event, kind, err: { name, code, responseCode } }`.
 *   The recipient, subject, body, links, tokens and the SMTP server's reply text are never
 *   logged.
 * - Sends use only the mailer, never the database, so closing the database after `drain`
 *   cannot break a send that is still running.
 */

/** @param {unknown} error */
function safeSendError(error) {
  const err = { name: typeof error?.name === 'string' ? error.name : 'Error' };
  if (typeof error?.code === 'string' || typeof error?.code === 'number') err.code = error.code;
  if (typeof error?.responseCode === 'number') err.responseCode = error.responseCode;
  return err;
}

/**
 * @param {{ mailer: import('../../config/mailer.js').Mailer, logger: import('pino').Logger }} deps
 */
export function createBackgroundSender({ mailer, logger }) {
  /** @type {Set<Promise<boolean>>} */
  const pending = new Set();

  /**
   * Start sending. Resolves to true when sent and false when the send failed; never rejects.
   * @param {import('../../config/mailer.js').EmailMessage} message
   * @param {string} kind a fixed label for logs, e.g. `verification`
   * @returns {Promise<boolean>}
   */
  function send(message, kind) {
    const attempt = Promise.resolve()
      .then(() => mailer.send(message))
      .then(
        () => true,
        (error) => {
          try {
            logger.error(
              { event: 'email_send_failed', kind, err: safeSendError(error) },
              'Email was not sent',
            );
          } catch {
            // Logging must not turn a failed send into an unhandled rejection.
          }
          return false;
        },
      )
      .finally(() => {
        pending.delete(attempt);
      });
    pending.add(attempt);
    return attempt;
  }

  /**
   * Wait for pending sends, including ones started while waiting, for at most `timeoutMs`.
   * Never rejects. Sends still pending at the timeout keep running unobserved; they are
   * reported as dropped and logged by count only.
   * @param {number} timeoutMs
   * @returns {Promise<{ completed: boolean, dropped: number }>}
   */
  async function drain(timeoutMs) {
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve(true), timeoutMs);
    });
    try {
      while (pending.size > 0) {
        const settled = Promise.allSettled([...pending]).then(() => false);
        if (await Promise.race([settled, timedOut])) break;
      }
    } finally {
      clearTimeout(timer);
    }
    const dropped = pending.size;
    if (dropped > 0) {
      logger.warn({ event: 'email_drain_timeout', dropped }, 'Pending emails were dropped');
    }
    return { completed: dropped === 0, dropped };
  }

  return {
    send,
    drain,
    mailer,
    get pendingCount() {
      return pending.size;
    },
  };
}
