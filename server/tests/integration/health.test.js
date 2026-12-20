import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { DB_STATUS, HEALTH_STATUS } from '@annmitra/shared';
import { createApp } from '../../src/app.js';
import { connectDB, disconnectDB, isDBConnected } from '../../src/config/db.js';

describe('GET /api/health', () => {
  let replSet;

  beforeAll(async () => {
    // Replica-set mode, matching production (Atlas) so transactions are available later.
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri('annmitra-test'));
  });

  afterAll(async () => {
    await disconnectDB();
    await replSet?.stop();
  });

  it('returns 200 with db "up" when MongoDB is connected', async () => {
    expect(isDBConnected()).toBe(true);

    const res = await request(createApp()).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe(HEALTH_STATUS.OK);
    expect(res.body.db).toBe(DB_STATUS.UP);
    expect(Number.isInteger(res.body.uptimeSeconds)).toBe(true);
    expect(res.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
  });

  it('exposes only status fields (no environment, version or connection details)', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(Object.keys(res.body).sort()).toEqual(['db', 'status', 'timestamp', 'uptimeSeconds']);
    expect(JSON.stringify(res.body)).not.toMatch(/mongodb|127\.0\.0\.1/);
  });

  it('does not send the X-Powered-By header', async () => {
    const res = await request(createApp()).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 503 with db "down" after the connection closes', async () => {
    await disconnectDB();
    try {
      expect(isDBConnected()).toBe(false);
      const res = await request(createApp()).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body.status).toBe(HEALTH_STATUS.DEGRADED);
      expect(res.body.db).toBe(DB_STATUS.DOWN);
    } finally {
      await connectDB(replSet.getUri('annmitra-test'));
    }
  });

  it('returns 404 with a JSON error code for unknown routes', async () => {
    const res = await request(createApp()).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND' } });
  });
});

describe('createApp with an injected DB check', () => {
  it('reports degraded when the check says the database is down', async () => {
    const res = await request(createApp({ isDBConnected: () => false })).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.db).toBe(DB_STATUS.DOWN);
  });
});

describe('connectDB', () => {
  it('rejects when no MongoDB server is reachable', async () => {
    // Port 1 is reserved and nothing listens there.
    await expect(
      connectDB('mongodb://127.0.0.1:1/annmitra', { serverSelectionTimeoutMS: 500 }),
    ).rejects.toThrow();
    expect(isDBConnected()).toBe(false);
    await disconnectDB();
  });
});
