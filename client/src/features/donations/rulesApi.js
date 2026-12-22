import { apiRequest } from '../../lib/api.js';

/*
 * Food-safety rule API (PHASE-4 §6; mounted server-side by integration patch 1). Admin calls
 * need the admin role; the server is the authority on every check (binding citation, approval
 * reference, one active rule per pair). Used by `RuleAdminPanel` at `/admin/food-safety-rules` (patch 4).
 */

const ADMIN_BASE = '/admin/food-safety-rules';
const segment = (id) => encodeURIComponent(String(id));

/** Active rules as donors see them (summary only). @returns {Promise<Array<object>>} */
export async function fetchActiveRules() {
  const { rules } = await apiRequest('/food-safety-rules');
  return rules;
}

/**
 * Every rule version, optionally only active or only inactive ones.
 * @param {{ active?: boolean }} [filter]
 */
export async function fetchRules({ active } = {}) {
  const query = typeof active === 'boolean' ? `?active=${active}` : '';
  const { rules } = await apiRequest(`${ADMIN_BASE}${query}`);
  return rules;
}

/** Create a rule. The server always stores it inactive, as version 1. */
export async function createRule(input) {
  const { rule } = await apiRequest(ADMIN_BASE, { method: 'POST', body: input });
  return rule;
}

/** Create the next version of a rule (also inactive). */
export async function createRuleVersion(id, input) {
  const { rule } = await apiRequest(`${ADMIN_BASE}/${segment(id)}/versions`, {
    method: 'POST',
    body: input,
  });
  return rule;
}

/** Activate a version; the server requires a binding citation and an approval reference. */
export async function activateRule(id, approvalReference) {
  const { rule } = await apiRequest(`${ADMIN_BASE}/${segment(id)}/activate`, {
    method: 'POST',
    body: { approvalReference },
  });
  return rule;
}

/** Deactivate a version. */
export async function deactivateRule(id) {
  const { rule } = await apiRequest(`${ADMIN_BASE}/${segment(id)}/deactivate`, {
    method: 'POST',
    body: {},
  });
  return rule;
}
