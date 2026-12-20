/**
 * Refresh, verification and reset tokens are stored only as SHA-256 hashes in lower-case
 * hex (PHASE-1 §4). Rejecting anything else stops a raw token being stored by mistake.
 */
export const SHA256_HEX = /^[0-9a-f]{64}$/;

/** Mongoose definition shared by Session and AuthToken. Uniqueness is set by an index. */
export const tokenHashField = Object.freeze({
  type: String,
  required: true,
  match: SHA256_HEX,
});

/**
 * toJSON transform for documents that hold a token hash: `_id` becomes `id`, and
 * `tokenHash` and `__v` are never output.
 */
export function withoutTokenHash(doc, ret) {
  const { _id, __v: _version, tokenHash: _tokenHash, ...rest } = ret;
  return { id: String(_id), ...rest };
}
