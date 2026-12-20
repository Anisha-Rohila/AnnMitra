import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { REFRESH_ABSOLUTE_TTL_MS, REFRESH_SLIDING_TTL_MS } from '@annmitra/shared';
import { signAccessToken, verifyAccessToken } from '../../src/modules/auth/accessToken.js';
import {
  newFamilyLifetimes,
  persistentCookieMaxAgeSeconds,
  refreshExpiresAt,
} from '../../src/modules/auth/sessionLifetime.js';

const SECRET = 's'.repeat(40);
const USER_ID = '64b7f0c2a1b2c3d4e5f60718';
const FAMILY_ID = '64b7f0c2a1b2c3d4e5f60719';
const DAY = 24 * 60 * 60 * 1000;

describe('access token', () => {
  it('signs HS256 with sub, sid, role and a 15-minute expiry, and verifies', () => {
    const token = signAccessToken(
      { userId: USER_ID, sessionFamilyId: FAMILY_ID, role: 'donor' },
      SECRET,
    );
    const { header, payload } = jwt.decode(token, { complete: true });
    expect(header.alg).toBe('HS256');
    expect(payload).toMatchObject({ sub: USER_ID, sid: FAMILY_ID, role: 'donor' });
    expect(payload.exp - payload.iat).toBe(900);
    expect(verifyAccessToken(token, SECRET)).toEqual({
      userId: USER_ID,
      sessionFamilyId: FAMILY_ID,
    });
  });

  it('rejects a bad signature', () => {
    const token = signAccessToken(
      { userId: USER_ID, sessionFamilyId: FAMILY_ID, role: 'x' },
      SECRET,
    );
    expect(verifyAccessToken(token, 't'.repeat(40))).toBeNull();
    const tampered = `${token.slice(0, -2)}${token.endsWith('A') ? 'BB' : 'AA'}`;
    expect(verifyAccessToken(tampered, SECRET)).toBeNull();
  });

  it('rejects an expired token', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const token = signAccessToken(
        { userId: USER_ID, sessionFamilyId: FAMILY_ID, role: 'donor' },
        SECRET,
      );
      vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1000);
      expect(verifyAccessToken(token, SECRET)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects alg: none', () => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      sub: USER_ID,
      sid: FAMILY_ID,
      role: 'admin',
      iat: now,
      exp: now + 900,
    })}.`;
    expect(verifyAccessToken(unsigned, SECRET)).toBeNull();
  });

  it.each(['HS384', 'HS512'])('rejects %s even with the right secret', (algorithm) => {
    const token = jwt.sign({ sid: FAMILY_ID }, SECRET, {
      algorithm,
      subject: USER_ID,
      expiresIn: 900,
    });
    expect(verifyAccessToken(token, SECRET)).toBeNull();
  });

  it('rejects RS256 (algorithm confusion)', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const token = jwt.sign({ sid: FAMILY_ID }, privateKey, {
      algorithm: 'RS256',
      subject: USER_ID,
      expiresIn: 900,
    });
    expect(verifyAccessToken(token, SECRET)).toBeNull();
  });

  it.each([
    ['no exp', { sid: FAMILY_ID }, { subject: USER_ID, noTimestamp: false }],
    ['no sid', {}, { subject: USER_ID, expiresIn: 900 }],
    ['a malformed sub', { sid: FAMILY_ID }, { subject: 'not-an-id', expiresIn: 900 }],
    ['a malformed sid', { sid: 'x' }, { subject: USER_ID, expiresIn: 900 }],
  ])('rejects a token with %s', (label, payload, options) => {
    const token = jwt.sign(payload, SECRET, { algorithm: 'HS256', ...options });
    expect(verifyAccessToken(token, SECRET)).toBeNull();
  });
});

describe('session lifetime and cookie maths (PHASE-1 §5.1)', () => {
  const login = new Date('2026-12-01T10:00:00.000Z');
  const { absoluteExpiresAt, expiresAt } = newFamilyLifetimes(login);

  it('a family gets a 30-day absolute limit and a 7-day first token', () => {
    expect(absoluteExpiresAt - login).toBe(REFRESH_ABSOLUTE_TTL_MS);
    expect(expiresAt - login).toBe(REFRESH_SLIDING_TTL_MS);
  });

  it('expiresAt = min(issuedAt + 7 days, absoluteExpiresAt)', () => {
    const day10 = new Date(login.getTime() + 10 * DAY);
    expect(refreshExpiresAt(day10, absoluteExpiresAt) - day10).toBe(7 * DAY);
    const day25 = new Date(login.getTime() + 25 * DAY);
    expect(refreshExpiresAt(day25, absoluteExpiresAt)).toEqual(absoluteExpiresAt);
  });

  it('persistent Max-Age at login is 604 800 s', () => {
    expect(persistentCookieMaxAgeSeconds(expiresAt, login)).toBe(604_800);
  });

  it('after a refresh on day 25 the Max-Age is 432 000 s, up to the absolute limit', () => {
    const day25 = new Date(login.getTime() + 25 * DAY);
    const tokenExpiry = refreshExpiresAt(day25, absoluteExpiresAt);
    expect(persistentCookieMaxAgeSeconds(tokenExpiry, day25)).toBe(432_000);
  });

  it('one second before the absolute limit the Max-Age is 1 s, and it is rounded down', () => {
    const almost = new Date(absoluteExpiresAt.getTime() - 1000);
    expect(persistentCookieMaxAgeSeconds(absoluteExpiresAt, almost)).toBe(1);
    const almostAndAHalf = new Date(absoluteExpiresAt.getTime() - 1500);
    expect(persistentCookieMaxAgeSeconds(absoluteExpiresAt, almostAndAHalf)).toBe(1);
    expect(persistentCookieMaxAgeSeconds(absoluteExpiresAt, absoluteExpiresAt)).toBe(0);
  });
});
