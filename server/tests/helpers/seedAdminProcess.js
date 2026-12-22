/*
 * A separate Node process that seeds an admin, for the cross-process concurrency tests in
 * tests/integration/seedAdmin.processes.test.js. Never imported by application code.
 *
 * Environment:
 * - SEED_WORKER_MODE: `core` connects first, waits for SEED_WORKER_START_AT, then calls
 *   `seedAdmin` (tight overlap between processes); `cli` waits, then runs the whole
 *   command-line program (`runSeedAdminCli`) with this process's environment.
 * - SEED_WORKER_START_AT: epoch milliseconds at which every worker starts seeding.
 * - MONGODB_URI, BCRYPT_ROUNDS and SEED_ADMIN_*: as for the real script.
 *
 * `core` prints one JSON line with the result; both modes exit 0 on success.
 */
import { connectDB, disconnectDB } from '../../src/config/db.js';
import { runSeedAdminCli, seedAdmin } from '../../src/scripts/seedAdmin.js';

const env = process.env;
const waitUntil = (time) => new Promise((resolve) => setTimeout(resolve, time - Date.now()));

async function core() {
  await connectDB(env.MONGODB_URI);
  try {
    await waitUntil(Number(env.SEED_WORKER_START_AT));
    const result = await seedAdmin(
      {
        name: env.SEED_ADMIN_NAME,
        email: env.SEED_ADMIN_EMAIL,
        phone: env.SEED_ADMIN_PHONE,
        password: env.SEED_ADMIN_PASSWORD,
      },
      { bcryptRounds: Number(env.BCRYPT_ROUNDS) },
    );
    process.stdout.write(`${JSON.stringify({ status: result.status })}\n`);
    return 0;
  } finally {
    await disconnectDB();
  }
}

async function cli() {
  await waitUntil(Number(env.SEED_WORKER_START_AT));
  // The test passes the whole environment; never read a developer's .env file.
  return runSeedAdminCli({ env, loadEnv: () => {} });
}

(env.SEED_WORKER_MODE === 'cli' ? cli() : core()).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`worker failed: ${error?.name}\n`);
    process.exitCode = 2;
  },
);
