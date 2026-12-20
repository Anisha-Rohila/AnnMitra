/** How long shutdown waits for pending emails. Stays inside server.js's 10 s forced exit. */
export const EMAIL_DRAIN_TIMEOUT_MS = 5_000;

/**
 * Graceful shutdown, in order:
 * 1. stop accepting connections and wait for open requests (`closeServer`);
 * 2. wait up to `drainTimeoutMs` for pending emails (`emailSender.drain`, never rejects);
 *    emails still pending after that are dropped (PHASE-1 §4 delivery limitation);
 * 3. close the database. Email sends never use the database, so a send still running
 *    cannot fail because of this.
 *
 * Never rejects. Every failure is logged with fixed fields only (no message text).
 *
 * @param {{
 *   closeServer: () => Promise<void>,
 *   emailSender: { drain: (timeoutMs: number) => Promise<{ completed: boolean, dropped: number }> },
 *   disconnectDB: () => Promise<void>,
 *   logger: import('pino').Logger,
 *   drainTimeoutMs?: number,
 * }} deps
 * @returns {Promise<{ emailsDropped: number, dbClosed: boolean }>}
 */
export async function closeGracefully({
  closeServer,
  emailSender,
  disconnectDB,
  logger,
  drainTimeoutMs = EMAIL_DRAIN_TIMEOUT_MS,
}) {
  try {
    await closeServer();
  } catch (error) {
    logger.error(
      { event: 'server_close_failed', err: { name: error?.name } },
      'Shutdown step failed',
    );
  }

  let emailsDropped = 0;
  try {
    ({ dropped: emailsDropped } = await emailSender.drain(drainTimeoutMs));
  } catch (error) {
    logger.error(
      { event: 'email_drain_failed', err: { name: error?.name } },
      'Shutdown step failed',
    );
  }

  let dbClosed = true;
  try {
    await disconnectDB();
  } catch (error) {
    dbClosed = false;
    logger.error({ event: 'db_close_failed', err: { name: error?.name } }, 'Shutdown step failed');
  }

  return { emailsDropped, dbClosed };
}
