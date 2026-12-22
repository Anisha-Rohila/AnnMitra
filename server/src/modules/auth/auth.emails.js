import { EMAIL_VERIFICATION_TTL_MS, PASSWORD_RESET_TTL_MS } from '@annmitra/shared';

/*
 * Auth emails. English only: emails use published locales, initially `en` (ADR-0009), even
 * when `User.language` is `hi` or `pa`.
 */

const VERIFICATION_HOURS = EMAIL_VERIFICATION_TTL_MS / (60 * 60 * 1000);
const RESET_MINUTES = PASSWORD_RESET_TTL_MS / (60 * 1000);

/** @param {string} value */
export function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * The verification link. The token is in the URL fragment (decision B2), which browsers
 * never send to a server, so it cannot reach server or proxy logs.
 * @param {string} appBaseUrl
 * @param {string} token
 */
export function verificationLink(appBaseUrl, token) {
  return `${appBaseUrl}/verify-email#token=${encodeURIComponent(token)}`;
}

/**
 * @param {{ name: string, token: string, appBaseUrl: string }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function verificationEmail({ name, token, appBaseUrl }) {
  const link = verificationLink(appBaseUrl, token);
  const subject = 'Verify your AnnMitra email address';
  const text = [
    `Hello ${name},`,
    '',
    'Please confirm your email address by opening this link:',
    link,
    '',
    `The link works once and expires in ${VERIFICATION_HOURS} hours.`,
    'If you did not create an AnnMitra account, you can ignore this email.',
  ].join('\n');
  const html = [
    `<p>Hello ${escapeHtml(name)},</p>`,
    '<p>Please confirm your email address by opening this link:</p>',
    `<p><a href="${escapeHtml(link)}">Verify my email address</a></p>`,
    `<p>The link works once and expires in ${VERIFICATION_HOURS} hours.</p>`,
    '<p>If you did not create an AnnMitra account, you can ignore this email.</p>',
  ].join('\n');
  return { subject, text, html };
}

/**
 * Sent to the owner of an existing account when someone registers with that email
 * (PHASE-1 D8, decision B5). It contains no token and no link.
 * @returns {{ subject: string, text: string, html: string }}
 */
export function duplicateRegistrationNotice() {
  const subject = 'Someone tried to register with your email address';
  const lines = [
    'Hello,',
    'Someone just tried to create an AnnMitra account with this email address, which already has an account. No new account was created.',
    'If this was you, sign in to AnnMitra instead. If you have not verified your address yet, you can request a new verification email from the sign-in page.',
    'If this was not you, no action is needed. Your account has not been changed.',
  ];
  return {
    subject,
    text: lines.join('\n\n'),
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
  };
}

/**
 * The password-reset link, with the token in the URL fragment (as decision B2).
 * @param {string} appBaseUrl
 * @param {string} token
 */
export function passwordResetLink(appBaseUrl, token) {
  return `${appBaseUrl}/reset-password#token=${encodeURIComponent(token)}`;
}

/**
 * @param {{ name: string, token: string, appBaseUrl: string }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function passwordResetEmail({ name, token, appBaseUrl }) {
  const link = passwordResetLink(appBaseUrl, token);
  const subject = 'Reset your AnnMitra password';
  const text = [
    `Hello ${name},`,
    '',
    'Someone asked to reset the password of your AnnMitra account. To choose a new password, open this link:',
    link,
    '',
    `The link works once and expires in ${RESET_MINUTES} minutes. Resetting signs you out on every device.`,
    'If you did not ask for this, ignore this email. Your password has not been changed.',
  ].join('\n');
  const html = [
    `<p>Hello ${escapeHtml(name)},</p>`,
    '<p>Someone asked to reset the password of your AnnMitra account. To choose a new password, open this link:</p>',
    `<p><a href="${escapeHtml(link)}">Reset my password</a></p>`,
    `<p>The link works once and expires in ${RESET_MINUTES} minutes. Resetting signs you out on every device.</p>`,
    '<p>If you did not ask for this, ignore this email. Your password has not been changed.</p>',
  ].join('\n');
  return { subject, text, html };
}

/**
 * Sent after a successful password change (ADR-0013 §3). No token and no link.
 * @param {{ name: string }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function passwordChangedNotice({ name }) {
  const subject = 'Your AnnMitra password was changed';
  const lines = [
    `Hello ${name},`,
    'The password of your AnnMitra account was just changed. You stay signed in on the device you used; every other device was signed out.',
    'If you did not change your password, reset it now from the sign-in page and contact the AnnMitra team.',
  ];
  return {
    subject,
    text: lines.join('\n\n'),
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n'),
  };
}
