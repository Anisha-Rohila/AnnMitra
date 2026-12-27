/*
 * End-to-end test stack (test infrastructure only, never part of the app):
 * - an in-memory MongoDB replica set;
 * - the real AnnMitra API (server/src/app.js) on E2E_API_PORT, configured for the client
 *   origin of `vite preview`;
 * - an outbox endpoint on E2E_OUTBOX_PORT so tests can read the emails the API "sent";
 * - a seeded admin account;
 * - the donation routes with the same dependencies as `server.js` (real `sharp`, the private
 *   development-disk `donation-photos` store; these tests upload no photo). No food-safety rule is seeded or activated, so posting
 *   stays refused exactly as in the real server.
 */
import { createServer } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../../server/src/app.js';
import { parseEnv } from '../../server/src/config/env.js';
import { connectDB, disconnectDB } from '../../server/src/config/db.js';
import { createLogger } from '../../server/src/config/logger.js';
import { createMemoryMailer } from '../../server/src/config/mailer.js';
import { createMemoryStorage } from '../../server/src/config/storage.js';
import { createBackgroundSender } from '../../server/src/modules/auth/backgroundSend.js';
import { createDonationDependencies } from '../../server/src/modules/donations/donationDependencies.js';
import { seedAdmin } from '../../server/src/scripts/seedAdmin.js';
import { seedPhase5 } from './phase5Fixture.mjs';
import { E2E } from './constants.mjs';

const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1 },
  instanceOpts: [{ launchTimeout: 60_000 }],
});
await connectDB(replSet.getUri('annmitra-e2e'));

const config = parseEnv({
  NODE_ENV: 'test',
  MONGODB_URI: replSet.getUri('annmitra-e2e'),
  JWT_ACCESS_SECRET: 'e2e-only-secret-'.padEnd(48, 'x'),
  CLIENT_ORIGIN: E2E.clientOrigin,
  APP_BASE_URL: E2E.clientOrigin,
  COOKIE_SECURE: 'false',
  BCRYPT_ROUNDS: '4',
  RATE_LIMIT_LOGIN_PER_ACCOUNT: '100',
  RATE_LIMIT_AUTH_PER_IP: '1000',
  RATE_LIMIT_EMAIL_ACTIONS_PER_ACCOUNT: '100',
  RATE_LIMIT_API_PER_IP: '5000',
});
const logger = createLogger({ logLevel: 'warn' });
const mailer = createMemoryMailer();
const donations = createDonationDependencies(config);
const app = createApp({
  config,
  logger,
  emailSender: createBackgroundSender({ mailer, logger }),
  storage: createMemoryStorage(),
  donations,
});
await seedAdmin(E2E.admin, { bcryptRounds: 4 });

const api = app.listen(E2E.apiPort);
const outbox = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(mailer.outbox.map(({ to, subject, text }) => ({ to, subject, text }))));
}).listen(E2E.outboxPort);
// Phase 5 fixture (phase5Fixture.mjs): POST only, test data in the in-memory database.
const fixture = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.end('{}');
    return;
  }
  try {
    res.end(JSON.stringify(await seedPhase5()));
  } catch (error) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: error?.name }));
  }
}).listen(E2E.fixturePort);
process.stdout.write(`E2E stack ready on ${E2E.apiPort}\n`);

const stop = async () => {
  api.close();
  donations.photoSlots.close();
  outbox.close();
  fixture.close();
  await disconnectDB();
  await replSet.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
