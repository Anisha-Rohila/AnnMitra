import mongoose from 'mongoose';
import {
  API_ERROR_CODES,
  DONATION_API_ERROR_CODES,
  activateFoodSafetyRuleSchema,
  createFoodSafetyRuleSchema,
  createFoodSafetyRuleVersionSchema,
  deactivateFoodSafetyRuleSchema,
  hasBindingCitation,
} from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../audit/audit.constants.js';
import { FoodSafetyRule } from './foodSafetyRule.model.js';
import { parseOrThrow, toObjectId } from './validation.js';

/*
 * Rule administration (ADR-0015 D16, approved 2026-12-21; PHASE-4 §3, §6, §10).
 *
 * - Create and new version always insert an **inactive** rule.
 * - Activation is the only way to make a rule active. It needs a binding citation and an
 *   `approvalReference`, deactivates the pair's previous active rule, and writes its audit
 *   entries, all in one transaction. The `approvalReference` is an administrative record of
 *   the owner's approval; software cannot prove that approval is genuine.
 * - Every state change is a conditional update on the state that was read; the unique indexes
 *   make concurrent creates and activations fail with 409 `RULE_STATE_CONFLICT`.
 *
 * The audit writer is injected (in production: `recordAudit`, mounted by integration patch 1,
 * PHASE-4-PLAN §15). The actions come from the approved `audit.constants.js`.
 */

/** Audit entity and actions for rule administration (PHASE-4 §9). @readonly */
export const FOOD_SAFETY_AUDIT = Object.freeze({
  ENTITY: AUDIT_ENTITIES.FOOD_SAFETY_RULE,
  CREATED: AUDIT_ACTIONS.FOOD_SAFETY_RULE_CREATED,
  VERSIONED: AUDIT_ACTIONS.FOOD_SAFETY_RULE_VERSIONED,
  ACTIVATED: AUDIT_ACTIONS.FOOD_SAFETY_RULE_ACTIVATED,
  DEACTIVATED: AUDIT_ACTIONS.FOOD_SAFETY_RULE_DEACTIVATED,
});

const DUPLICATE_KEY = 11000;
const notFound = () => new AppError(404, API_ERROR_CODES.NOT_FOUND);
const conflict = (cause) =>
  new AppError(409, DONATION_API_ERROR_CODES.RULE_STATE_CONFLICT, cause ? { cause } : undefined);

/** @param {unknown} error */
const isDuplicateKey = (error) =>
  error?.code === DUPLICATE_KEY || error?.cause?.code === DUPLICATE_KEY;

/** @param {unknown} id */
const toId = toObjectId;

/**
 * The fields recorded in audit entries: state and identifiers only, never the rationale or
 * citation text (PHASE-4 §9).
 */
function auditView(rule) {
  return {
    category: rule.category,
    storage: rule.storage,
    basis: rule.basis,
    ...(rule.maxHours !== null && rule.maxHours !== undefined && { maxHours: rule.maxHours }),
    version: rule.version,
    active: rule.active,
    bindingCitations: rule.citations.filter((c) => c.binding === true).length,
  };
}

/**
 * @param {{ audit: (entry: object, options: { session: mongoose.ClientSession }) => Promise<unknown> }} deps
 *   `audit` writes one entry inside the given transaction (in production: `recordAudit`).
 */
export function createFoodSafetyRuleService({ audit }) {
  if (typeof audit !== 'function') throw new TypeError('An audit writer is required');

  /** Run `work` in a transaction; map duplicate keys to 409. */
  async function inTransaction(work) {
    try {
      return await mongoose.connection.transaction(work);
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict(error);
      throw error;
    }
  }

  /**
   * Every rule, newest version first within each pair (`GET /admin/food-safety-rules`).
   * @param {{ active?: boolean }} [filter]
   */
  async function list({ active } = {}) {
    const query = typeof active === 'boolean' ? { active } : {};
    return FoodSafetyRule.find(query).sort({ category: 1, storage: 1, version: -1 });
  }

  /**
   * The active rules, as plain objects for `checkDonationSafety` and the donor rule list. An
   * empty array (the state until the owner approves and an admin activates a rule) makes
   * every posting fail closed.
   */
  async function activeRules() {
    return FoodSafetyRule.find({ active: true }).lean();
  }

  /** @param {{ input: unknown, actorId: string, ip: string }} args */
  async function create({ input, actorId, ip }) {
    const data = parseOrThrow(createFoodSafetyRuleSchema, input);
    return inTransaction(async (session) => {
      const exists = await FoodSafetyRule.exists({
        category: data.category,
        storage: data.storage,
      }).session(session);
      // A pair is created once; later changes are new versions (PHASE-4 §10).
      if (exists) throw conflict();
      const [rule] = await FoodSafetyRule.create(
        [{ ...data, version: 1, active: false, createdBy: actorId }],
        { session },
      );
      await audit(
        {
          actor: actorId,
          action: FOOD_SAFETY_AUDIT.CREATED,
          entity: FOOD_SAFETY_AUDIT.ENTITY,
          entityId: rule._id,
          ip,
          after: auditView(rule),
        },
        { session },
      );
      return rule;
    });
  }

  /** @param {{ id: unknown, input: unknown, actorId: string, ip: string }} args */
  async function createVersion({ id, input, actorId, ip }) {
    const ruleId = toId(id);
    if (!ruleId) throw notFound();
    const data = parseOrThrow(createFoodSafetyRuleVersionSchema, input);
    return inTransaction(async (session) => {
      const base = await FoodSafetyRule.findById(ruleId).session(session);
      if (!base) throw notFound();
      const latest = await FoodSafetyRule.findOne({
        category: base.category,
        storage: base.storage,
      })
        .sort({ version: -1 })
        .session(session);
      const [rule] = await FoodSafetyRule.create(
        [
          {
            ...data,
            category: base.category,
            storage: base.storage,
            version: latest.version + 1,
            active: false,
            supersedes: latest._id,
            createdBy: actorId,
          },
        ],
        { session },
      );
      await audit(
        {
          actor: actorId,
          action: FOOD_SAFETY_AUDIT.VERSIONED,
          entity: FOOD_SAFETY_AUDIT.ENTITY,
          entityId: rule._id,
          ip,
          before: { supersedes: String(latest._id), version: latest.version },
          after: auditView(rule),
        },
        { session },
      );
      return rule;
    });
  }

  /** @param {{ id: unknown, input: unknown, actorId: string, ip: string }} args */
  async function activate({ id, input, actorId, ip }) {
    const ruleId = toId(id);
    if (!ruleId) throw notFound();
    const { approvalReference } = parseOrThrow(activateFoodSafetyRuleSchema, input);

    // Read outside the transaction: a retried transaction must not act on a newer state than
    // the one this request was based on, so a concurrent activation ends in 409, not in a
    // silent replacement.
    const rule = await FoodSafetyRule.findById(ruleId);
    if (!rule) throw notFound();
    if (rule.active) throw conflict();
    if (!hasBindingCitation(rule)) {
      throw new AppError(400, DONATION_API_ERROR_CODES.CITATION_BINDING_REQUIRED);
    }
    const previous = await FoodSafetyRule.findOne({
      category: rule.category,
      storage: rule.storage,
      active: true,
    });
    const now = new Date();

    return inTransaction(async (session) => {
      if (previous) {
        const off = await FoodSafetyRule.updateOne(
          { _id: previous._id, active: true },
          { $set: { active: false, deactivatedBy: actorId, deactivatedAt: now } },
          { session },
        );
        if (off.matchedCount !== 1) throw conflict();
      }
      const on = await FoodSafetyRule.updateOne(
        { _id: rule._id, active: false, 'citations.binding': true },
        { $set: { active: true, approvalReference, activatedBy: actorId, activatedAt: now } },
        { session, runValidators: true },
      );
      if (on.matchedCount !== 1) throw conflict();

      if (previous) {
        await audit(
          {
            actor: actorId,
            action: FOOD_SAFETY_AUDIT.DEACTIVATED,
            entity: FOOD_SAFETY_AUDIT.ENTITY,
            entityId: previous._id,
            ip,
            before: { active: true, version: previous.version },
            after: { active: false, replacedBy: String(rule._id) },
          },
          { session },
        );
      }
      await audit(
        {
          actor: actorId,
          action: FOOD_SAFETY_AUDIT.ACTIVATED,
          entity: FOOD_SAFETY_AUDIT.ENTITY,
          entityId: rule._id,
          ip,
          before: { active: false },
          after: { ...auditView(rule), active: true, approvalReference },
        },
        { session },
      );
      return FoodSafetyRule.findById(rule._id).session(session);
    });
  }

  /** @param {{ id: unknown, input?: unknown, actorId: string, ip: string }} args */
  async function deactivate({ id, input = {}, actorId, ip }) {
    const ruleId = toId(id);
    if (!ruleId) throw notFound();
    parseOrThrow(deactivateFoodSafetyRuleSchema, input);
    return inTransaction(async (session) => {
      const rule = await FoodSafetyRule.findById(ruleId).session(session);
      if (!rule) throw notFound();
      const result = await FoodSafetyRule.updateOne(
        { _id: ruleId, active: true },
        { $set: { active: false, deactivatedBy: actorId, deactivatedAt: new Date() } },
        { session },
      );
      if (result.matchedCount !== 1) throw conflict();
      await audit(
        {
          actor: actorId,
          action: FOOD_SAFETY_AUDIT.DEACTIVATED,
          entity: FOOD_SAFETY_AUDIT.ENTITY,
          entityId: ruleId,
          ip,
          before: { active: true, version: rule.version },
          after: { active: false },
        },
        { session },
      );
      return FoodSafetyRule.findById(ruleId).session(session);
    });
  }

  return { list, activeRules, create, createVersion, activate, deactivate };
}
