import express from 'express';
import multer from 'multer';
import {
  API_ERROR_CODES,
  AUTH_ERROR_CODES,
  DONATION_LIMITS,
  DONATION_VALIDATION_CODES,
  ROLES,
  VALIDATION_CODES,
  cancelDonationSchema,
} from '@annmitra/shared';
import { authorize, requireVerifiedEmail } from '../../middlewares/authorize.js';
import { AppError } from '../../utils/AppError.js';
import { parseOrThrow } from '../foodSafety/validation.js';
import { donationToJSON, parseIdempotencyKey } from './donation.domain.js';
import { PhotoSlotsBusyError } from './photoSlots.js';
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
    // Fits the largest listing the shared schema accepts (DONATION_LIMITS.dataMaxBytes).
    fieldSize: DONATION_LIMITS.dataMaxBytes,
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
    if (error?.code === 'LIMIT_FIELD_VALUE') {
      // Only `data` can be this long (`fields: 1`): name it, so the donor knows what to shorten.
      next(
        new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
          details: [{ path: 'data', code: DONATION_VALIDATION_CODES.DATA_TOO_LARGE }],
        }),
      );
      return;
    }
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
 * Admit a post before multer reads its body (C1), or refuse it with 503 and leave the body
 * unread. The place is freed once both have happened: the response is over (sent, or the
 * connection closed) and the post's work is over (the handler finished, or an error ended the
 * request). Until both, the post may still hold uploaded photos in memory: multer may still be
 * reading them, or the handler may not have started yet, even if the client has gone.
 * `req.endAdmission` marks the work as over; the route calls it from the handler and from
 * `endAdmissionOnError`. The place is freed once only (`tryEnter`'s `leave` is idempotent).
 *
 * A client can leave before this step runs, e.g. while `authenticate` awaits the database. Its
 * response's `close` has then already fired and never fires again, so a place taken for it would
 * never be freed (and multer would wait forever on the closed request). Such a post takes no
 * place: it is refused like a busy one. `res.writableEnded` is no sign of this (it stays false),
 * so the request, its socket and the response's own close state are checked. Nothing can close
 * between this check and the listeners below: this step, `parsePhotos` and multer attach them in
 * the same turn, and `close` is only ever emitted on a later one.
 *
 * The place is counted for `req.auth.userId`, so this must run after `authenticate`; without it
 * `tryEnter` throws and the post fails as a server error, never admitted uncounted. A donor who
 * already has `maxPendingPerUser` posts in progress is refused with 429 `RATE_LIMITED` (their
 * own posts are the cause); a full server or shutdown is still 503 `STORAGE_UNAVAILABLE`.
 * @param {ReturnType<typeof import('./photoSlots.js').createPhotoSlots>} photoSlots
 * @param {{ warn: Function }} [logger]
 * @returns {import('express').RequestHandler}
 */
export function admitPost(photoSlots, logger = { warn() {} }) {
  return (req, res, next) => {
    if (res.closed || req.destroyed || !req.socket || req.socket.destroyed) {
      next(new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE));
      return;
    }
    let leave;
    try {
      leave = photoSlots.tryEnter(req.auth?.userId);
    } catch (error) {
      if (error instanceof PhotoSlotsBusyError && error.reason === 'too_many_posts_for_user') {
        // No user or request details: only that the per-donor limit refused a post.
        logger.warn(
          { event: 'donation_upload_per_user_limit' },
          'Donation photo post refused: the donor already has posts in progress',
        );
        // At most this long, the upload deadline, before one of the donor's places is freed;
        // usually sooner (PHASE-4 §6).
        res.set('Retry-After', String(UPLOAD_DEADLINE_MS / 1000));
        next(new AppError(429, AUTH_ERROR_CODES.RATE_LIMITED));
        return;
      }
      next(
        error instanceof PhotoSlotsBusyError
          ? new AppError(503, API_ERROR_CODES.STORAGE_UNAVAILABLE)
          : error,
      );
      return;
    }
    let responseOver = false;
    let workOver = false;
    const settle = () => {
      if (responseOver && workOver) leave();
    };
    res.once('close', () => {
      responseOver = true;
      settle();
    });
    req.endAdmission = () => {
      workOver = true;
      settle();
    };
    next();
  };
}

/** How long an admitted post may take to upload its body (C1). Processing is not counted. */
export const UPLOAD_DEADLINE_MS = 120_000;

/**
 * Give an admitted post `ms` to finish uploading its body, so a stalled upload cannot hold an
 * admission place for the server's 300 s `requestTimeout`. The clock starts here, after
 * authentication, the upload limiter and admission, and stops once the whole body has arrived;
 * processing and storage are never cut off.
 *
 * On expiry the body stops flowing to multer, the post is answered 400 `UPLOAD_TIMEOUT` with
 * `Connection: close`, and once that answer is written the request is destroyed. Multer, which
 * can no longer finish normally, then sees the request close, drops what it
 * buffered and passes an error on, which `endAdmissionOnError` turns into the end of the post's
 * work; the connection's `close` ends its response, so the place is freed once. Only this
 * request's own connection is closed. Each timeout is logged (no user or request details), so
 * weak connections and deliberate stalls can be told apart from other upload failures.
 * @param {number} ms
 * @param {{ warn: Function }} logger
 * @returns {import('express').RequestHandler}
 */
export function uploadDeadline(ms, logger) {
  return (req, res, next) => {
    const timer = setTimeout(() => {
      if (req.complete || res.headersSent) return;
      req.uploadTimedOut = true;
      logger.warn(
        { event: 'donation_upload_timeout', deadlineMs: ms },
        'Donation photo upload timed out',
      );
      // Stop feeding multer now: body that arrives before the connection is closed below must
      // not let it finish, or the post would be created after its 400.
      req.unpipe();
      res.set('Connection', 'close');
      res.status(400).json({ error: { code: 'UPLOAD_TIMEOUT' } });
      res.once('finish', () => req.destroy());
    }, ms);
    const stop = () => clearTimeout(timer);
    req.once('end', stop);
    res.once('close', stop);
    next();
  };
}

/**
 * The route's last step: an error after admission (multer, an aborted upload, the handler)
 * also ends the post's work. Passes the error on unchanged, unless the upload deadline has
 * already answered the post (400) and closed its connection.
 * @type {import('express').ErrorRequestHandler}
 */
export function endAdmissionOnError(error, req, res, next) {
  req.endAdmission?.();
  if (req.uploadTimedOut) return;
  next(error);
}

/**
 * @param {{ authenticate: import('express').RequestHandler,
 *   donations: ReturnType<typeof import('./donation.service.js').createDonationService>,
 *   uploadLimiter?: import('express').RequestHandler,
 *   photoSlots?: ReturnType<typeof import('./photoSlots.js').createPhotoSlots>,
 *   uploadDeadlineMs?: number,
 *   logger?: { warn: Function },
 *   now?: () => Date }} deps
 */
export function createDonationRouter({
  authenticate,
  donations,
  uploadLimiter = (req, res, next) => next(),
  photoSlots,
  uploadDeadlineMs = UPLOAD_DEADLINE_MS,
  logger = { warn() {} },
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
    // Before admission and the body: an ineligible donor, or a new listing while posting is
    // closed (no declaration version or no active rule), is refused without taking a place
    // (PHASE-4 §6).
    async (req, res, next) => {
      await donations.assertCanPost({
        userId: req.auth.userId,
        idempotencyKey: req.idempotencyKey,
      });
      next();
    },
    photoSlots ? admitPost(photoSlots, logger) : [],
    uploadDeadline(uploadDeadlineMs, logger),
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
      req.endAdmission?.();
    },
    endAdmissionOnError,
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
