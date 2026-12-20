import pino from 'pino';

/**
 * Create the application logger. Logs must never contain personal data or secrets.
 * @param {{ logLevel: string }} config
 */
export function createLogger({ logLevel }) {
  return pino({
    level: logLevel,
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', '*.mongodbUri', 'mongodbUri'],
      censor: '[redacted]',
    },
  });
}
