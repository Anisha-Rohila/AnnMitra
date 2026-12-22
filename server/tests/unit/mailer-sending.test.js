import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DEV_MAIL_DIR,
  SMTP_TIMEOUTS,
  createMailer,
  createMemoryMailer,
  smtpTransportOptions,
} from '../../src/config/mailer.js';
import { createBackgroundSender } from '../../src/modules/auth/backgroundSend.js';
import { closeGracefully } from '../../src/utils/shutdown.js';
import { captureLogger } from '../helpers/logs.js';

const SECRET_TOKEN = 'tok-SECRET-abc123';
const RECIPIENT = 'private.person@example.org';
const MESSAGE = Object.freeze({
  to: RECIPIENT,
  subject: `Verify ${SECRET_TOKEN}`,
  text: `https://a.example/verify-email#token=${SECRET_TOKEN}`,
});

/** Fail the test if any promise rejection goes unhandled while `fn` runs. */
async function withoutUnhandledRejections(fn) {
  const unhandled = [];
  const listener = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', listener);
  try {
    await fn();
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', listener);
  }
  expect(unhandled).toEqual([]);
}

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('createMailer', () => {
  let dir;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('NODE_ENV=test without SMTP returns an in-memory outbox and writes no file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'annmitra-mail-'));
    const devMailDir = join(dir, 'should-not-exist');
    const { logger } = captureLogger();
    const mailer = createMailer({ nodeEnv: 'test', smtp: null }, logger, { devMailDir });
    await mailer.send(MESSAGE);
    expect(mailer.outbox).toEqual([MESSAGE]);
    expect(existsSync(devMailDir)).toBe(false);
  });

  it('development without SMTP writes an .eml file and logs only its file name', async () => {
    dir = mkdtempSync(join(tmpdir(), 'annmitra-mail-'));
    const devMailDir = join(dir, '.dev-mail');
    const { logger, lines } = captureLogger();
    const mailer = createMailer({ nodeEnv: 'development', smtp: null }, logger, { devMailDir });

    await mailer.send(MESSAGE);

    const files = readdirSync(devMailDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d+-[0-9a-f]{8}\.eml$/);
    const eml = readFileSync(join(devMailDir, files[0]), 'utf8');
    expect(eml).toContain(SECRET_TOKEN);
    expect(eml).toContain(RECIPIENT);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ event: 'dev_email_written', file: files[0] });
    expect(lines[0]).not.toContain(SECRET_TOKEN);
    expect(lines[0]).not.toContain(RECIPIENT);
  });

  it('the default development folder is the git-ignored .dev-mail at the repository root', () => {
    expect(DEFAULT_DEV_MAIL_DIR.replaceAll('\\', '/')).toMatch(/\/\.dev-mail$/);
  });

  it('refuses production without SMTP', () => {
    expect(() =>
      createMailer({ nodeEnv: 'production', smtp: null }, captureLogger().logger),
    ).toThrow(/SMTP settings are required/);
  });

  it('builds SMTP options with TLS and timeouts', () => {
    const smtp = { host: 'smtp.example.org', user: 'u', pass: 'p' };
    expect(smtpTransportOptions({ ...smtp, port: 465 })).toMatchObject({
      secure: true,
      requireTLS: false,
      ...SMTP_TIMEOUTS,
    });
    expect(smtpTransportOptions({ ...smtp, port: 587 })).toMatchObject({
      secure: false,
      requireTLS: true,
      auth: { user: 'u', pass: 'p' },
      ...SMTP_TIMEOUTS,
    });
  });

  it('uses SMTP when configured, also in development', () => {
    const mailer = createMailer(
      {
        nodeEnv: 'development',
        smtp: { host: 'smtp.example.org', port: 587, user: 'u', pass: 'p', from: 'a@b.org' },
      },
      captureLogger().logger,
    );
    expect(mailer.outbox).toBeUndefined();
  });
});

describe('createBackgroundSender', () => {
  it('sends without the caller awaiting, and resolves true', async () => {
    const mailer = createMemoryMailer();
    const sender = createBackgroundSender({ mailer, logger: captureLogger().logger });
    await expect(sender.send(MESSAGE, 'verification')).resolves.toBe(true);
    expect(mailer.outbox).toHaveLength(1);
    expect(sender.pendingCount).toBe(0);
  });

  it.each([
    [
      'an SMTP rejection',
      async () => {
        const error = new Error(`550 mailbox ${RECIPIENT} unavailable ${SECRET_TOKEN}`);
        error.code = 'EENVELOPE';
        error.responseCode = 550;
        error.response = `550 ${RECIPIENT}`;
        throw error;
      },
    ],
    [
      'a synchronous throw',
      () => {
        throw new Error(`boom ${RECIPIENT}`);
      },
    ],
    ['a rejected non-Error', () => Promise.reject(`text ${SECRET_TOKEN}`)],
  ])('%s: never rejects, no unhandled rejection, safe log only', async (label, send) => {
    const { logger, lines } = captureLogger();
    const sender = createBackgroundSender({ mailer: { send }, logger });
    await withoutUnhandledRejections(async () => {
      await expect(sender.send(MESSAGE, 'verification')).resolves.toBe(false);
    });
    expect(lines).toHaveLength(1);
    const log = JSON.parse(lines[0]);
    expect(log).toMatchObject({ level: 50, event: 'email_send_failed', kind: 'verification' });
    expect(
      Object.keys(log.err).every((key) => ['name', 'code', 'responseCode'].includes(key)),
    ).toBe(true);
    expect(lines[0]).not.toContain(RECIPIENT);
    expect(lines[0]).not.toContain(SECRET_TOKEN);
    expect(lines[0]).not.toMatch(/mailbox|boom|subject|text/i);
  });

  it('keeps the SMTP error code and response code', async () => {
    const { logger, lines } = captureLogger();
    const error = Object.assign(new Error('x'), { code: 'EAUTH', responseCode: 535 });
    const sender = createBackgroundSender({
      mailer: { send: () => Promise.reject(error) },
      logger,
    });
    await sender.send(MESSAGE, 'duplicate_notice');
    expect(JSON.parse(lines[0]).err).toEqual({ name: 'Error', code: 'EAUTH', responseCode: 535 });
  });

  describe('drain', () => {
    it('returns at once when nothing is pending', async () => {
      const sender = createBackgroundSender({
        mailer: createMemoryMailer(),
        logger: captureLogger().logger,
      });
      await expect(sender.drain(1000)).resolves.toEqual({ completed: true, dropped: 0 });
    });

    it('waits for pending sends, including ones started while draining', async () => {
      const first = deferred();
      const second = deferred();
      const queue = [first, second];
      const mailer = { send: () => queue.shift().promise };
      const sender = createBackgroundSender({ mailer, logger: captureLogger().logger });

      sender.send(MESSAGE, 'verification');
      const draining = sender.drain(5000);
      sender.send(MESSAGE, 'verification');
      first.resolve();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(sender.pendingCount).toBe(1);
      second.resolve();

      await expect(draining).resolves.toEqual({ completed: true, dropped: 0 });
      expect(sender.pendingCount).toBe(0);
    });

    it('stops at the timeout, reports dropped sends by count only, and never rejects', async () => {
      const never = deferred();
      const { logger, lines } = captureLogger();
      const sender = createBackgroundSender({ mailer: { send: () => never.promise }, logger });
      sender.send(MESSAGE, 'verification');

      vi.useFakeTimers();
      let result;
      try {
        const draining = sender.drain(5000);
        await vi.advanceTimersByTimeAsync(5000);
        result = await draining;
      } finally {
        vi.useRealTimers();
      }
      expect(result).toEqual({ completed: false, dropped: 1 });
      expect(JSON.parse(lines[0])).toMatchObject({ event: 'email_drain_timeout', dropped: 1 });
      expect(lines[0]).not.toContain(RECIPIENT);

      // The dropped send failing later is still handled: no unhandled rejection.
      await withoutUnhandledRejections(async () => {
        never.reject(new Error('late failure'));
      });
    });
  });
});

describe('closeGracefully', () => {
  it('closes the server, then drains emails, then closes the database', async () => {
    const order = [];
    const pendingSend = deferred();
    const sender = createBackgroundSender({
      mailer: {
        send: async () => {
          await pendingSend.promise;
          order.push('email sent');
        },
      },
      logger: captureLogger().logger,
    });
    sender.send(MESSAGE, 'verification');

    const result = closeGracefully({
      closeServer: async () => {
        order.push('server closed');
        setTimeout(() => pendingSend.resolve(), 10);
      },
      emailSender: sender,
      disconnectDB: async () => {
        order.push('db closed');
      },
      logger: captureLogger().logger,
      drainTimeoutMs: 1000,
    });

    await expect(result).resolves.toEqual({ emailsDropped: 0, dbClosed: true });
    expect(order).toEqual(['server closed', 'email sent', 'db closed']);
  });

  it('closes the database after the drain timeout even if a send never finishes', async () => {
    const order = [];
    const never = deferred();
    const { logger, lines } = captureLogger();
    const sender = createBackgroundSender({ mailer: { send: () => never.promise }, logger });
    sender.send(MESSAGE, 'verification');

    await withoutUnhandledRejections(async () => {
      const result = await closeGracefully({
        closeServer: async () => {},
        emailSender: sender,
        disconnectDB: async () => {
          order.push('db closed');
        },
        logger,
        drainTimeoutMs: 30,
      });
      expect(result).toEqual({ emailsDropped: 1, dbClosed: true });
      never.reject(Object.assign(new Error(`late ${RECIPIENT}`), { code: 'ETIMEDOUT' }));
    });

    expect(order).toEqual(['db closed']);
    expect(lines.join('\n')).not.toContain(RECIPIENT);
    expect(lines.join('\n')).not.toContain(SECRET_TOKEN);
  });

  it('never rejects when a step fails, and logs only fixed fields', async () => {
    const { logger, lines } = captureLogger();
    await withoutUnhandledRejections(async () => {
      const result = await closeGracefully({
        closeServer: async () => {
          throw new Error(`server ${SECRET_TOKEN}`);
        },
        emailSender: {
          drain: async () => {
            throw new Error(`drain ${SECRET_TOKEN}`);
          },
        },
        disconnectDB: async () => {
          throw new Error(`mongodb://admin:${SECRET_TOKEN}@host`);
        },
        logger,
      });
      expect(result).toEqual({ emailsDropped: 0, dbClosed: false });
    });
    expect(lines.map((line) => JSON.parse(line).event)).toEqual([
      'server_close_failed',
      'email_drain_failed',
      'db_close_failed',
    ]);
    expect(lines.join('\n')).not.toContain(SECRET_TOKEN);
  });
});
