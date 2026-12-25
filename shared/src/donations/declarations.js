/*
 * Donor declaration versions (ADR-0015 D9). `2026-12-v1` is the owner-chosen Q13 text for this
 * college project (2026-12-25). It is not legal review, certification or an FSSAI compliance
 * claim. A version is added here only after the owner records it in ADR-0015, together with its
 * SHA-256 in `PINNED_DECLARATION_HASHES` (`tests/unit/donations-domain.test.js`). The text is
 * stored exactly; a changed text needs a new version id. No environment variable or setting can
 * supply a declaration. A current declaration does not open posting by itself: every item still
 * needs an active, cited food-safety rule, and the Post food page has no submit path.
 */

/** @type {Readonly<Record<string, string>>} version id → exact text, oldest first */
export const DECLARATION_VERSIONS = Object.freeze({
  '2026-12-v1':
    'I confirm that I am authorised to donate this food and that the information I have provided is accurate to the best of my knowledge. I have handled, stored and packed the food hygienically. The food has not been served, returned from a plate or knowingly contaminated. I have disclosed its preparation time, storage conditions, ingredients and known allergens accurately. I understand that AnnMitra records and guides food-safety checks but does not certify food as safe. I remain responsible for the information and food I provide.',
});

/**
 * The newest approved version id, or null when none is approved.
 * @param {Readonly<Record<string, string>>} [versions]
 */
export function currentDeclarationVersion(versions = DECLARATION_VERSIONS) {
  const ids = Object.keys(versions);
  return ids.length === 0 ? null : ids[ids.length - 1];
}

/**
 * Whether `version` is the current approved version. Only the newest version is accepted for
 * new postings; older ones remain valid on donations that already store them.
 * @param {unknown} version
 * @param {Readonly<Record<string, string>>} [versions]
 */
export function isCurrentDeclarationVersion(version, versions = DECLARATION_VERSIONS) {
  const current = currentDeclarationVersion(versions);
  return current !== null && version === current;
}
