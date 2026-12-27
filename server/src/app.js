import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { API_V1_PREFIX, DB_STATUS, HEALTH_STATUS } from '@annmitra/shared';
import { isDBConnected } from './config/db.js';
import { parseEnv } from './config/env.js';
import { createErrorHandler, notFound } from './middlewares/errorHandler.js';
import { createMemoryMailer } from './config/mailer.js';
import { createBackgroundSender } from './modules/auth/backgroundSend.js';
import { createEmailCooldown } from './modules/auth/emailCooldown.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createCredentialsService } from './modules/auth/credentials.service.js';
import { createAuthenticate } from './middlewares/authenticate.js';
import { createRateLimiters } from './middlewares/rateLimits.js';
import { createMemoryStorage } from './config/storage.js';
import { createVerificationService } from './modules/verification/verification.service.js';
import { createOrganizationService } from './modules/organizations/organization.service.js';
import { createOrganizationRouter } from './modules/organizations/organization.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createAdminService } from './modules/admin/admin.service.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createConfigRouter } from './modules/systemConfig/config.routes.js';
import { recordAudit } from './modules/audit/audit.service.js';
import { createFoodSafetyRuleService } from './modules/foodSafety/foodSafety.service.js';
import { createFoodSafetyRouters } from './modules/foodSafety/foodSafety.routes.js';
import { createDonationService } from './modules/donations/donation.service.js';
import { createDonationRouter } from './modules/donations/donation.routes.js';
import { createPhotoSlots } from './modules/donations/photoSlots.js';
import { getSetting } from './modules/systemConfig/systemConfig.service.js';
import { createOfferService } from './modules/offers/offer.service.js';
import {
  createAdminAllocationRouter,
  createNotificationRouter,
  createOfferRouter,
} from './modules/offers/offer.routes.js';

/** JSON body limit for `/api/v1` (PHASE-1 §5). */
export const JSON_BODY_LIMIT = '10kb';

/**
 * The config `createApp` uses when none is given (for example in the Phase 0 health
 * tests): the development defaults of `parseEnv`, with a random per-process JWT secret.
 * `server.js` always passes the validated config.
 */
const DEFAULT_APP_CONFIG = parseEnv({
  NODE_ENV: 'development',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/annmitra-unused',
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
});

/** @typedef {import('./config/env.js').AppConfig} AppSettings */

/**
 * Build the Express application without starting a listener, so tests can
 * exercise it through Supertest.
 *
 * Without `emailSender`, emails go to an in-memory outbox and never leave the process
 * (decision B4). A production config without `emailSender` is refused, so the outbox can
 * never silently replace SMTP.
 *
 * @param {{
 *   isDBConnected?: () => boolean,
 *   config?: AppSettings,
 *   logger?: import('pino').Logger,
 *   emailSender?: ReturnType<typeof createBackgroundSender>,
 *   emailCooldown?: ReturnType<typeof createEmailCooldown>,
 *   storage?: ReturnType<typeof createMemoryStorage>,
 *   donations?: { photoStore: { put: Function, get: Function, remove: Function },
 *     processPhoto: Function, useByCutoff: string },
 *   mountApiV1?: (router: import('express').Router,
 *     helpers: { authenticate: import('express').RequestHandler }) => void,
 * }} [deps] injectable for tests; `mountApiV1` adds test-only fixture routes under `/api/v1`
 */
export function createApp({
  isDBConnected: dbCheck = isDBConnected,
  config = DEFAULT_APP_CONFIG,
  logger = pino({ level: 'silent' }),
  emailSender,
  emailCooldown,
  storage,
  donations: donationDeps,
  mountApiV1,
} = {}) {
  if (config.isProduction && emailSender === undefined) {
    throw new Error('createApp: an emailSender is required in production');
  }
  // Like the outbox: without a storage, documents stay in memory, never in production.
  if (config.isProduction && storage === undefined) {
    throw new Error('createApp: a storage is required in production');
  }
  const documents = storage ?? createMemoryStorage();
  const sender = emailSender ?? createBackgroundSender({ mailer: createMemoryMailer(), logger });
  const cooldown =
    emailCooldown ?? createEmailCooldown({ windowMs: config.rateLimit.windowMinutes * 60_000 });
  const registration = createAuthService({ config, emailSender: sender, cooldown });
  const credentials = createCredentialsService({ config, emailSender: sender, cooldown, logger });
  const authenticate = createAuthenticate(config);
  const limiters = createRateLimiters(config.rateLimit);
  const verification = createVerificationService({ storage: documents, logger });
  const auth = {
    registration,
    credentials,
    authenticate,
    limiters,
    config,
    logger,
    verification,
    organizations: createOrganizationService(),
    admin: createAdminService({ verification, emailSender: sender, config }),
    // Phase 4 (ADR-0015 D16): rules are created inactive; activation needs a binding citation
    // and an approval reference. No rule is seeded.
    foodSafetyRules: createFoodSafetyRuleService({ audit: recordAudit }),
  };
  // Donations are mounted only with a photo pipeline (sharp, private `donation-photos` storage)
  // and an owner-approved Use-by cut-off (ADR-0015 Q12). Without them the routes do not exist.
  if (donationDeps) {
    // Only these four are taken from the caller: everything else (declaration versions, the
    // clock, the audit writer) is fixed here, so no deployment can inject them. The service and
    // the route share one set of photo limits (C1).
    const { photoStore, processPhoto, useByCutoff, photoSlots = createPhotoSlots() } = donationDeps;
    auth.photoSlots = photoSlots;
    auth.donations = createDonationService({
      photoStore,
      processPhoto,
      useByCutoff,
      photoSlots,
      audit: recordAudit,
      activeRules: () => auth.foodSafetyRules.activeRules(),
      getPilot: async () => ({
        center: await getSetting('pilot.center'),
        serviceRadiusKm: await getSetting('pilot.serviceRadiusKm'),
      }),
      nodeEnv: config.isProduction ? 'production' : 'test',
      logger,
    });
    // Phase 5 (ADR-0016): offer actions, admin allocation views and relisting. The allocator
    // and timeout are not wired here: nothing schedules them (ADR-0016 §12 item 8).
    auth.offers = createOfferService({
      audit: recordAudit,
      activeRules: () => auth.foodSafetyRules.activeRules(),
      useByCutoff,
    });
  }

  const app = express();
  // Server-side only (never sent to clients): lets tests confirm the stores hold hashed keys.
  app.locals.rateLimiters = { stores: limiters.stores };
  app.locals.storage = documents;
  app.disable('x-powered-by');
  // Client IP for rate limits and audit; must match the real proxy chain (PHASE-1 §4).
  app.set(
    'trust proxy',
    Array.isArray(config.trustProxy) ? [...config.trustProxy] : config.trustProxy,
  );

  // Security headers only; the health status and body are unchanged (ADR-0013 §2).
  app.use(helmet());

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

  app.use(API_V1_PREFIX, createApiV1Router(auth, mountApiV1));

  app.use(notFound);
  app.use(createErrorHandler(logger));

  return app;
}

/**
 * Everything under `/api/v1`. CORS, cookie parsing and the JSON body limit apply here only,
 * never to `/api/health` (ADR-0013 §2).
 * @param {Parameters<typeof createAuthRouter>[0]} auth
 * @param {((router: import('express').Router, helpers: object) => void) | undefined} mountApiV1
 */
function createApiV1Router(auth, mountApiV1) {
  const allowedOrigins = new Set(auth.config.clientOrigins);
  const router = express.Router();

  router.use(
    cors({
      // Unlisted origins get no CORS headers, so the browser blocks the response.
      origin: (origin, callback) => callback(null, allowedOrigins.has(origin)),
      // The refresh cookie must be sent with cross-origin requests from the client.
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      // `Idempotency-Key`: sent by the client on POST /donations (patch 3); without it a
      // cross-origin (same-site) client's preflight is refused and posting fails.
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
      // Readable by a same-site client on another origin (PHASE-2-PLAN P2-S1).
      exposedHeaders: ['Retry-After', 'Content-Disposition'],
      maxAge: 600,
    }),
  );
  // General per-IP limit for all of /api/v1 (after CORS, so a 429 is readable).
  router.use(auth.limiters.api);
  router.use(cookieParser());
  router.use(express.json({ limit: JSON_BODY_LIMIT }));

  router.use('/auth', createAuthRouter(auth));
  router.use('/config', createConfigRouter());
  router.use('/users', createUsersRouter(auth));
  router.use('/organizations', createOrganizationRouter(auth));
  const foodSafety = createFoodSafetyRouters({
    authenticate: auth.authenticate,
    rules: auth.foodSafetyRules,
  });
  router.use('/food-safety-rules', foodSafety.donorRouter);
  if (auth.donations) {
    router.use(
      '/donations',
      createDonationRouter({
        authenticate: auth.authenticate,
        donations: auth.donations,
        uploadLimiter: auth.limiters.uploads,
        photoSlots: auth.photoSlots,
        logger: auth.logger,
      }),
    );
  }
  if (auth.offers) {
    router.use(
      '/offers',
      createOfferRouter({ authenticate: auth.authenticate, offers: auth.offers }),
    );
    router.use(
      '/notifications',
      createNotificationRouter({ authenticate: auth.authenticate, offers: auth.offers }),
    );
    router.use(
      '/admin',
      createAdminAllocationRouter({ authenticate: auth.authenticate, offers: auth.offers }),
    );
  }
  // Before /admin, whose router authenticates every request it sees.
  router.use('/admin/food-safety-rules', foodSafety.adminRouter);
  router.use('/admin', createAdminRouter(auth));
  mountApiV1?.(router, { authenticate: auth.authenticate });

  return router;
}
