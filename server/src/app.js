import express from 'express';
import { DB_STATUS, HEALTH_STATUS } from '@annmitra/shared';
import { isDBConnected } from './config/db.js';

/**
 * Build the Express application without starting a listener, so tests can
 * exercise it through Supertest.
 *
 * @param {{ isDBConnected?: () => boolean }} [deps] injectable for tests
 */
export function createApp({ isDBConnected: dbCheck = isDBConnected } = {}) {
  const app = express();
  app.disable('x-powered-by');

  /**
   * Liveness + readiness. 200 when the database connection is open, 503 otherwise,
   * so a load balancer stops routing traffic to an instance that cannot reach MongoDB.
   */
  app.get('/api/health', (req, res) => {
    const dbUp = dbCheck();
    res
      .status(dbUp ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json({
        status: dbUp ? HEALTH_STATUS.OK : HEALTH_STATUS.DEGRADED,
        db: dbUp ? DB_STATUS.UP : DB_STATUS.DOWN,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
  });

  // Unknown routes: JSON error code (the client translates codes; see ARCHITECTURE §7).
  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND' } });
  });

  return app;
}
