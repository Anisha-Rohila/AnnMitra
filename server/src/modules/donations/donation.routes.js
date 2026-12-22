import express from 'express';
import multer from 'multer';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  ROLES,
  VALIDATION_CODES,
  cancelDonationSchema,
} from '@annmitra/shared';
import { authorize, requireVerifiedEmail } from '../../middlewares/authorize.js';
import { AppError } from '../../utils/AppError.js';
import { parseOrThrow } from '../foodSafety/validation.js';
import { donationToJSON, parseIdempotencyKey } from './donation.domain.js';
import { PHOTO_LIMITS } from './photoValidation.js';

/*
 * Donation routes (PHASE-4 §6). **Not mounted in `app.js`:** integration patch 2 mounts them
 * (owner approval pending; PHASE-4-PLAN §20). Tests mount them through
 * `createApp({ mountApiV1 })`.
 *
 * | Route                                  | Roles                         | Success            |
 * | -------------------------------------- | ----------------------------- | ------------------ |
 * | POST /donations                        | donor, verified email         | 201 (200 replayed) |
 * | GET  /donations/mine?status=&page=     | donor                         | 200 page of 20     |
 * | GET  /donations/:id                    | owner donor or admin          | 200                |
 * | POST /donations/:id/cancel             | owner donor, verified email   | 200                |
 * | GET  /donations/:id/photos/:photoId    | owner donor or admin          | 200 image          |
 *
 * Mounting must also put `limiters.uploads` in front of `POST /donations` (passed in as
 * `uploadLimiter`).
 */

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: PHOTO_LIMITS.maxBytes,
    files: PHOTO_LIMITS.maxFiles,
    fields: 1,
    fieldSize: 16 * 1024,
    parts: PHOTO_LIMITS.maxFiles + 1,
  },
}).array('photos', PHOTO_LIMITS.maxFiles);

/** Multer errors → documented codes (PHASE-4-PLAN §7.4); the Phase 3 mapping is unchanged. */
const MULTER_CODES = Object.freeze({
  LIMIT_FILE_SIZE: [400, API_ERROR_CODES.FILE_TOO_LARGE],
  LIMIT_FILE_COUNT: [400, 'PHOTO_LIMIT'],
  LIMIT_UNEXPECTED_FILE: [400, 'PHOTO_LIMIT'],
});

function parsePhotos(req, res, next) {
  if (!req.is('multipart/form-data')) {
    next(new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR));
    return;
  }
  upload(req, res, (error) => {
    if (error) {
      const [status, code] = MULTER_CODES[error.code] ?? [400, AUTH_ERROR_CODES.VALIDATION_ERROR];
      next(new AppError(status, code));
      return;
    }
    const extra = Object.keys(req.body ?? {}).filter((key) => key !== 'data');
    if (extra.length > 0 || typeof req.body?.data !== 'string') {
      next(
        new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
          details: [{ path: extra[0] ?? 'data', code: VALIDATION_CODES.INVALID_TYPE }],
        }),
      );
      return;
    }
    try {
      req.donationData = JSON.parse(req.body.data);
    } catch {
      next(
        new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
          details: [{ path: 'data', code: VALIDATION_CODES.INVALID_TYPE }],
        }),
      );
      return;
    }
    next();
  });
}

/**
 * @param {{ authenticate: import('express').RequestHandler,
 *   donations: ReturnType<typeof import('./donation.service.js').createDonationService>,
 *   uploadLimiter?: import('express').RequestHandler,
 *   now?: () => Date }} deps
 */
export function createDonationRouter({
  authenticate,
  donations,
  uploadLimiter = (req, res, next) => next(),
  now = () => new Date(),
}) {
  const router = express.Router();
  router.use(authenticate);
  const send = (res, status, body) => res.status(status).json({ ...body, serverTime: now() });

  router.post(
    '/',
    authorize(ROLES.DONOR),
    requireVerifiedEmail,
    uploadLimiter,
    (req, res, next) => {
      const key = parseIdempotencyKey(req.get('Idempotency-Key'));
      if (key === undefined) {
        next(
          new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
            details: [{ path: 'Idempotency-Key', code: VALIDATION_CODES.INVALID_TYPE }],
          }),
        );
        return;
      }
      req.idempotencyKey = key;
      next();
    },
    parsePhotos,
    async (req, res) => {
      const { donation, replayed } = await donations.create({
        userId: req.auth.userId,
        data: req.donationData,
        photos: req.files ?? [],
        idempotencyKey: req.idempotencyKey,
        ip: req.ip,
      });
      send(res, replayed ? 200 : 201, { donation: donationToJSON(donation), replayed });
    },
  );

  router.get('/mine', authorize(ROLES.DONOR), async (req, res) => {
    const page = await donations.listMine({ userId: req.auth.userId, query: req.query });
    send(res, 200, { ...page, items: page.items.map(donationToJSON) });
  });

  router.get('/:id', authorize(ROLES.DONOR, ROLES.ADMIN), async (req, res) => {
    const donation = await donations.get({ id: req.params.id, auth: req.auth });
    send(res, 200, { donation: donationToJSON(donation) });
  });

  router.post('/:id/cancel', authorize(ROLES.DONOR), requireVerifiedEmail, async (req, res) => {
    const { reason } = parseOrThrow(cancelDonationSchema, req.body ?? {});
    const donation = await donations.cancel({
      id: req.params.id,
      auth: req.auth,
      reason,
      ip: req.ip,
    });
    send(res, 200, { donation: donationToJSON(donation) });
  });

  router.get('/:id/photos/:photoId', authorize(ROLES.DONOR, ROLES.ADMIN), async (req, res) => {
    const { buffer, mimeType } = await donations.getPhoto({
      id: req.params.id,
      photoId: req.params.photoId,
      auth: req.auth,
    });
    res.set({
      'Content-Type': mimeType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    });
    res.send(buffer);
  });

  return router;
}
