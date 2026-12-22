import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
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

/** `COOKIE_SAMESITE` values. `none` is never permitted (ADR-0013 §7). */
export const COOKIE_SAMESITE_VALUES = Object.freeze(['lax', 'strict']);

/** Development and test default for `CLIENT_ORIGIN` and `APP_BASE_URL` (PHASE-1 §7). */
export const DEV_CLIENT_ORIGIN = 'http://localhost:5173';

/** Required access-JWT secret size in bytes (PHASE-1 §4). */
export const JWT_SECRET_MIN_BYTES = 32;

/** bcrypt cost outside `NODE_ENV=test` (ADR-0003, ADR-0013 §7). */
export const BCRYPT_PRODUCTION_ROUNDS = 12;

const MONGODB_URI_PATTERN = /^mongodb(\+srv)?:\/\/\S+$/;
const UNSIGNED_INTEGER = /^\d+$/;
const TRUST_PROXY_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);
const SMTP_KEYS = Object.freeze(['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM']);
const CLOUDINARY_KEYS = Object.freeze([
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
]);

/*
 * Every message below is static. Messages never echo the received value, so a
 * mistyped secret (e.g. a connection string with a password) is never written
 * to logs or the console.
 */

const PORT_MESSAGE = 'must be an integer between 1 and 65535';
const port = () =>
  z.coerce
    .number({ error: PORT_MESSAGE })
    .int({ error: PORT_MESSAGE })
    .min(1, { error: PORT_MESSAGE })
    .max(65535, { error: PORT_MESSAGE });

const POSITIVE_INTEGER_MESSAGE = 'must be a positive integer';
const positiveInteger = (defaultValue) =>
  z
    .string()
    .regex(/^[1-9]\d*$/, { error: POSITIVE_INTEGER_MESSAGE })
    .transform(Number)
    .pipe(z.number().max(Number.MAX_SAFE_INTEGER, { error: POSITIVE_INTEGER_MESSAGE }))
    .default(defaultValue);

const booleanString = (defaultValue) =>
  z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default(defaultValue)
    .transform((value) => value === 'true');

const optionalString = () => z.string().optional();

/**
 * Parse one origin (`scheme://host[:port]`). Returns the canonical origin, or null when the
 * value is not an http(s) origin (a path, query, fragment or credentials make it invalid).
 * @param {string} value
 */
export function parseOrigin(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  if (!isHttp || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '/') return null;
  return url.origin;
}

/**
 * Parse an absolute http(s) base URL for email links. A path is allowed; the trailing
 * slash is removed. Returns null when invalid.
 * @param {string} value
 */
export function parseBaseUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  if (!isHttp || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** @param {string} entry an IP address or CIDR subnet such as `10.0.0.0/8` */
function isAddressOrSubnet(entry) {
  const [address, prefix, ...rest] = entry.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  if (!UNSIGNED_INTEGER.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

/**
 * Parse `TRUST_PROXY` into an Express `trust proxy` value (PHASE-1 §7):
 * `false`, a hop count, or a comma-separated list of addresses, subnets or the names
 * `loopback`, `linklocal`, `uniquelocal`. `true` (trust every hop) is refused, because it
 * lets any client choose its own IP through `X-Forwarded-For`.
 * @param {string} value
 * @returns {false | number | string[] | null} null when invalid
 */
export function parseTrustProxy(value) {
  const trimmed = value.trim();
  if (trimmed === 'false') return false;
  if (UNSIGNED_INTEGER.test(trimmed)) {
    const hops = Number(trimmed);
    return hops <= 100 ? hops : null;
  }
  const entries = trimmed.split(',').map((entry) => entry.trim());
  const valid = entries.every((entry) => TRUST_PROXY_NAMES.has(entry) || isAddressOrSubnet(entry));
  return valid ? entries : null;
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(NODE_ENVS, { error: `must be one of: ${NODE_ENVS.join(', ')}` })
    .default('development'),
  PORT: port().default(4000),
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

  JWT_ACCESS_SECRET: z
    .string({ error: 'is required' })
    .refine((value) => Buffer.byteLength(value, 'utf8') >= JWT_SECRET_MIN_BYTES, {
      error: `must be at least ${JWT_SECRET_MIN_BYTES} bytes`,
    }),
  CLIENT_ORIGIN: z
    .string()
    .transform((value, ctx) => {
      const origins = value.split(',').map(parseOrigin);
      if (origins.some((origin) => origin === null)) {
        ctx.addIssue({
          code: 'custom',
          message: 'must be a comma-separated list of origins such as https://example.org',
        });
        return z.NEVER;
      }
      return [...new Set(origins)];
    })
    .optional(),
  APP_BASE_URL: z
    .string()
    .transform((value, ctx) => {
      const url = parseBaseUrl(value);
      if (url === null) {
        ctx.addIssue({ code: 'custom', message: 'must be an absolute http(s) URL' });
        return z.NEVER;
      }
      return url;
    })
    .optional(),
  COOKIE_SECURE: booleanString('true'),
  COOKIE_SAMESITE: z
    .enum(COOKIE_SAMESITE_VALUES, { error: 'must be lax or strict' })
    .default('lax'),
  TRUST_PROXY: z
    .string()
    .transform((value, ctx) => {
      const parsed = parseTrustProxy(value);
      if (parsed === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'must be false, a hop count, or a comma-separated list of addresses or subnets',
        });
        return z.NEVER;
      }
      return parsed;
    })
    .default(false),
  BCRYPT_ROUNDS: z
    .string()
    .regex(UNSIGNED_INTEGER, { error: 'must be an integer between 4 and 31' })
    .transform(Number)
    .pipe(
      z
        .number()
        .min(4, { error: 'must be an integer between 4 and 31' })
        .max(31, { error: 'must be an integer between 4 and 31' }),
    )
    .default(BCRYPT_PRODUCTION_ROUNDS),

  SMTP_HOST: optionalString(),
  SMTP_PORT: port().optional(),
  SMTP_USER: optionalString(),
  SMTP_PASS: optionalString(),
  MAIL_FROM: optionalString(),

  // Document storage (PHASE-3 §7). Required in production; development uses .dev-uploads/.
  CLOUDINARY_CLOUD_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,100}$/, { error: 'must be a Cloudinary cloud name' })
    .optional(),
  CLOUDINARY_API_KEY: optionalString(),
  CLOUDINARY_API_SECRET: optionalString(),

  RATE_LIMIT_WINDOW_MINUTES: positiveInteger(15),
  RATE_LIMIT_LOGIN_PER_ACCOUNT: positiveInteger(5),
  RATE_LIMIT_AUTH_PER_IP: positiveInteger(100),
  RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: positiveInteger(3),
  RATE_LIMIT_CHANGE_PASSWORD_PER_USER: positiveInteger(5),
  RATE_LIMIT_API_PER_IP: positiveInteger(300),
  RATE_LIMIT_UPLOADS_PER_USER: positiveInteger(20),
});

/**
 * Rules that depend on `NODE_ENV` or on several variables (PHASE-1 §7, ADR-0013 §7).
 * Runs only after every variable has a valid format.
 * @param {z.infer<typeof envSchema>} env
 * @returns {string[]} problems, one per variable
 */
function environmentProblems(env) {
  const problems = [];
  const production = env.NODE_ENV === 'production';

  if (production) {
    if (env.CLIENT_ORIGIN === undefined) {
      problems.push('CLIENT_ORIGIN: is required in production');
    } else if (env.CLIENT_ORIGIN.some((origin) => !origin.startsWith('https://'))) {
      problems.push('CLIENT_ORIGIN: must use https in production');
    }
    if (env.APP_BASE_URL === undefined) {
      problems.push('APP_BASE_URL: is required in production');
    } else if (!env.APP_BASE_URL.startsWith('https://')) {
      problems.push('APP_BASE_URL: must use https in production');
    }
    if (!env.COOKIE_SECURE) {
      problems.push('COOKIE_SECURE: false is permitted only in development and test');
    }
    for (const key of [...SMTP_KEYS, ...CLOUDINARY_KEYS]) {
      if (env[key] === undefined) problems.push(`${key}: is required in production`);
    }
  } else {
    const cloudinary = CLOUDINARY_KEYS.filter((key) => env[key] !== undefined);
    if (cloudinary.length > 0 && cloudinary.length < CLOUDINARY_KEYS.length) {
      for (const key of CLOUDINARY_KEYS) {
        if (env[key] === undefined) {
          problems.push(`${key}: is required when any Cloudinary setting is given`);
        }
      }
    }
    // Outside production SMTP is optional (a stream transport is used), but half a
    // configuration is almost certainly a mistake.
    const present = SMTP_KEYS.filter((key) => env[key] !== undefined);
    if (present.length > 0 && present.length < SMTP_KEYS.length) {
      for (const key of SMTP_KEYS) {
        if (env[key] === undefined) {
          problems.push(`${key}: is required when any SMTP setting is given`);
        }
      }
    }
  }

  if (env.NODE_ENV !== 'test' && env.BCRYPT_ROUNDS !== BCRYPT_PRODUCTION_ROUNDS) {
    problems.push(`BCRYPT_ROUNDS: must be ${BCRYPT_PRODUCTION_ROUNDS} unless NODE_ENV is test`);
  }

  return problems;
}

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
 * @typedef {Readonly<{
 *   nodeEnv: 'development'|'test'|'production',
 *   isProduction: boolean,
 *   port: number,
 *   mongodbUri: string,
 *   logLevel: string,
 *   jwtAccessSecret: string,
 *   clientOrigins: readonly string[],
 *   appBaseUrl: string,
 *   cookie: Readonly<{ secure: boolean, sameSite: 'lax'|'strict' }>,
 *   trustProxy: false | number | readonly string[],
 *   bcryptRounds: number,
 *   smtp: Readonly<{ host: string, port: number, user: string, pass: string, from: string }> | null,
 *   cloudinary: Readonly<{ cloudName: string, apiKey: string, apiSecret: string }> | null,
 *   rateLimit: Readonly<{ windowMinutes: number, loginPerAccount: number, authPerIp: number,
 *     emailActionsPerAccount: number, changePasswordPerUser: number, apiPerIp: number }>,
 * }>} AppConfig
 */

/**
 * Validate environment variables and return a frozen config object.
 * Pure: reads only the given source, never `process.env` implicitly.
 *
 * @param {Record<string, string | undefined>} source usually `process.env`
 * @returns {AppConfig}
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
  const problems = environmentProblems(env);
  if (problems.length > 0) throw new EnvValidationError(problems);

  const smtp =
    env.SMTP_HOST === undefined
      ? null
      : Object.freeze({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
          from: env.MAIL_FROM,
        });

  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    mongodbUri: env.MONGODB_URI,
    logLevel: env.LOG_LEVEL,
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    clientOrigins: Object.freeze(env.CLIENT_ORIGIN ?? [DEV_CLIENT_ORIGIN]),
    appBaseUrl: env.APP_BASE_URL ?? DEV_CLIENT_ORIGIN,
    cookie: Object.freeze({ secure: env.COOKIE_SECURE, sameSite: env.COOKIE_SAMESITE }),
    trustProxy: Array.isArray(env.TRUST_PROXY) ? Object.freeze(env.TRUST_PROXY) : env.TRUST_PROXY,
    bcryptRounds: env.BCRYPT_ROUNDS,
    smtp,
    cloudinary:
      env.CLOUDINARY_CLOUD_NAME === undefined
        ? null
        : Object.freeze({
            cloudName: env.CLOUDINARY_CLOUD_NAME,
            apiKey: env.CLOUDINARY_API_KEY,
            apiSecret: env.CLOUDINARY_API_SECRET,
          }),
    rateLimit: Object.freeze({
      windowMinutes: env.RATE_LIMIT_WINDOW_MINUTES,
      loginPerAccount: env.RATE_LIMIT_LOGIN_PER_ACCOUNT,
      authPerIp: env.RATE_LIMIT_AUTH_PER_IP,
      emailActionsPerAccount: env.RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT,
      changePasswordPerUser: env.RATE_LIMIT_CHANGE_PASSWORD_PER_USER,
      apiPerIp: env.RATE_LIMIT_API_PER_IP,
      uploadsPerUser: env.RATE_LIMIT_UPLOADS_PER_USER,
    }),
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
