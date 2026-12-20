import { describe, expect, it } from 'vitest';
import {
  NAME_MAX_LENGTH,
  TOKEN_MAX_LENGTH,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '../../src/index.js';
import { issuesOf, parseOk } from './helpers.js';

const validRegistration = Object.freeze({
  name: 'Asha Food Bank',
  email: 'Asha@Example.org',
  phone: '+91 98765 43210',
  password: 'correct horse',
  role: 'ngo',
});

describe('registerSchema', () => {
  it('accepts a valid registration and normalises it', () => {
    expect(parseOk(registerSchema, validRegistration)).toEqual({
      name: 'Asha Food Bank',
      email: 'asha@example.org',
      phone: '+919876543210',
      password: 'correct horse',
      role: 'ngo',
      language: 'en',
    });
  });

  it.each(['donor', 'ngo', 'volunteer'])('accepts the %s role without partnerType', (role) => {
    expect(issuesOf(registerSchema, { ...validRegistration, role })).toEqual([]);
  });

  describe('public admin registration (REQUIREMENTS §1, ADR-0003)', () => {
    it.each(['admin', 'Admin', 'ADMIN', ' admin', 'superadmin'])('rejects role %j', (role) => {
      expect(issuesOf(registerSchema, { ...validRegistration, role })).toEqual([
        'role:ROLE_INVALID',
      ]);
    });

    it('rejects a missing or non-string role', () => {
      const { role: _role, ...withoutRole } = validRegistration;
      expect(issuesOf(registerSchema, withoutRole)).toEqual(['role:REQUIRED']);
      expect(issuesOf(registerSchema, { ...validRegistration, role: ['admin'] })).toEqual([
        'role:ROLE_INVALID',
      ]);
    });

    it('cannot be smuggled in through extra fields', () => {
      const data = parseOk(registerSchema, {
        ...validRegistration,
        roles: ['admin'],
        isAdmin: true,
        isEmailVerified: true,
        standing: 'active',
        reliabilityScore: 100,
        passwordHash: 'x',
        _id: 'x',
      });
      expect(Object.keys(data).sort()).toEqual([
        'email',
        'language',
        'name',
        'password',
        'phone',
        'role',
      ]);
      expect(data.role).toBe('ngo');
    });
  });

  describe('partnerType is required if and only if the role is partner', () => {
    it.each(['animal_shelter', 'compost'])('accepts partner with %s', (partnerType) => {
      const data = parseOk(registerSchema, { ...validRegistration, role: 'partner', partnerType });
      expect(data.partnerType).toBe(partnerType);
    });

    it('rejects partner without partnerType', () => {
      expect(issuesOf(registerSchema, { ...validRegistration, role: 'partner' })).toEqual([
        'partnerType:PARTNER_TYPE_REQUIRED',
      ]);
    });

    it('rejects partnerType on any other role', () => {
      expect(
        issuesOf(registerSchema, { ...validRegistration, role: 'donor', partnerType: 'compost' }),
      ).toEqual(['partnerType:PARTNER_TYPE_NOT_ALLOWED']);
    });

    it('rejects an unknown partnerType', () => {
      expect(
        issuesOf(registerSchema, { ...validRegistration, role: 'partner', partnerType: 'zoo' }),
      ).toEqual(['partnerType:PARTNER_TYPE_INVALID']);
    });
  });

  describe('language', () => {
    it.each(['en', 'hi', 'pa'])('accepts %s', (language) => {
      expect(parseOk(registerSchema, { ...validRegistration, language }).language).toBe(language);
    });

    it('rejects other values', () => {
      expect(issuesOf(registerSchema, { ...validRegistration, language: 'fr' })).toEqual([
        'language:LANGUAGE_INVALID',
      ]);
    });
  });

  describe('name', () => {
    it('trims and allows up to 100 characters', () => {
      expect(parseOk(registerSchema, { ...validRegistration, name: '  Ravi K.  ' }).name).toBe(
        'Ravi K.',
      );
      const atLimit = 'n'.repeat(NAME_MAX_LENGTH);
      expect(issuesOf(registerSchema, { ...validRegistration, name: atLimit })).toEqual([]);
      expect(issuesOf(registerSchema, { ...validRegistration, name: `${atLimit}n` })).toEqual([
        'name:NAME_INVALID',
      ]);
    });

    it('rejects empty and whitespace-only names', () => {
      expect(issuesOf(registerSchema, { ...validRegistration, name: '' })).toEqual([
        'name:NAME_INVALID',
      ]);
      expect(issuesOf(registerSchema, { ...validRegistration, name: '   ' })).toEqual([
        'name:NAME_INVALID',
      ]);
    });
  });

  it('applies the new-password policy', () => {
    expect(issuesOf(registerSchema, { ...validRegistration, password: 'short' })).toEqual([
      'password:PASSWORD_TOO_SHORT',
    ]);
    expect(issuesOf(registerSchema, { ...validRegistration, password: 'a'.repeat(73) })).toEqual([
      'password:PASSWORD_TOO_LONG',
    ]);
  });

  it('reports every missing field', () => {
    expect(issuesOf(registerSchema, {})).toEqual([
      'name:REQUIRED',
      'email:REQUIRED',
      'phone:REQUIRED',
      'password:REQUIRED',
      'role:REQUIRED',
    ]);
  });

  it.each([null, 'body', 42, []])('rejects a non-object body %j', (body) => {
    expect(registerSchema.safeParse(body).success).toBe(false);
  });
});

describe('loginSchema (PHASE-1 §5, ADR-0013 §10)', () => {
  it('returns exactly email, password and rememberMe', () => {
    expect(parseOk(loginSchema, { email: ' Donor@Example.com', password: 'pw' })).toEqual({
      email: 'donor@example.com',
      password: 'pw',
      rememberMe: false,
    });
  });

  it('strips a client-sent role and any other unknown key', () => {
    const data = parseOk(loginSchema, {
      email: 'donor@example.com',
      password: 'pw',
      rememberMe: true,
      role: 'admin',
      partnerType: 'compost',
      isAdmin: true,
    });
    expect(data).toEqual({ email: 'donor@example.com', password: 'pw', rememberMe: true });
    expect(data).not.toHaveProperty('role');
  });

  it('accepts only a real boolean for rememberMe', () => {
    expect(parseOk(loginSchema, { email: 'a@b.in', password: 'pw', rememberMe: false })).toEqual(
      expect.objectContaining({ rememberMe: false }),
    );
    for (const rememberMe of ['true', 1, 'on', null]) {
      expect(issuesOf(loginSchema, { email: 'a@b.in', password: 'pw', rememberMe })).toEqual([
        'rememberMe:INVALID_TYPE',
      ]);
    }
  });

  it('does not apply the new-password policy, but rejects empty and over-72-byte passwords', () => {
    expect(issuesOf(loginSchema, { email: 'a@b.in', password: 'x' })).toEqual([]);
    expect(issuesOf(loginSchema, { email: 'a@b.in', password: '' })).toEqual(['password:REQUIRED']);
    expect(issuesOf(loginSchema, { email: 'a@b.in', password: 'a'.repeat(73) })).toEqual([
      'password:PASSWORD_TOO_LONG',
    ]);
  });

  it('accepts email only, not a phone number', () => {
    expect(issuesOf(loginSchema, { email: '+919876543210', password: 'pw' })).toEqual([
      'email:EMAIL_INVALID',
    ]);
    expect(issuesOf(loginSchema, { phone: '+919876543210', password: 'pw' })).toEqual([
      'email:REQUIRED',
    ]);
  });

  it('rejects NUL and unpaired surrogates in the password', () => {
    for (const password of ['realpass\u0000x', 'pass\uD83D', '\uDE00pass']) {
      expect(issuesOf(loginSchema, { email: 'a@b.in', password })).toEqual([
        'password:PASSWORD_INVALID_CHARACTER',
      ]);
    }
    expect(issuesOf(loginSchema, { email: 'a@b.in', password: 'pass 😀' })).toEqual([]);
  });

  it('rejects operator objects in place of strings', () => {
    expect(issuesOf(loginSchema, { email: { $ne: null }, password: { $ne: null } })).toEqual([
      'email:INVALID_TYPE',
      'password:INVALID_TYPE',
    ]);
  });
});

describe('changePasswordSchema (ADR-0013 §3)', () => {
  it('accepts a valid change', () => {
    expect(
      parseOk(changePasswordSchema, {
        currentPassword: 'old',
        newPassword: 'brand new pass',
        extra: 1,
      }),
    ).toEqual({ currentPassword: 'old', newPassword: 'brand new pass' });
  });

  it('rejects an unchanged password', () => {
    expect(
      issuesOf(changePasswordSchema, {
        currentPassword: 'same password',
        newPassword: 'same password',
      }),
    ).toEqual(['newPassword:PASSWORD_UNCHANGED']);
  });

  it('treats passwords differing only in case or spacing as changed', () => {
    expect(
      issuesOf(changePasswordSchema, {
        currentPassword: 'same password',
        newPassword: 'Same password ',
      }),
    ).toEqual([]);
  });

  it('applies the policy to the new password only', () => {
    expect(issuesOf(changePasswordSchema, { currentPassword: 'x', newPassword: 'short' })).toEqual([
      'newPassword:PASSWORD_TOO_SHORT',
    ]);
  });

  it('rejects NUL and unpaired surrogates in the current password', () => {
    for (const currentPassword of ['old\u0000', 'old\uD83D', '\uDE00old']) {
      expect(
        issuesOf(changePasswordSchema, { currentPassword, newPassword: 'brand new pass' }),
      ).toEqual(['currentPassword:PASSWORD_INVALID_CHARACTER']);
    }
  });

  it('requires both fields', () => {
    expect(issuesOf(changePasswordSchema, {})).toEqual([
      'currentPassword:REQUIRED',
      'newPassword:REQUIRED',
    ]);
    expect(
      issuesOf(changePasswordSchema, { currentPassword: '', newPassword: 'long enough' }),
    ).toEqual(['currentPassword:REQUIRED']);
  });
});

describe('token and email-only schemas', () => {
  it('accepts a token and strips unknown keys', () => {
    expect(parseOk(verifyEmailSchema, { token: 'abc', userId: 'x' })).toEqual({ token: 'abc' });
  });

  it('leaves token format to the server, but bounds its size', () => {
    expect(issuesOf(verifyEmailSchema, { token: 'not-base64!' })).toEqual([]);
    expect(issuesOf(verifyEmailSchema, { token: 't'.repeat(TOKEN_MAX_LENGTH) })).toEqual([]);
    expect(issuesOf(verifyEmailSchema, { token: 't'.repeat(TOKEN_MAX_LENGTH + 1) })).toEqual([
      'token:TOKEN_INVALID',
    ]);
  });

  it('rejects a missing, empty or non-string token', () => {
    expect(issuesOf(verifyEmailSchema, {})).toEqual(['token:REQUIRED']);
    expect(issuesOf(verifyEmailSchema, { token: '' })).toEqual(['token:REQUIRED']);
    expect(issuesOf(verifyEmailSchema, { token: { $ne: '' } })).toEqual(['token:INVALID_TYPE']);
  });

  it.each([
    ['resendVerificationSchema', resendVerificationSchema],
    ['forgotPasswordSchema', forgotPasswordSchema],
  ])('%s normalises the email and strips unknown keys', (_name, schema) => {
    expect(parseOk(schema, { email: ' User@Example.com ', role: 'admin' })).toEqual({
      email: 'user@example.com',
    });
    expect(issuesOf(schema, { email: 'nope' })).toEqual(['email:EMAIL_INVALID']);
  });

  it('resetPasswordSchema applies the new-password policy', () => {
    expect(parseOk(resetPasswordSchema, { token: 't', newPassword: 'long enough' })).toEqual({
      token: 't',
      newPassword: 'long enough',
    });
    expect(issuesOf(resetPasswordSchema, { token: 't', newPassword: 'short' })).toEqual([
      'newPassword:PASSWORD_TOO_SHORT',
    ]);
    expect(issuesOf(resetPasswordSchema, {})).toEqual(['token:REQUIRED', 'newPassword:REQUIRED']);
  });
});
