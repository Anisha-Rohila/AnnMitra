/*
 * Process-wide limits on donation photo posts (C1).
 *
 * `sharp` decodes in Node's thread pool (4 threads by default), so up to 4 photos can decode at
 * once, and every post holds up to 4 × 5 MiB of uploaded photos in memory from the moment
 * multer reads it. Two limits keep that bounded, whoever is posting:
 *
 * - `tryEnter` admits at most `maxPending` posts in progress (uploading, waiting or
 *   processing). The route calls it before multer reads the body, so a refused post holds no
 *   upload in memory.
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
  queueTimeoutMs: 15_000,
});

/**
 * A post refused because the server is busy or shutting down. `reason` is `too_many_posts`,
 * `queue_timeout` or `shutting_down`.
 */
export class PhotoSlotsBusyError extends Error {
  /** @param {'too_many_posts' | 'queue_timeout' | 'shutting_down'} reason */
  constructor(reason) {
    super(`Photo processing is busy: ${reason}`);
    this.name = 'PhotoSlotsBusyError';
    this.reason = reason;
  }
}

/**
 * @param {{ maxActive?: number, maxPending?: number, queueTimeoutMs?: number }} [limits]
 */
export function createPhotoSlots({
  maxActive = PHOTO_SLOT_LIMITS.maxActive,
  maxPending = PHOTO_SLOT_LIMITS.maxPending,
  queueTimeoutMs = PHOTO_SLOT_LIMITS.queueTimeoutMs,
} = {}) {
  if (!Number.isInteger(maxActive) || maxActive < 1) throw new TypeError('maxActive must be ≥ 1');
  if (!Number.isInteger(maxPending) || maxPending < 1) {
    throw new TypeError('maxPending must be ≥ 1');
  }
  if (!Number.isInteger(queueTimeoutMs) || queueTimeoutMs < 1) {
    throw new TypeError('queueTimeoutMs must be ≥ 1');
  }

  let closed = false;
  let pending = 0;
  let active = 0;
  /** @type {Array<{ resolve: () => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
  const waiting = [];

  /**
   * Admit one post, or throw `PhotoSlotsBusyError`. Returns `leave`, to call once the post no
   * longer holds memory; calling it again does nothing.
   * @returns {() => void}
   */
  function tryEnter() {
    if (closed) throw new PhotoSlotsBusyError('shutting_down');
    if (pending >= maxPending) throw new PhotoSlotsBusyError('too_many_posts');
    pending += 1;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      pending -= 1;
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
  };
}
