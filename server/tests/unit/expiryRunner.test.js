import { describe, expect, it, vi } from 'vitest';
import { createExpiryRunner } from '../../src/modules/donations/expiryRunner.js';

const NOW = new Date('2027-01-15T10:00:00Z');
const logger = () => ({ info: vi.fn(), error: vi.fn() });

describe('createExpiryRunner', () => {
  it('expires every due donation once and reports the summary', async () => {
    const log = logger();
    const expireOne = vi.fn(async () => true);
    const runner = createExpiryRunner({
      findDue: async () => [{ _id: 'a' }, { _id: 'b' }],
      expireOne,
      now: () => NOW,
      logger: log,
    });
    expect(await runner.runOnce()).toEqual({ due: 2, expired: 2, skipped: 0, failed: 0 });
    expect(expireOne).toHaveBeenCalledWith('a', NOW);
    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'donation_expiry_run', expired: 2 }),
      expect.any(String),
    );
  });

  it('counts a donation another runner already expired as skipped (idempotent)', async () => {
    const runner = createExpiryRunner({
      findDue: async () => [{ _id: 'a' }],
      expireOne: async () => false,
      now: () => NOW,
      logger: logger(),
    });
    expect(await runner.runOnce()).toMatchObject({ expired: 0, skipped: 1 });
  });

  it('isolates one failure, logs only the id and error name, and continues', async () => {
    const log = logger();
    const runner = createExpiryRunner({
      findDue: async () => [{ _id: 'a' }, { _id: 'b' }],
      expireOne: async (id) => {
        if (id === 'a')
          throw Object.assign(new Error('secret address 12 MG Road'), { name: 'MongoServerError' });
        return true;
      },
      now: () => NOW,
      logger: log,
    });
    expect(await runner.runOnce()).toEqual({ due: 2, expired: 1, skipped: 0, failed: 1 });
    const logged = JSON.stringify(log.error.mock.calls);
    expect(logged).toContain('MongoServerError');
    expect(logged).not.toContain('MG Road');
  });

  it('survives a failing query and reports it', async () => {
    const runner = createExpiryRunner({
      findDue: async () => {
        throw new Error('down');
      },
      expireOne: async () => true,
      now: () => NOW,
      logger: logger(),
    });
    expect(await runner.runOnce()).toEqual({ due: 0, expired: 0, skipped: 0, failed: 1 });
  });

  it('never processes more than batchLimit, even if the query returns more', async () => {
    const expireOne = vi.fn(async () => true);
    const runner = createExpiryRunner({
      findDue: async () => Array.from({ length: 10 }, (_, i) => ({ _id: i })),
      expireOne,
      now: () => NOW,
      batchLimit: 3,
      logger: logger(),
    });
    await runner.runOnce();
    expect(expireOne).toHaveBeenCalledTimes(3);
  });

  it('does not overlap runs in one process', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const runner = createExpiryRunner({
      findDue: async () => {
        await gate;
        return [];
      },
      expireOne: async () => true,
      now: () => NOW,
      logger: logger(),
    });
    const first = runner.runOnce();
    expect(await runner.runOnce()).toBeNull();
    release();
    expect(await first).toMatchObject({ failed: 0 });
  });

  it('refuses an invalid clock and invalid configuration', async () => {
    const runner = createExpiryRunner({
      findDue: vi.fn(),
      expireOne: vi.fn(),
      now: () => new Date('nope'),
      logger: logger(),
    });
    expect(await runner.runOnce()).toMatchObject({ failed: 1 });
    expect(() => createExpiryRunner({ logger: logger() })).toThrow(TypeError);
    expect(() =>
      createExpiryRunner({ findDue() {}, expireOne() {}, batchLimit: 0, logger: logger() }),
    ).toThrow(TypeError);
  });
});
