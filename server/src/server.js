import { EnvValidationError, loadEnvFile, parseEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { createMailer } from './config/mailer.js';
import { createStorage } from './config/storage.js';
import { createDonationDependencies } from './modules/donations/donationDependencies.js';
import { createBackgroundSender } from './modules/auth/backgroundSend.js';
import { closeGracefully, EMAIL_DRAIN_TIMEOUT_MS } from './utils/shutdown.js';

async function main() {
  loadEnvFile();

  let config;
  try {
    config = parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      // Logger is not configured yet; the message names variables only, never values.
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config);

  try {
    await connectDB(config.mongodbUri);
    logger.info('Connected to MongoDB');
  } catch (error) {
    logger.fatal(
      { err: { name: error.name, message: error.message } },
      'MongoDB connection failed',
    );
    process.exit(1);
  }

  const emailSender = createBackgroundSender({ mailer: createMailer(config, logger), logger });
  const donations = createDonationDependencies(config);
  const app = createApp({
    config,
    logger,
    emailSender,
    storage: createStorage(config),
    donations,
  });
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, nodeEnv: config.nodeEnv }, 'API server listening');
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    // Refuse new and waiting photo posts with 503 now; running ones stop at their next photo (C1).
    donations.photoSlots.close();
    // Stop accepting connections, wait for pending emails, then close the database.
    closeGracefully({
      closeServer: () => new Promise((resolve) => server.close(() => resolve())),
      emailSender,
      disconnectDB,
      logger,
      drainTimeoutMs: EMAIL_DRAIN_TIMEOUT_MS,
    }).then(({ dbClosed }) => process.exit(dbClosed ? 0 : 1));
    // Force exit if open connections keep the server from closing.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
