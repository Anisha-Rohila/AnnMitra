import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { EnvValidationError, loadEnvFile, parseEnv } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { recordAudit } from '../modules/audit/audit.service.js';
import { createFoodSafetyRuleService } from '../modules/foodSafety/foodSafety.service.js';
import { getSetting } from '../modules/systemConfig/systemConfig.service.js';
import { Donation } from '../modules/donations/donation.model.js';
import { USE_BY_CUTOFF, expiryFilter } from '../modules/donations/donation.domain.js';
import { createExpireOne } from '../modules/donations/expireOne.js';
import { createExpiryRunner } from '../modules/donations/expiryRunner.js';
import { createAllocator } from '../modules/offers/allocator.js';
import {
  TIMEOUT_OUTCOME,
  createAllocationPass,
  createOfferTimeout,
} from '../modules/offers/offerTimeout.js';

/*
 * `npm run allocation:run -w server -- <task> [--limit N]` (ADR-0016 §5.7, §14).
 *
 * A **manual, one-shot** command for development and test data. It runs one pass of the
 * existing functions and exits; it never loops, sleeps, schedules or registers anything, and
 * nothing in the application calls it. Scheduling any of this needs separate owner
 * authorisation (ADR-0016 §12 item 8).
 *
 * Tasks (one is required; there is no default):
 * - `timeouts`: time out open offers past `expiresAt` (`offer.expired`).
 * - `allocate`: time out due offers, then one allocation step per due listed donation
 *               (re-check first; fail closed). Timeouts first, or a lapsed offer still blocks.
 * - `expire`:   expire donations past `safeUntil` (`donation.expired`).
 * - `all`:      `allocate` (which includes timeouts), then `expire`.
 *
 * Every write goes through the same transactional functions the tests cover, with the same
 * safety re-check and system audit entries. It opens no posting path and activates no rule.
 * **Refused when NODE_ENV=production**: running these against real data needs the owner's
 * scheduling decision first.
 */

export const MANUAL_TASKS = Object.freeze(['timeouts', 'allocate', 'expire', 'all']);
const MAX_LIMIT = 1000;

/** Parse `<task> [--limit N]`. Returns `{ task, limit }` or `{ error }`. */
export function parseManualArgs(argv) {
  const [task, ...rest] = argv;
  if (!MANUAL_TASKS.includes(task)) {
    return { error: `Choose a task: ${MANUAL_TASKS.join(' | ')}. Nothing was run.` };
  }
  let limit = 100;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--limit') {
      limit = Number(rest[i + 1]);
      i += 1;
    } else {
      return { error: `Unknown argument: ${rest[i]}. Nothing was run.` };
    }
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: `--limit must be an integer from 1 to ${MAX_LIMIT}. Nothing was run.` };
  }
  return { task, limit };
}

/**
 * Run one manual pass against the connected database (exported for tests).
 * @param {{ task: string, limit: number, logger?: { info: Function, error: Function },
 *   now?: () => Date }} options
 */
export async function runManualPass({ task, limit, logger = console, now = () => new Date() }) {
  const audit = recordAudit;
  const rules = createFoodSafetyRuleService({ audit });
  const allocator = createAllocator({
    audit,
    activeRules: () => rules.activeRules(),
    getSetting,
    useByCutoff: USE_BY_CUTOFF,
    now,
  });
  const offerTimeout = createOfferTimeout({
    audit,
    activeRules: () => rules.activeRules(),
    useByCutoff: USE_BY_CUTOFF,
    now,
  });
  const result = {};

  if (task === 'timeouts') {
    let expired = 0;
    let reviewRequired = 0;
    for (const { _id } of await offerTimeout.findDueOffers(limit)) {
      const outcome = await offerTimeout.expireOffer(_id);
      if (outcome === TIMEOUT_OUTCOME.EXPIRED) expired += 1;
      if (outcome === TIMEOUT_OUTCOME.REVIEW_REQUIRED) reviewRequired += 1;
    }
    result.timeouts = { offersExpired: expired, reviewRequired };
  }
  if (task === 'allocate' || task === 'all') {
    result.allocation = await createAllocationPass({
      allocator,
      offerTimeout,
      logger,
      batchLimit: limit,
    })();
  }
  if (task === 'expire' || task === 'all') {
    const expireOne = createExpireOne({ audit });
    const findDue = (at, max) => {
      const filter = expiryFilter(at);
      return Donation.find(
        { status: mongoose.trusted(filter.status), safeUntil: mongoose.trusted(filter.safeUntil) },
        { _id: 1 },
      )
        .sort({ safeUntil: 1 })
        .limit(max)
        .lean();
    };
    let summary;
    await createExpiryRunner({
      findDue,
      expireOne,
      now,
      batchLimit: limit,
      logger,
      onRun: (s) => {
        summary = s;
      },
    }).runOnce();
    result.expiry = summary;
  }
  return result;
}

/**
 * The command-line program. Prints a value-free JSON summary (counts only).
 * @returns {Promise<number>} exit code
 */
export async function runAllocationCli({
  argv = process.argv.slice(2),
  env = process.env,
  loadEnv = loadEnvFile,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const say = (stream, text) => stream.write(`${text}\n`);
  const args = parseManualArgs(argv);
  if (args.error) {
    say(stderr, args.error);
    return 1;
  }
  loadEnv();
  // Checked before anything else reads the environment or connects.
  if (env.NODE_ENV === 'production') {
    say(
      stderr,
      'Refused: NODE_ENV=production. Running allocation or expiry on real data needs the ' +
        "owner's scheduling authorisation (ADR-0016 §12 item 8). Nothing was run.",
    );
    return 1;
  }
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
    await connectDB(config.mongodbUri);
    connected = true;
    const quiet = { info() {}, error: (fields) => say(stderr, JSON.stringify(fields)) };
    say(stdout, JSON.stringify(await runManualPass({ ...args, logger: quiet })));
    return 0;
  } catch (error) {
    say(stderr, `Manual pass failed: ${error?.name ?? 'Error'}.`);
    return 1;
  } finally {
    if (connected) await disconnectDB();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAllocationCli().then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
