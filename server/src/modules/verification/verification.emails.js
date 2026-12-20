import { escapeHtml } from '../auth/auth.emails.js';

/*
 * Verification decision emails (PHASE-3 §8). English only until another locale is
 * published (ADR-0009).
 */

/**
 * @param {{ name: string, subjectLabel: string, approved: boolean, reason?: string,
 *   appBaseUrl: string, path: string }} input
 * @returns {{ subject: string, text: string, html: string }}
 */
export function verificationDecisionEmail({
  name,
  subjectLabel,
  approved,
  reason,
  appBaseUrl,
  path,
}) {
  const link = `${appBaseUrl}${path}`;
  const subject = approved
    ? `Your AnnMitra ${subjectLabel} is verified`
    : `Your AnnMitra ${subjectLabel} needs changes`;
  const lines = approved
    ? [`An AnnMitra administrator has verified your ${subjectLabel}.`]
    : [
        `An AnnMitra administrator could not verify your ${subjectLabel}.`,
        `Reason: ${reason}`,
        'You can update your details and documents and submit again.',
      ];
  const text = [`Hello ${name},`, '', ...lines, '', link].join('\n');
  const html = [
    `<p>Hello ${escapeHtml(name)},</p>`,
    ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
    `<p><a href="${escapeHtml(link)}">Open AnnMitra</a></p>`,
  ].join('\n');
  return { subject, text, html };
}
