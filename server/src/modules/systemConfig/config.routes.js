import express from 'express';
import { publicSettings } from './systemConfig.service.js';

/** `/api/v1/config` (PHASE-3 §5): settings the signed-out client needs. */
export function createConfigRouter() {
  const router = express.Router();
  router.get('/public', async (req, res) => {
    res
      .status(200)
      .set('Cache-Control', 'no-cache')
      .json(await publicSettings());
  });
  return router;
}
