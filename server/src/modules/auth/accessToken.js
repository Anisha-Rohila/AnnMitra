import jwt from 'jsonwebtoken';
import { ACCESS_TOKEN_ALGORITHM, ACCESS_TOKEN_TTL_SECONDS } from '@annmitra/shared';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * Sign a 15-minute access JWT (ADR-0003, ADR-0013 §6). It carries `sub` (user id), `sid`
 * (session family id) and `role`. The role is only a hint for the client: authorisation
 * always uses the role loaded from the database (D14).
 * @param {{ userId: string, sessionFamilyId: string, role: string }} claims
 * @param {string} secret `JWT_ACCESS_SECRET`
 */
export function signAccessToken({ userId, sessionFamilyId, role }, secret) {
  return jwt.sign({ sid: String(sessionFamilyId), role }, secret, {
    algorithm: ACCESS_TOKEN_ALGORITHM,
    subject: String(userId),
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

/**
 * Verify an access JWT. Only HS256 is accepted, so `alg: none` and algorithm confusion are
 * rejected; so are expired tokens, bad signatures and tokens without the expected claims.
 * @param {string} token
 * @param {string} secret
 * @returns {{ userId: string, sessionFamilyId: string } | null} null for any invalid token
 */
export function verifyAccessToken(token, secret) {
  let payload;
  try {
    payload = jwt.verify(token, secret, { algorithms: [ACCESS_TOKEN_ALGORITHM] });
  } catch {
    return null;
  }
  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof payload.exp !== 'number' ||
    typeof payload.sub !== 'string' ||
    typeof payload.sid !== 'string' ||
    !OBJECT_ID.test(payload.sub) ||
    !OBJECT_ID.test(payload.sid)
  ) {
    return null;
  }
  return { userId: payload.sub, sessionFamilyId: payload.sid };
}
