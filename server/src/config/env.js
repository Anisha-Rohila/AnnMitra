import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const NODE_ENVS = Object.freeze(['development', 'test', 'production']);
export const LOG_LEVELS = Object.freeze([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);

const MONGODB_URI_PATTERN = /^mongodb(\+srv)?:\/\/\S+$/;

/*
 * Every message below is static. Messages never echo the received value, so a
 * mistyped secret (e.g. a connection string with a password) is never written
 * to logs or the console.
 */
const envSchema = z.object({
  NODE_ENV: z
    .enum(NODE_ENVS, { error: `must be one of: ${NODE_ENVS.join(', ')}` })
    .default('development'),
  PORT: z.coerce
    .number({ error: 'must be an integer between 1 and 65535' })
    .int({ error: 'must be an integer between 1 and 65535' })
    .min(1, { error: 'must be an integer between 1 and 65535' })
    .max(65535, { error: 'must be an integer between 1 and 65535' })
    .default(4000),
  MONGODB_URI: z
    .string({ error: 'is required' })
    .trim()
    .min(1, { error: 'is required' })
    .regex(MONGODB_URI_PATTERN, {
      error: 'must be a MongoDB connection string (mongodb:// or mongodb+srv://)',
    }),
  LOG_LEVEL: z
    .enum(LOG_LEVELS, { error: `must be one of: ${LOG_LEVELS.join(', ')}` })
    .default('info'),
});

export class EnvValidationError extends Error {
  /** @param {string[]} problems one line per invalid variable, e.g. "PORT: must be ..." */
  constructor(problems) {
    super(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'EnvValidationError';
    this.problems = problems;
  }
}

/**
 * Treat empty strings as "not set", so `PORT=` in a .env file falls back to the
 * default and `MONGODB_URI=` is reported as missing rather than malformed.
 * @param {Record<string, string | undefined>} source
 */
function withoutEmptyValues(source) {
  return Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value.trim() !== ''),
  );
}

/**
 * Validate environment variables and return a frozen config object.
 * Pure: reads only the given source, never `process.env` implicitly.
 *
 * @param {Record<string, string | undefined>} source usually `process.env`
 * @returns {Readonly<{ nodeEnv: 'development'|'test'|'production', isProduction: boolean,
 *   port: number, mongodbUri: string, logLevel: string }>}
 * @throws {EnvValidationError} listing every invalid variable by name
 */
export function parseEnv(source) {
  const result = envSchema.safeParse(withoutEmptyValues(source));
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new EnvValidationError(problems);
  }
  const env = result.data;
  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    mongodbUri: env.MONGODB_URI,
    logLevel: env.LOG_LEVEL,
  });
}

const ROOT_ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));

/**
 * Load the repository-root `.env` file into `process.env` if it exists.
 * Variables already set in the real environment win over the file.
 * In production, configuration comes from the host environment, not a file.
 */
export function loadEnvFile(path = ROOT_ENV_FILE) {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}
