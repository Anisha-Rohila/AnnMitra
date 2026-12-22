import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  DEFAULT_LOCALE,
  ROLES,
  emailSchema,
  newPasswordSchema,
  phoneSchema,
  registerSchema,
} from '@annmitra/shared';
import { EnvValidationError, loadEnvFile, parseEnv } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { User } from '../modules/users/user.model.js';
import { ADMIN_SEED_LOCK_ID, AdminSeedLock } from '../modules/users/adminSeedLock.model.js';
import { hashPassword } from '../modules/auth/password.js';
import { recordAudit } from '../modules/audit/audit.service.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
  AUDIT_SYSTEM_IP,
} from '../modules/audit/audit.constants.js';

/*
 * `npm run seed:admin -w server` (PHASE-1 milestone 1.10; REQUIREMENTS §1: admin exists
 * only through this script, never through signup).
 *
 * Inputs: SEED_ADMIN_NAME, SEED_ADMIN_EMAIL, SEED_ADMIN_PHONE and SEED_ADMIN_PASSWORD.
 * SEED_ADMIN_PHONE is mandatory: `User.phone` is required for every role, and the script
 * never invents one (PHASE-1 §7). When SEED_ADMIN_PASSWORD is absent the script asks for it
 * on the terminal with hidden input. The password is never logged or printed.
 */

/** Outcomes of `seedAdmin`. */
export const SEED_ADMIN_STATUS = Object.freeze({
  CREATED: 'created',
  ALREADY_EXISTS: 'already_exists',
});

/** A refusal with a fixed reason code and the input fields at fault (no values). */
export class SeedAdminError extends Error {
  /**
   * @param {'INVALID_INPUT' | 'EMAIL_IN_USE' | 'PASSWORD_REQUIRED'} reason
   * @param {string[]} [fields]
   */
  constructor(reason, fields = []) {
    const messages = {
      EMAIL_IN_USE:
        'SEED_ADMIN_EMAIL belongs to an existing non-admin account; nothing was changed.',
      PASSWORD_REQUIRED:
        'SEED_ADMIN_PASSWORD is not set and there is no terminal to ask for it; nothing was changed.',
    };
    super(messages[reason] ?? `Invalid seed input: ${fields.join(', ')}. Nothing was changed.`);
    this.name = 'SeedAdminError';
    this.reason = reason;
    this.fields = fields;
  }
}

const FIELD_TO_VARIABLE = {
  name: 'SEED_ADMIN_NAME',
  email: 'SEED_ADMIN_EMAIL',
  phone: 'SEED_ADMIN_PHONE',
  password: 'SEED_ADMIN_PASSWORD',
};

const seedInputSchema = z.object({
  name: registerSchema.shape.name,
  email: emailSchema,
  phone: phoneSchema,
  // The same policy as signup and reset: 8 characters to 72 UTF-8 bytes (D5).
  password: newPasswordSchema,
});

/** Attempts when a concurrent seed wins the lock document's creation (duplicate key). */
const LOCK_ATTEMPTS = 3;

/** @param {unknown} error */
function isLockDuplicate(error) {
  return error?.code === 11000 && error?.keyValue?._id === ADMIN_SEED_LOCK_ID;
}

/**
 * Create the first admin, idempotently and safely under concurrency (needs an open
 * Mongoose connection to a replica set).
 * - Any existing admin: nothing changes (`already_exists`).
 * - The email belongs to a non-admin: refused (`EMAIL_IN_USE`); the account is not promoted.
 * - Otherwise: one transaction writes the seed lock (see adminSeedLock.model.js), creates an
 *   email-verified admin and audits `admin.seeded` with `ip: 'system'`.
 *
 * The checks run inside the transaction, after the lock write. Concurrent seeds conflict
 * on the lock, so exactly one creates an admin; the others are retried and return
 * `already_exists`.
 *
 * @param {{ name?: string, email?: string, phone?: string, password?: string }} input
 * @param {{ bcryptRounds: number }} options
 * @returns {Promise<{ status: string, userId?: string }>}
 * @throws {SeedAdminError}
 */
export async function seedAdmin(input, { bcryptRounds }) {
  const parsed = seedInputSchema.safeParse(input);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new SeedAdminError(
      'INVALID_INPUT',
      fields.map((field) => FIELD_TO_VARIABLE[field] ?? field),
    );
  }
  const { name, email, phone, password } = parsed.data;

  // Cheap early exit; the authoritative check is repeated inside the transaction.
  if (await User.exists({ role: ROLES.ADMIN })) {
    return { status: SEED_ADMIN_STATUS.ALREADY_EXISTS };
  }
  // Collections cannot be created reliably inside concurrent transactions.
  await Promise.all([AdminSeedLock.init(), User.init()]);
  // bcrypt is slow: hash outside the transaction so the lock is held briefly.
  const passwordHash = await hashPassword(password, bcryptRounds);

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await createAdminOnce({ name, email, phone, passwordHash });
    } catch (error) {
      if (isLockDuplicate(error) && attempt < LOCK_ATTEMPTS) continue;
      // The email was taken by a concurrent signup between the check and the insert.
      if (error?.code === 11000 && error?.keyValue?.email !== undefined) {
        throw new SeedAdminError('EMAIL_IN_USE');
      }
      throw error;
    }
  }
}

/** One locked attempt. @returns {Promise<{ status: string, userId?: string }>} */
async function createAdminOnce({ name, email, phone, passwordHash }) {
  /** @type {{ status: string, userId?: string } | undefined} */
  let result;
  let emailInUse = false;
  await mongoose.connection.transaction(async (dbSession) => {
    result = undefined;
    emailInUse = false;
    const now = new Date();
    // Taking the lock first means every concurrent seed writes the same document.
    await AdminSeedLock.updateOne(
      { _id: ADMIN_SEED_LOCK_ID },
      { $set: { lastSeededAt: now } },
      { upsert: true, session: dbSession },
    );
    if (await User.exists({ role: ROLES.ADMIN }).session(dbSession)) {
      result = { status: SEED_ADMIN_STATUS.ALREADY_EXISTS };
      return;
    }
    if (await User.exists({ email }).session(dbSession)) {
      emailInUse = true;
      return;
    }
    const [admin] = await User.create(
      [
        {
          name,
          email,
          phone,
          passwordHash,
          role: ROLES.ADMIN,
          language: DEFAULT_LOCALE,
          isEmailVerified: true,
        },
      ],
      { session: dbSession },
    );
    await recordAudit(
      {
        action: AUDIT_ACTIONS.ADMIN_SEEDED,
        entity: AUDIT_ENTITIES.USER,
        entityId: admin._id,
        ip: AUDIT_SYSTEM_IP,
      },
      { session: dbSession },
    );
    result = { status: SEED_ADMIN_STATUS.CREATED, userId: String(admin._id) };
  });
  if (emailInUse) throw new SeedAdminError('EMAIL_IN_USE');
  return result;
}

/**
 * Ask for a password on the terminal without echoing it.
 * @param {string} question
 * @param {{ input?: NodeJS.ReadStream, output?: NodeJS.WriteStream }} [streams]
 */
export function promptHidden(question, { input = process.stdin, output = process.stdout } = {}) {
  if (!input.isTTY) return Promise.reject(new SeedAdminError('PASSWORD_REQUIRED'));
  return new Promise((resolve) => {
    const rl = createInterface({ input, output, terminal: true });
    let muted = false;
    // Echo nothing while the password is typed.
    rl._writeToOutput = (text) => {
      if (!muted) output.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      output.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

/**
 * The command-line program. Reads the environment, asks for the password if needed,
 * connects, seeds and prints a value-free summary: never the password, the email or the
 * phone, and for unexpected errors only the error name.
 *
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   loadEnv?: () => void,
 *   stdin?: NodeJS.ReadStream,
 *   stdout?: NodeJS.WriteStream,
 *   stderr?: NodeJS.WriteStream,
 * }} [io] injectable for tests
 * @returns {Promise<number>} the exit code: 0 when created or already present, 1 otherwise
 */
export async function runSeedAdminCli({
  env = process.env,
  loadEnv = loadEnvFile,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const say = (stream, text) => stream.write(`${text}\n`);
  loadEnv();

  let config;
  try {
    config = parseEnv(env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      say(stderr, error.message);
      return 1;
    }
    throw error;
  }

  let connected = false;
  try {
    const password =
      env.SEED_ADMIN_PASSWORD ||
      (await promptHidden('Admin password (hidden): ', { input: stdin, output: stdout }));
    await connectDB(config.mongodbUri);
    connected = true;
    const result = await seedAdmin(
      {
        name: env.SEED_ADMIN_NAME,
        email: env.SEED_ADMIN_EMAIL,
        phone: env.SEED_ADMIN_PHONE,
        password,
      },
      { bcryptRounds: config.bcryptRounds },
    );
    say(
      stdout,
      result.status === SEED_ADMIN_STATUS.CREATED
        ? 'Admin account created.'
        : 'An admin account already exists; nothing was changed.',
    );
    return 0;
  } catch (error) {
    say(
      stderr,
      error instanceof SeedAdminError ? error.message : `Seeding failed: ${error?.name ?? 'Error'}`,
    );
    return 1;
  } finally {
    if (connected) await disconnectDB();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSeedAdminCli().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`Seeding failed: ${error?.name ?? 'Error'}\n`);
      process.exitCode = 1;
    },
  );
}
