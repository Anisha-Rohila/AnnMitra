import { z } from 'zod';
import { ALL_PARTNER_TYPES, ROLES, SIGNUP_ROLES } from './constants.js';
import { emailSchema } from './email.js';
import { VALIDATION_CODES } from './errorCodes.js';
import { newPasswordSchema, presentedPasswordSchema } from './password.js';
import { phoneSchema } from './phone.js';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../locales.js';

/*
 * Request-body schemas for the Phase 1 auth endpoints (PHASE-1 §5).
 * Objects strip unknown keys (Zod's default), which is how a client-sent `role` on login,
 * or `isEmailVerified` / `standing` on register, is dropped (PHASE-1 D14, §9).
 */

export const NAME_MAX_LENGTH = 100;

/** Generous upper bound for opaque tokens; the server decides validity by hash lookup. */
export const TOKEN_MAX_LENGTH = 512;

/** @param {string} invalidCode code to use when the value is present but wrong */
const errorFor = (invalidCode) => (issue) =>
  issue.input === undefined ? VALIDATION_CODES.REQUIRED : invalidCode;

const nameSchema = z
  .string({ error: errorFor(VALIDATION_CODES.INVALID_TYPE) })
  .trim()
  .min(1, { error: VALIDATION_CODES.NAME_INVALID })
  .max(NAME_MAX_LENGTH, { error: VALIDATION_CODES.NAME_INVALID });

/**
 * A token from an email link. Its format is not checked here, so a malformed or unknown
 * token gets the same `TOKEN_INVALID_OR_EXPIRED` answer from the server (PHASE-1 §5).
 */
const tokenSchema = z
  .string({ error: errorFor(VALIDATION_CODES.INVALID_TYPE) })
  .min(1, { error: VALIDATION_CODES.REQUIRED })
  .max(TOKEN_MAX_LENGTH, { error: VALIDATION_CODES.TOKEN_INVALID });

/** `POST /auth/register`. `admin` is not a signup role (REQUIREMENTS §1). */
export const registerSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: newPasswordSchema,
    role: z.enum(SIGNUP_ROLES, { error: errorFor(VALIDATION_CODES.ROLE_INVALID) }),
    partnerType: z
      .enum(ALL_PARTNER_TYPES, { error: VALIDATION_CODES.PARTNER_TYPE_INVALID })
      .optional(),
    language: z
      .enum(SUPPORTED_LOCALES, { error: VALIDATION_CODES.LANGUAGE_INVALID })
      .default(DEFAULT_LOCALE),
  })
  .superRefine((body, ctx) => {
    // partnerType is required if and only if the role is partner.
    if (body.role === ROLES.PARTNER && body.partnerType === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['partnerType'],
        message: VALIDATION_CODES.PARTNER_TYPE_REQUIRED,
      });
    }
    if (body.role !== ROLES.PARTNER && body.partnerType !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['partnerType'],
        message: VALIDATION_CODES.PARTNER_TYPE_NOT_ALLOWED,
      });
    }
  });

/** `POST /auth/verify-email` */
export const verifyEmailSchema = z.object({ token: tokenSchema });

/** `POST /auth/resend-verification` */
export const resendVerificationSchema = z.object({ email: emailSchema });

/** `POST /auth/login`. Exactly `{ email, password, rememberMe }`; no `role` (ADR-0013 §10). */
export const loginSchema = z.object({
  email: emailSchema,
  password: presentedPasswordSchema,
  rememberMe: z.boolean({ error: VALIDATION_CODES.INVALID_TYPE }).default(false),
});

/** `POST /auth/change-password` (ADR-0013 §3). */
export const changePasswordSchema = z
  .object({
    currentPassword: presentedPasswordSchema,
    newPassword: newPasswordSchema,
  })
  .refine((body) => body.newPassword !== body.currentPassword, {
    path: ['newPassword'],
    error: VALIDATION_CODES.PASSWORD_UNCHANGED,
  });

/** `POST /auth/forgot-password` */
export const forgotPasswordSchema = z.object({ email: emailSchema });

/** `POST /auth/reset-password` */
export const resetPasswordSchema = z.object({
  token: tokenSchema,
  newPassword: newPasswordSchema,
});
