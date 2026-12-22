import { AUTH_ERROR_CODES, VALIDATION_CODES } from '@annmitra/shared';
import { AppError } from '../utils/AppError.js';

const KNOWN_VALIDATION_CODES = new Set(Object.values(VALIDATION_CODES));

/**
 * Turn Zod issues into `error.details` entries: `{ path, code }`.
 * The shared schemas use validation codes as their messages. Any other Zod message (for
 * example a missing or non-object body) is reported as `INVALID_TYPE`, so no free text or
 * input value ever reaches the client.
 * @param {import('zod').ZodError} zodError
 * @returns {Array<{ path: string, code: string }>}
 */
export function toValidationDetails(zodError) {
  return zodError.issues.map((issue) => ({
    path: issue.path.join('.'),
    code: KNOWN_VALIDATION_CODES.has(issue.message) ? issue.message : VALIDATION_CODES.INVALID_TYPE,
  }));
}

/**
 * Validate `req.body` with a Zod schema. On success `req.body` is replaced by the parsed
 * value, so unknown keys are stripped and defaults applied (PHASE-1 §5). On failure the
 * request ends with 400 `VALIDATION_ERROR` and the issue list as `details`.
 *
 * `topLevelCodes` names field codes that PHASE-1 §5 lists as top-level error codes (e.g.
 * `PASSWORD_UNCHANGED` for change-password). When that code is the only problem, the
 * response is `400 { error: { code: <that code> } }` instead of `VALIDATION_ERROR`.
 *
 * @param {import('zod').ZodType} schema
 * @param {{ topLevelCodes?: string[] }} [options]
 */
export function validate(schema, { topLevelCodes = [] } = {}) {
  const promoted = new Set(topLevelCodes);
  return function validateBody(req, res, next) {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = toValidationDetails(result.error);
      const codes = new Set(details.map((detail) => detail.code));
      const [onlyCode] = codes;
      if (codes.size === 1 && promoted.has(onlyCode)) {
        next(new AppError(400, onlyCode));
        return;
      }
      next(new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, { details }));
      return;
    }
    req.body = result.data;
    next();
  };
}

/**
 * Validate `req.query` with a Zod schema (PHASE-3 §5). Express 5's `req.query` is read-only,
 * so the parsed value is stored as `req.validQuery`. Failures are 400 `VALIDATION_ERROR`.
 * @param {import('zod').ZodType} schema
 */
export function validateQuery(schema) {
  return function validateQueryString(req, res, next) {
    const result = schema.safeParse({ ...req.query });
    if (!result.success) {
      next(
        new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
          details: toValidationDetails(result.error),
        }),
      );
      return;
    }
    req.validQuery = result.data;
    next();
  };
}
