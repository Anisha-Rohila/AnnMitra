/**
 * Codes used by the HTTP layer itself, not by a feature. Feature codes (for example the
 * Phase 1 auth codes) live in `@annmitra/shared`, so the client can translate them.
 * @readonly
 */
export const HTTP_ERROR_CODES = Object.freeze({
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

/**
 * An expected error with an HTTP status and a client-facing code. The error handler sends
 * it as `{ error: { code, details? } }` (ARCHITECTURE §7). The `message` is for logs and
 * developers only; it is never sent to the client.
 */
export class AppError extends Error {
  /**
   * @param {number} status HTTP status, 400–599
   * @param {string} code client-facing error code
   * @param {{ details?: Array<Record<string, unknown>>, message?: string, cause?: unknown }} [options]
   */
  constructor(status, code, { details, message = code, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}
