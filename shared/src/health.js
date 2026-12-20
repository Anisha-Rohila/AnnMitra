/**
 * Overall service status reported by `GET /api/health`.
 * @readonly
 */
export const HEALTH_STATUS = Object.freeze({
  OK: 'ok',
  DEGRADED: 'degraded',
});

/**
 * Database connection status reported by `GET /api/health`.
 * @readonly
 */
export const DB_STATUS = Object.freeze({
  UP: 'up',
  DOWN: 'down',
});
