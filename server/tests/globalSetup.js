import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * One in-memory MongoDB replica set shared by every integration test file that uses
 * `startTestDatabase` (each file gets its own database on it).
 *
 * Why shared: every replica-set member pre-allocates journal files (about 100 MB). One
 * instance per test file, started in parallel, could push free disk space below MongoDB's
 * index-build minimum (`indexBuildMinAvailableDiskSpaceMB`, 500 MB), so `Model.init()`
 * failed intermittently with "available disk space ... is less than required minimum".
 * One shared instance uses a fraction of the disk and starts once.
 *
 * `health.test.js` (Phase 0, kept unmodified) still starts its own instance, because it
 * closes and reopens its connection.
 *
 * @param {import('vitest/node').TestProject} project
 */
export default async function setup(project) {
  // The 10 s default launch timeout is too short on a cold Windows start (antivirus scans
  // the mongod binary), which failed one run with "Instance failed to start within 10000ms".
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  project.provide('mongoReplSetUri', replSet.getUri());
  return async function teardown() {
    await replSet.stop();
  };
}
