import pino from 'pino';

/**
 * Keys whose values never reach the logs (PHASE-1 §4). Matched at any depth up to
 * `REDACT_DEPTH` levels below the log object, e.g. `password`, `body.password`,
 * `req.body.password`. Header names are lower-case, as Node delivers them.
 * @readonly
 */
export const REDACTED_KEYS = Object.freeze([
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'cookie',
  'set-cookie',
  // Secrets in the config object.
  'mongodbUri',
  'jwtAccessSecret',
  'apiSecret',
  'pass',
]);

/** How many object levels below the log object are searched for `REDACTED_KEYS`. */
export const REDACT_DEPTH = 4;

export const REDACT_CENSOR = '[redacted]';

/** pino redaction paths for every key at depth 0 to `REDACT_DEPTH`. */
export function redactPaths() {
  const paths = [];
  for (const key of REDACTED_KEYS) {
    const isIdentifier = /^[A-Za-z_$][\w$]*$/.test(key);
    for (let depth = 0; depth <= REDACT_DEPTH; depth += 1) {
      const wildcards = Array(depth).fill('*').join('.');
      if (isIdentifier) {
        paths.push(wildcards ? `${wildcards}.${key}` : key);
      } else {
        // Keys such as `set-cookie` need bracket notation: `["set-cookie"]`, `*.*["set-cookie"]`.
        paths.push(`${wildcards}["${key}"]`);
      }
    }
  }
  return paths;
}

/**
 * Create the application logger. Logs must never contain personal data or secrets.
 * @param {{ logLevel: string }} config
 * @param {import('pino').DestinationStream} [destination] defaults to stdout; tests pass a stream
 */
export function createLogger({ logLevel }, destination) {
  return pino(
    {
      level: logLevel,
      redact: { paths: redactPaths(), censor: REDACT_CENSOR },
    },
    destination,
  );
}
