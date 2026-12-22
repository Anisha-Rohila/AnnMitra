/*
 * Donor declaration versions (ADR-0015 D9). The map is **empty**: no declaration text has been
 * approved (ADR-0015 §8 item 5, pending legal review), so every posting is refused with
 * `DECLARATION_VERSION_INVALID`. A version is added here only after the owner records its
 * approval in ADR-0015, together with its SHA-256 in `tests/unit/donations-declarations.test.js`.
 * No environment variable or setting can supply a declaration. Tests pass their own fixture map
 * to these functions.
 */

/** @type {Readonly<Record<string, string>>} version id → exact text, oldest first */
export const DECLARATION_VERSIONS = Object.freeze({});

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
