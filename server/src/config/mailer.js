import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

/**
 * Where development emails are written when no SMTP server is configured (decision B1).
 * The folder is git-ignored: verification links contain tokens.
 */
export const DEFAULT_DEV_MAIL_DIR = fileURLToPath(new URL('../../../.dev-mail', import.meta.url));

/** Sender address for development files, which are never delivered. */
const DEV_FROM = 'AnnMitra (development) <no-reply@localhost>';

/** nodemailer timeouts, so a stuck SMTP server cannot hold a send forever. */
export const SMTP_TIMEOUTS = Object.freeze({
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
});

/**
 * @typedef {{ to: string, subject: string, text: string, html?: string }} EmailMessage
 * @typedef {{ send: (message: EmailMessage) => Promise<void>, outbox?: EmailMessage[] }} Mailer
 */

/**
 * In-memory mailer: messages are kept in `outbox` and never leave the process. Used by
 * `NODE_ENV=test` and as the `createApp()` default (decision B4).
 * @returns {Mailer & { outbox: EmailMessage[] }}
 */
export function createMemoryMailer() {
  const outbox = [];
  return {
    outbox,
    async send(message) {
      outbox.push({ ...message });
    },
  };
}

/**
 * nodemailer SMTP options from config: implicit TLS on port 465, required STARTTLS
 * otherwise, so credentials and tokens never cross the network in clear text.
 * @param {{ host: string, port: number, user: string, pass: string }} smtp
 */
export function smtpTransportOptions(smtp) {
  const implicitTls = smtp.port === 465;
  return {
    host: smtp.host,
    port: smtp.port,
    secure: implicitTls,
    requireTLS: !implicitTls,
    auth: { user: smtp.user, pass: smtp.pass },
    ...SMTP_TIMEOUTS,
  };
}

/**
 * Create the mailer for the environment (PHASE-1 D10):
 * - SMTP when configured (always in production; optional in development);
 * - `NODE_ENV=test` without SMTP: in-memory outbox;
 * - development without SMTP: one `.eml` file per message in `devMailDir`.
 *
 * Message contents (recipient, subject, body, links) are never logged.
 *
 * @param {{ nodeEnv: string, smtp: { host: string, port: number, user: string,
 *   pass: string, from: string } | null }} config
 * @param {import('pino').Logger} logger
 * @param {{ devMailDir?: string }} [options]
 * @returns {Mailer}
 */
export function createMailer(config, logger, { devMailDir = DEFAULT_DEV_MAIL_DIR } = {}) {
  if (config.smtp) {
    const transport = nodemailer.createTransport(smtpTransportOptions(config.smtp));
    const from = config.smtp.from;
    return {
      async send(message) {
        await transport.sendMail({ from, ...message });
      },
    };
  }

  if (config.nodeEnv === 'test') return createMemoryMailer();

  if (config.nodeEnv === 'development') {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    return {
      async send(message) {
        const info = await transport.sendMail({ from: DEV_FROM, ...message });
        await mkdir(devMailDir, { recursive: true });
        const file = `${Date.now()}-${randomBytes(4).toString('hex')}.eml`;
        await writeFile(join(devMailDir, file), info.message);
        logger.info({ event: 'dev_email_written', file }, 'Development email written to file');
      },
    };
  }

  // parseEnv already refuses production without SMTP; this guards direct callers.
  throw new Error('SMTP settings are required in production');
}
