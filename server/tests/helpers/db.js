import mongoose from 'mongoose';
import { inject } from 'vitest';
import { connectDB, disconnectDB } from '../../src/config/db.js';

/**
 * Connect Mongoose to a database of its own on the shared in-memory replica set started by
 * `tests/globalSetup.js` (replica-set mode, as in production, so transactions work).
 * Returns a `stop` function for `afterAll` that drops the database and disconnects.
 * @param {string} dbName unique per test file, so files running in parallel never share data
 */
export async function startTestDatabase(dbName) {
  await connectDB(testDatabaseUri(dbName));
  return async function stop() {
    await mongoose.connection.dropDatabase();
    await disconnectDB();
  };
}

/**
 * The connection string of a test database on the shared replica set (for child processes).
 * @param {string} dbName
 */
export function testDatabaseUri(dbName) {
  const uri = new URL(inject('mongoReplSetUri'));
  uri.pathname = `/${dbName}`;
  return uri.toString();
}

/** Delete every document in every collection, keeping indexes. */
export async function clearDatabase() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}
