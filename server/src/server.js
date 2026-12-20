import { EnvValidationError, loadEnvFile, parseEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';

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

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, nodeEnv: config.nodeEnv }, 'API server listening');
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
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
