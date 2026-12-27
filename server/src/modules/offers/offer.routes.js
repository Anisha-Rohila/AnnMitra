import express from 'express';
import { ROLES, acceptOfferSchema } from '@annmitra/shared';
import { authorize, requireVerifiedEmail } from '../../middlewares/authorize.js';
import { parseOrThrow } from '../foodSafety/validation.js';

/*
 * Phase 5 routes (ADR-0016). Clients poll every 15 seconds (decision 7); there is no Socket.IO.
 *
 * | Route                                         | Roles                     | Success |
 * | --------------------------------------------- | ------------------------- | ------- |
 * | GET  /offers/mine                             | ngo                       | 200     |
 * | GET  /offers/:id                              | ngo (own offer)           | 200     |
 * | POST /offers/:id/accept                       | ngo, verified email       | 200     |
 * | POST /offers/:id/decline                      | ngo, verified email       | 200     |
 * | GET  /notifications                           | any signed-in user        | 200     |
 * | POST /notifications/:id/read                  | owner                     | 200     |
 * | GET  /admin/allocation/donations?status=      | admin                     | 200     |
 * | GET  /admin/allocation/donations/:id          | admin (scores, P9)        | 200     |
 * | GET  /admin/allocation/quality-concerns       | admin                     | 200     |
 * | POST /admin/donations/:id/relist              | admin                     | 200     |
 *
 * Accept: 409 `OFFER_STATE_CONFLICT` / `DONATION_STATE_CONFLICT`; 422 `SAFETY_RECHECK_FAILED`
 * after the donation was moved to `review_required` in the same request.
 */

/** @param {{ authenticate: import('express').RequestHandler, offers: ReturnType<typeof import('./offer.service.js').createOfferService> }} deps */
export function createOfferRouter({ authenticate, offers }) {
  const router = express.Router();
  router.use(authenticate, authorize(ROLES.NGO));

  router.get('/mine', async (req, res) => {
    res.json({ offers: await offers.listMine({ auth: req.auth }) });
  });
  router.get('/:id', async (req, res) => {
    res.json({ offer: await offers.getMine({ id: req.params.id, auth: req.auth }) });
  });
  router.post('/:id/accept', requireVerifiedEmail, async (req, res) => {
    parseOrThrow(acceptOfferSchema, req.body ?? {});
    res.json({ offer: await offers.accept({ id: req.params.id, auth: req.auth, ip: req.ip }) });
  });
  router.post('/:id/decline', requireVerifiedEmail, async (req, res) => {
    res.json({
      offer: await offers.decline({
        id: req.params.id,
        auth: req.auth,
        ip: req.ip,
        body: req.body,
      }),
    });
  });
  return router;
}

/** @param {{ authenticate: import('express').RequestHandler, offers: object }} deps */
export function createNotificationRouter({ authenticate, offers }) {
  const router = express.Router();
  router.use(authenticate);
  router.get('/', async (req, res) => {
    res.json({ notifications: await offers.notifications({ auth: req.auth }) });
  });
  router.post('/:id/read', async (req, res) => {
    res.json({ notification: await offers.markRead({ id: req.params.id, auth: req.auth }) });
  });
  return router;
}

/**
 * Admin allocation routes, mounted at `/admin` before the Phase 3 admin router. The guards are
 * per route, so other `/admin` requests are not authenticated twice.
 * @param {{ authenticate: import('express').RequestHandler, offers: object }} deps
 */
export function createAdminAllocationRouter({ authenticate, offers }) {
  const router = express.Router();
  const admin = [authenticate, authorize(ROLES.ADMIN)];
  router.get('/allocation/donations', admin, async (req, res) => {
    res.json({ donations: await offers.adminList({ status: req.query.status }) });
  });
  router.get('/allocation/donations/:id', admin, async (req, res) => {
    res.json(await offers.adminDetail({ id: req.params.id }));
  });
  router.get('/allocation/quality-concerns', admin, async (req, res) => {
    res.json({ offers: await offers.qualityConcerns() });
  });
  router.post('/donations/:id/relist', admin, async (req, res) => {
    res.json({
      donation: await offers.relist({
        id: req.params.id,
        auth: req.auth,
        ip: req.ip,
        body: req.body,
      }),
    });
  });
  return router;
}
