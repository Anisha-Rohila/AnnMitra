import mongoose from 'mongoose';

// Strip query operators (e.g. `$ne`) from user-supplied filter objects.
mongoose.set('sanitizeFilter', true);
// Silently drop unknown fields in query filters instead of matching on them.
mongoose.set('strictQuery', true);

/**
 * Connect Mongoose to MongoDB.
 * @param {string} uri MongoDB connection string
 * @param {{ serverSelectionTimeoutMS?: number }} [options]
 * @returns {Promise<typeof mongoose>}
 */
export async function connectDB(uri, { serverSelectionTimeoutMS = 10_000 } = {}) {
  return mongoose.connect(uri, { serverSelectionTimeoutMS });
}

/** Close the Mongoose connection (no-op if already closed). */
export async function disconnectDB() {
  await mongoose.disconnect();
}

/** @returns {boolean} true only when the connection is fully open. */
export function isDBConnected() {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}
