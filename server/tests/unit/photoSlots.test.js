import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PHOTO_SLOT_LIMITS,
  PhotoSlotsBusyError,
  createPhotoSlots,
} from '../../src/modules/donations/photoSlots.js';

/** A task that runs until `finish()` or `fail()` is called. */
function gate() {
  let finish;
  let fail;
  const done = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { task: () => done, finish, fail };
}
const reasonOf = (promise) =>
  promise.then(
    () => 'ran',
    (error) => (error instanceof PhotoSlotsBusyError ? error.reason : `other:${error.message}`),
  );
const idle = { pending: 0, active: 0, queued: 0, closed: false };

afterEach(() => vi.useRealTimers());

describe('createPhotoSlots (C1)', () => {
  it('defaults: 1 processing, 6 posts in progress (2 per donor), 15 s wait', () => {
    expect(PHOTO_SLOT_LIMITS).toEqual({
      maxActive: 1,
      maxPending: 6,
      maxPendingPerUser: 2,
      queueTimeoutMs: 15_000,
    });
    expect(createPhotoSlots().stats()).toEqual(idle);
  });

  it.each([
    [{ maxActive: 0 }],
    [{ maxActive: 1.5 }],
    [{ maxPending: 0 }],
    [{ maxPendingPerUser: 0 }],
    [{ maxPendingPerUser: 1.5 }],
    [{ queueTimeoutMs: 0 }],
  ])('rejects invalid limits %j', (limits) => {
    expect(() => createPhotoSlots(limits)).toThrow(TypeError);
  });

  describe('admission (tryEnter)', () => {
    it('admits maxPending posts, then refuses with too_many_posts', () => {
      const slots = createPhotoSlots({ maxPending: 2 });
      const leaves = [slots.tryEnter('donor-a'), slots.tryEnter('donor-a')];
      let refused;
      try {
        slots.tryEnter('donor-a');
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(PhotoSlotsBusyError);
      expect(refused.reason).toBe('too_many_posts');
      expect(slots.stats().pending).toBe(2);
      leaves[0]();
      expect(slots.stats().pending).toBe(1);
      expect(() => slots.tryEnter('donor-a')).not.toThrow();
    });

    it('leave is idempotent: calling it twice frees one place only', () => {
      const slots = createPhotoSlots({ maxPending: 2 });
      const leave = slots.tryEnter('donor-a');
      slots.tryEnter('donor-a');
      leave();
      leave();
      expect(slots.stats().pending).toBe(1);
    });
  });

  describe('per-donor admission (Finding 2)', () => {
    const reasonOfEnter = (slots, userId) => {
      try {
        slots.tryEnter(userId);
        return 'admitted';
      } catch (error) {
        return error instanceof PhotoSlotsBusyError ? error.reason : `other:${error.name}`;
      }
    };

    it('admits 2 posts from one donor by default, refuses the third, and still admits others', () => {
      const slots = createPhotoSlots();
      expect(reasonOfEnter(slots, 'a')).toBe('admitted');
      expect(reasonOfEnter(slots, 'a')).toBe('admitted');
      expect(reasonOfEnter(slots, 'a')).toBe('too_many_posts_for_user');
      expect(slots.pendingByUser()).toEqual({ a: 2 });
      expect(slots.stats().pending).toBe(2); // the refused post took nothing
      expect(reasonOfEnter(slots, 'b')).toBe('admitted');
      expect(reasonOfEnter(slots, 'c')).toBe('admitted');
      expect(slots.pendingByUser()).toEqual({ a: 2, b: 1, c: 1 });
      expect(slots.stats().pending).toBe(4);
    });

    it('one donor can no longer take every place: three donors are needed to fill six', () => {
      const slots = createPhotoSlots();
      for (const donor of ['a', 'a', 'b', 'b', 'c', 'c']) {
        expect(reasonOfEnter(slots, donor)).toBe('admitted');
      }
      expect(slots.stats().pending).toBe(6);
      expect(reasonOfEnter(slots, 'd')).toBe('too_many_posts'); // the overall limit is unchanged
    });

    it('checks shutdown, then the overall limit, then the donor limit', () => {
      const slots = createPhotoSlots({ maxPending: 2, maxPendingPerUser: 2 });
      slots.tryEnter('a');
      slots.tryEnter('a');
      // Both limits are reached for donor a: the overall one is reported.
      expect(reasonOfEnter(slots, 'a')).toBe('too_many_posts');
      const relaxed = createPhotoSlots({ maxPending: 3, maxPendingPerUser: 1 });
      relaxed.tryEnter('a');
      expect(reasonOfEnter(relaxed, 'a')).toBe('too_many_posts_for_user');
      relaxed.close();
      expect(reasonOfEnter(relaxed, 'a')).toBe('shutting_down');
      expect(reasonOfEnter(relaxed, 'b')).toBe('shutting_down');
    });

    it('leave frees both counts exactly once and drops a donor with none left', () => {
      const slots = createPhotoSlots();
      const first = slots.tryEnter('a');
      const second = slots.tryEnter('a');
      const other = slots.tryEnter('b');
      first();
      first(); // a second call changes nothing, for the donor or overall
      expect(slots.pendingByUser()).toEqual({ a: 1, b: 1 });
      expect(slots.stats().pending).toBe(2);
      expect(reasonOfEnter(slots, 'a')).toBe('admitted'); // the freed place is the donor's again
      second();
      other();
      expect(slots.pendingByUser()).toEqual({ a: 1 });
      expect(slots.stats().pending).toBe(1);
    });

    it('leaves no entry behind once every post has ended', () => {
      const slots = createPhotoSlots();
      const leaves = ['a', 'b', 'a', 'c'].map((donor) => slots.tryEnter(donor));
      leaves.forEach((leave) => leave());
      expect(slots.pendingByUser()).toEqual({});
      expect(slots.stats()).toEqual(idle);
    });

    it.each([[undefined], [''], [42], [null]])(
      'refuses to admit a post without a donor id (%j), counting nothing',
      (userId) => {
        const slots = createPhotoSlots();
        expect(() => slots.tryEnter(userId)).toThrow(TypeError);
        expect(slots.stats().pending).toBe(0);
        expect(slots.pendingByUser()).toEqual({});
      },
    );
  });

  describe('processing (run)', () => {
    it('never runs more than maxActive tasks at once, and starts waiters in arrival order', async () => {
      const slots = createPhotoSlots({ maxActive: 2, maxPending: 5, queueTimeoutMs: 60_000 });
      const gates = Array.from({ length: 5 }, gate);
      const started = [];
      const runs = gates.map((g, i) =>
        slots.run(() => {
          started.push(i);
          return g.task();
        }),
      );
      await Promise.resolve();
      expect(started).toEqual([0, 1]);
      expect(slots.stats()).toMatchObject({ active: 2, queued: 3 });
      gates[1].finish('b');
      await vi.waitFor(() => expect(started).toEqual([0, 1, 2]));
      gates[0].finish('a');
      gates[2].finish('c');
      await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4]));
      gates[3].finish('d');
      gates[4].finish('e');
      await expect(Promise.all(runs)).resolves.toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(slots.stats()).toEqual(idle);
    });

    it('bounds the queue even for callers that skip tryEnter', async () => {
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 1, queueTimeoutMs: 60_000 });
      const first = gate();
      const running = slots.run(first.task);
      const waiting = slots.run(async () => 'second');
      const third = vi.fn();
      expect(await reasonOf(slots.run(third))).toBe('too_many_posts');
      expect(third).not.toHaveBeenCalled();
      first.finish();
      await Promise.all([running, waiting]);
      expect(slots.stats()).toEqual(idle);
    });

    it('refuses a waiter with queue_timeout, removes it, and never runs it later', async () => {
      vi.useFakeTimers();
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 2, queueTimeoutMs: 1_000 });
      const first = gate();
      const running = slots.run(first.task);
      const late = vi.fn();
      const waiting = reasonOf(slots.run(late));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await waiting).toBe('queue_timeout');
      expect(slots.stats()).toMatchObject({ active: 1, queued: 0 });
      first.finish();
      await running;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(late).not.toHaveBeenCalled();
      expect(slots.stats()).toEqual(idle);
    });

    it('race: a release just before the deadline gives the waiter the slot, and its timer never fires', async () => {
      vi.useFakeTimers();
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 2, queueTimeoutMs: 1_000 });
      const first = gate();
      const running = slots.run(first.task);
      const waiting = reasonOf(slots.run(async () => 'ran'));
      await vi.advanceTimersByTimeAsync(999);
      first.finish();
      await running;
      expect(await waiting).toBe('ran');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(slots.stats()).toEqual(idle);
    });

    it('same moment: the deadline, scheduled first, refuses the waiter; the slot goes on, none leaked', async () => {
      // Fake timers run timers due at the same moment in the order they were created, so the
      // waiter's deadline (created at 0 ms) always fires before the release (created at 999 ms).
      // This pins that ordering; it is not a real-time race.
      vi.useFakeTimers();
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 3, queueTimeoutMs: 1_000 });
      const first = gate();
      const running = slots.run(first.task);
      const ran = vi.fn(async () => 'ran');
      const waiting = reasonOf(slots.run(ran));
      await vi.advanceTimersByTimeAsync(500);
      // Joins later, so its own deadline (1 500 ms) is not the one being raced.
      const behind = reasonOf(slots.run(async () => 'behind'));
      await vi.advanceTimersByTimeAsync(499);
      setTimeout(() => first.finish(), 1); // due at the same moment as the first waiter's deadline
      await vi.advanceTimersByTimeAsync(1);
      await running;
      expect(await waiting).toBe('queue_timeout');
      expect(ran).not.toHaveBeenCalled();
      // The freed slot goes to the waiter behind, and every slot is returned.
      expect(await behind).toBe('ran');
      expect(slots.stats()).toEqual(idle);
    });

    it('frees the slot when a task throws synchronously', async () => {
      const slots = createPhotoSlots({ maxActive: 1 });
      const result = await reasonOf(
        slots.run(() => {
          throw new Error('sync failure');
        }),
      );
      expect(result).toBe('other:sync failure');
      expect(slots.stats()).toEqual(idle);
    });

    it('frees the slot when a task rejects, passes the error through, and serves the next waiter', async () => {
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 1, queueTimeoutMs: 60_000 });
      const failing = gate();
      const running = reasonOf(slots.run(failing.task));
      const next = slots.run(async () => 'next ran');
      failing.fail(new Error('decode failed'));
      expect(await running).toBe('other:decode failed');
      await expect(next).resolves.toBe('next ran');
      expect(slots.stats()).toEqual(idle);
    });
  });

  describe('shutdown (close)', () => {
    it('refuses waiting and new posts at once, lets a running task end, and clears timers', async () => {
      vi.useFakeTimers();
      const slots = createPhotoSlots({ maxActive: 1, maxPending: 3, queueTimeoutMs: 1_000 });
      const first = gate();
      const running = slots.run(first.task);
      const late = vi.fn();
      const waiting = reasonOf(slots.run(late));
      const leave = slots.tryEnter('donor-a');

      expect(() => slots.assertOpen()).not.toThrow();
      slots.close();
      expect(() => slots.assertOpen()).toThrow(PhotoSlotsBusyError);
      expect(await waiting).toBe('shutting_down');
      expect(vi.getTimerCount()).toBe(0);
      expect(await reasonOf(slots.run(vi.fn()))).toBe('shutting_down');
      let refused;
      try {
        slots.tryEnter('donor-a');
      } catch (error) {
        refused = error.reason;
      }
      expect(refused).toBe('shutting_down');

      first.finish('finished');
      await expect(running).resolves.toBe('finished');
      leave();
      expect(late).not.toHaveBeenCalled();
      expect(slots.stats()).toEqual({ ...idle, closed: true });
      slots.close(); // a second close is harmless
      expect(slots.stats()).toEqual({ ...idle, closed: true });
    });
  });
});
