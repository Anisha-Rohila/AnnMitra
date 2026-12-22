import { Writable } from 'node:stream';
import { createLogger } from '../../src/config/logger.js';

/**
 * A real application logger (with redaction) that writes JSON lines into `lines`.
 * @param {string} [logLevel]
 */
export function captureLogger(logLevel = 'info') {
  const lines = [];
  const stream = new Writable({
    write(chunk, encoding, callback) {
      lines.push(...chunk.toString().trim().split('\n'));
      callback();
    },
  });
  return { logger: createLogger({ logLevel }, stream), lines };
}
