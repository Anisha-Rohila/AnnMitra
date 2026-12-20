import { AUTH_ERROR_CODES } from '@annmitra/shared';
import { AppError, HTTP_ERROR_CODES } from '../utils/AppError.js';

/** Unknown routes: JSON error code (the client translates codes; see ARCHITECTURE §7). */
export function notFound(req, res) {
  res.status(404).json({ error: { code: HTTP_ERROR_CODES.NOT_FOUND } });
}

/**
 * Whether the error came from Express's body parser rejecting the request itself
 * (malformed JSON, a body over the size limit, an unsupported charset). These carry a
 * string `type` and a 4xx `status`.
 * @param {unknown} error
 */
function isBodyParserError(error) {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof error.type === 'string' &&
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status < 500
  );
}

/**
 * Log-safe fields of an unexpected error. The message is never logged, because it can carry
 * personal data (e.g. a MongoDB duplicate-key message contains the duplicated email), and
 * pino redaction only matches keys, not text. The stack keeps only its `at ...` frame lines:
 * its first line repeats the message, and a multi-line message would continue below it.
 * @param {unknown} error
 * @returns {{ name?: string, code?: string | number, stack?: string }}
 */
export function safeErrorMetadata(error) {
  if (typeof error !== 'object' || error === null) return { name: typeof error };
  const safe = {};
  if (typeof error.name === 'string') safe.name = error.name;
  if (typeof error.code === 'string' || typeof error.code === 'number') safe.code = error.code;
  if (typeof error.stack === 'string') {
    safe.stack = error.stack
      .split('\n')
      .filter((line) => /^\s+at /.test(line))
      .join('\n');
  }
  return safe;
}

/**
 * Express error handler. Sends `{ error: { code, details? } }` and nothing else: never a
 * message, stack or input value.
 *
 * - `AppError`: its status, code and details.
 * - Body-parser errors: 400 `VALIDATION_ERROR`. PHASE-1 §5 permits only 400, 401, 403, 404
 *   and 429 for refusals, so an oversized body is also a 400.
 * - Anything else: 500 `INTERNAL_ERROR`, logged with `safeErrorMetadata` only (no message,
 *   no request body).
 *
 * @param {import('pino').Logger} logger
 */
export function createErrorHandler(logger) {
  // Express recognises an error handler by its four parameters.
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(error, req, res, next) {
    if (error instanceof AppError) {
      const body = { code: error.code };
      if (error.details !== undefined) body.details = error.details;
      res.status(error.status).json({ error: body });
      return;
    }

    if (isBodyParserError(error)) {
      res.status(400).json({ error: { code: AUTH_ERROR_CODES.VALIDATION_ERROR } });
      return;
    }

    logger.error(
      { err: safeErrorMetadata(error), method: req.method, path: req.path },
      'Unhandled request error',
    );
    res.status(500).json({ error: { code: HTTP_ERROR_CODES.INTERNAL_ERROR } });
  };
}
