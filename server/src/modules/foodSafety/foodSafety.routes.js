import express from 'express';
import { AUTH_ERROR_CODES, ROLES, VALIDATION_CODES } from '@annmitra/shared';
import { authorize } from '../../middlewares/authorize.js';
import { AppError } from '../../utils/AppError.js';

/*
 * Food-safety rule routes (PHASE-4 §6, ADR-0015 D16).
 *
 * Mounted in `app.js` by integration patch 1 (approved and applied 2026-12-21, PHASE-4-PLAN
 * §15): the donor router at `/food-safety-rules`, the admin router at `/admin/food-safety-rules`
 * (before `/admin`). Middleware: `authenticate`, then `authorize(role)`.
 *
 * | Route                                          | Roles  | Success                     |
 * | ---------------------------------------------- | ------ | --------------------------- |
 * | GET  /food-safety-rules                        | donor  | 200 active rules (summary)  |
 * | GET  /admin/food-safety-rules?active=          | admin  | 200 every version           |
 * | POST /admin/food-safety-rules                  | admin  | 201 inactive rule           |
 * | POST /admin/food-safety-rules/:id/versions     | admin  | 201 inactive new version    |
 * | POST /admin/food-safety-rules/:id/activate     | admin  | 200 rule (approvalReference)|
 * | POST /admin/food-safety-rules/:id/deactivate   | admin  | 200 rule                    |
 */

/** What a donor sees: enough to explain the limit, never admin fields. */
export function ruleSummary(rule) {
  return {
    category: rule.category,
    storage: rule.storage,
    basis: rule.basis,
    maxHours: rule.maxHours ?? null,
    citations: rule.citations.map((c) => ({ source: c.source, provision: c.provision })),
  };
}

/** `?active=true|false`, or absent. */
function parseActiveQuery(query) {
  const keys = Object.keys(query ?? {});
  if (keys.some((key) => key !== 'active')) {
    throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
      details: [{ path: keys.find((k) => k !== 'active'), code: VALIDATION_CODES.INVALID_TYPE }],
    });
  }
  if (query.active === undefined) return {};
  if (query.active === 'true') return { active: true };
  if (query.active === 'false') return { active: false };
  throw new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
    details: [{ path: 'active', code: VALIDATION_CODES.INVALID_TYPE }],
  });
}

/**
 * @param {{ authenticate: import('express').RequestHandler,
 *   rules: ReturnType<typeof import('./foodSafety.service.js').createFoodSafetyRuleService> }} deps
 * @returns {{ donorRouter: express.Router, adminRouter: express.Router }} mount at
 *   `/food-safety-rules` and `/admin/food-safety-rules`
 */
export function createFoodSafetyRouters({ authenticate, rules }) {
  const donorRouter = express.Router();
  donorRouter.use(authenticate, authorize(ROLES.DONOR));
  donorRouter.get('/', async (req, res) => {
    const active = await rules.activeRules();
    res.status(200).json({ rules: active.map(ruleSummary) });
  });

  const adminRouter = express.Router();
  adminRouter.use(authenticate, authorize(ROLES.ADMIN));

  adminRouter.get('/', async (req, res) => {
    res.status(200).json({ rules: await rules.list(parseActiveQuery(req.query)) });
  });

  adminRouter.post('/', async (req, res) => {
    const rule = await rules.create({ input: req.body, actorId: req.auth.userId, ip: req.ip });
    res.status(201).json({ rule });
  });

  adminRouter.post('/:id/versions', async (req, res) => {
    const rule = await rules.createVersion({
      id: req.params.id,
      input: req.body,
      actorId: req.auth.userId,
      ip: req.ip,
    });
    res.status(201).json({ rule });
  });

  adminRouter.post('/:id/activate', async (req, res) => {
    const rule = await rules.activate({
      id: req.params.id,
      input: req.body,
      actorId: req.auth.userId,
      ip: req.ip,
    });
    res.status(200).json({ rule });
  });

  adminRouter.post('/:id/deactivate', async (req, res) => {
    const rule = await rules.deactivate({
      id: req.params.id,
      input: req.body ?? {},
      actorId: req.auth.userId,
      ip: req.ip,
    });
    res.status(200).json({ rule });
  });

  return { donorRouter, adminRouter };
}
