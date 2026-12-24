/*
 * Process-wide limits on donation photo posts (C1).
 *
 * `sharp` decodes in Node's thread pool (4 threads by default), so up to 4 photos can decode at
 * once, and every post holds up to 4 × 5 MiB of uploaded photos in memory from the moment
 * multer reads it. Two limits keep that bounded, whoever is posting:
 *
 * - `tryEnter` admits at most `maxPending` posts in progress (uploading, waiting or
 *   processing), and at most `maxPendingPerUser` of them from one donor, so one account cannot
 *   hold every place (PHASE-4 §6, Finding 2). The route calls it before multer reads the body, so
 *   a refused post holds no upload in memory.
 * - `run` lets `maxActive` posts process their photos at a time. A post waits at most
 *   `queueTimeoutMs` for its turn, then is refused.
 *
 * `close` is for shutdown. `server.js` forces the process to exit 10 s after the signal, and a
 * post can take longer than that (up to 10 s per photo to process, 30 s per photo to store),
 * so posts are not left to run on: new and waiting posts are refused at once, and a post already
 * processing or storing stops at its next photo (`assertOpen`), its stored photos are removed,
 * and it is refused. Only work already under way on one photo, or the final database write,
 * can still be cut off by the forced exit; that never leaves a partial listing, at worst orphan
 * photos that `findOrphanPhotos` reports. A refused post has stored nothing, so the donor can
 * retry.
 *
 * The limits are per Node process: memory runs out per process, and production runs one API
 * instance (ARCHITECTURE.md). No shared store is needed.
 */

/** Defaults for one API process (C1). @readonly */
export const PHOTO_SLOT_LIMITS = Object.freeze({
  maxActive: 1,
  maxPending: 6,
  maxPendingPerUser: 2,
  queueTimeoutMs: 15_000,
});

/**
 * A post refused because the server is busy or shutting down. `reason` is `too_many_posts`
 * (every place is taken), `too_many_posts_for_user` (this donor already has
 * `maxPendingPerUser` posts in progress), `queue_timeout` or `shutting_down`.
 */
export class PhotoSlotsBusyError extends Error {
  /** @param {'too_many_posts' | 'too_many_posts_for_user' | 'queue_timeout' | 'shutting_down'} reason */
  constructor(reason) {
    super(`Photo processing is busy: ${reason}`);
    this.name = 'PhotoSlotsBusyError';
    this.reason = reason;
  }
}

/**
 * @param {{ maxActive?: number, maxPending?: number, maxPendingPerUser?: number,
 *   queueTimeoutMs?: number }} [limits]
 */
export function createPhotoSlots({
  maxActive = PHOTO_SLOT_LIMITS.maxActive,
  maxPending = PHOTO_SLOT_LIMITS.maxPending,
  maxPendingPerUser = PHOTO_SLOT_LIMITS.maxPendingPerUser,
  queueTimeoutMs = PHOTO_SLOT_LIMITS.queueTimeoutMs,
} = {}) {
  if (!Number.isInteger(maxActive) || maxActive < 1) throw new TypeError('maxActive must be ≥ 1');
  if (!Number.isInteger(maxPending) || maxPending < 1) {
    throw new TypeError('maxPending must be ≥ 1');
  }
  if (!Number.isInteger(maxPendingPerUser) || maxPendingPerUser < 1) {
    throw new TypeError('maxPendingPerUser must be ≥ 1');
  }
  if (!Number.isInteger(queueTimeoutMs) || queueTimeoutMs < 1) {
    throw new TypeError('queueTimeoutMs must be ≥ 1');
  }

  let closed = false;
  let pending = 0;
  let active = 0;
  /** Posts in progress per donor; a donor with none has no entry. @type {Map<string, number>} */
  const pendingByUser = new Map();
  /** @type {Array<{ resolve: () => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  const waiting = [];

  /**
   * Admit one post by `userId`, or throw `PhotoSlotsBusyError`. Returns `leave`, to call once
   * the post no longer holds memory; calling it again does nothing.
   *
   * The checks and both counts change in one synchronous step, so posts arriving together can
   * never take more places than either limit allows. Nothing is counted for a refused post.
   * @param {string} userId the authenticated donor (`req.auth.userId`); required, as a post
   *   counted for nobody would escape the per-donor limit
   * @returns {() => void}
   */
  function tryEnter(userId) {
    if (typeof userId !== 'string' || userId === '') {
      throw new TypeError("tryEnter needs the donor's user id");
    }
    if (closed) throw new PhotoSlotsBusyError('shutting_down');
    if (pending >= maxPending) throw new PhotoSlotsBusyError('too_many_posts');
    const held = pendingByUser.get(userId) ?? 0;
    if (held >= maxPendingPerUser) throw new PhotoSlotsBusyError('too_many_posts_for_user');
    pending += 1;
    pendingByUser.set(userId, held + 1);
    let left = false;
    return () => {
      if (left) return;
      left = true;
      pending -= 1;
      const remaining = pendingByUser.get(userId) - 1;
      if (remaining === 0) pendingByUser.delete(userId);
      else pendingByUser.set(userId, remaining);
    };
  }

  function acquire() {
    if (closed) return Promise.reject(new PhotoSlotsBusyError('shutting_down'));
    if (active < maxActive) {
      active += 1;
      return Promise.resolve();
    }
    // Admission already bounds the queue; this also bounds callers that skip `tryEnter`.
    if (waiting.length >= maxPending) {
      return Promise.reject(new PhotoSlotsBusyError('too_many_posts'));
    }
    return new Promise((resolve, reject) => {
      const entry = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = waiting.indexOf(entry);
          if (index === -1) return; // already given a slot or refused by `close`
          waiting.splice(index, 1);
          reject(new PhotoSlotsBusyError('queue_timeout'));
        }, queueTimeoutMs),
      };
      waiting.push(entry);
    });
  }

  function release() {
    const next = waiting.shift();
    if (next) {
      // Hand the slot straight to the oldest waiter: `active` is unchanged, so no newer post
      // can take it first.
      clearTimeout(next.timer);
      next.resolve();
    } else {
      active -= 1;
    }
  }

  return {
    tryEnter,
    /**
     * Run `task` when a processing slot is free; the slot is freed however `task` ends.
     * @template T
     * @param {() => T | Promise<T>} task
     * @returns {Promise<T>}
     */
    async run(task) {
      await acquire();
      try {
        return await task();
      } finally {
        release();
      }
    },
    /** Throw `PhotoSlotsBusyError('shutting_down')` once `close` has been called. */
    assertOpen() {
      if (closed) throw new PhotoSlotsBusyError('shutting_down');
    },
    /** Shutdown: refuse new and waiting posts; running posts stop at their next `assertOpen`. */
    close() {
      closed = true;
      for (const entry of waiting.splice(0)) {
        clearTimeout(entry.timer);
        entry.reject(new PhotoSlotsBusyError('shutting_down'));
      }
    },
    stats: () => ({ pending, active, queued: waiting.length, closed }),
    /** Posts in progress per donor, as a snapshot; donors with none are absent. */
    pendingByUser: () => Object.fromEntries(pendingByUser),
  };
}
