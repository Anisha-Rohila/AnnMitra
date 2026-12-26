import { useEffect, useMemo, useState } from 'react';
import { COUNTDOWN_LABELS, LABELS } from './copy.js';

/** Coarse steps announced to screen readers (PHASE-4 §8); the visible text updates each second. */
const ANNOUNCE_STEPS_MS = [10, 30, 60].map((m) => m * 60_000);
const HOUR_MS = 3_600_000;

/**
 * Remaining time as "2 h 05 min" or "4 min 09 s". Pure, for tests.
 * @param {number} ms
 */
export function formatRemaining(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hours > 0) return COUNTDOWN_LABELS.hoursMinutes(hours, pad(minutes));
  return COUNTDOWN_LABELS.minutesSeconds(minutes, pad(seconds));
}

/**
 * Upper bound announced to screen readers: the smallest step above `ms` (10, 30 or 60 min, then
 * whole hours), so "less than <bound> left" is always true and changes only when a step is
 * crossed. 0 once the time has passed.
 * @param {number} ms
 */
export function announceBound(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  if (ms >= HOUR_MS) return (Math.floor(ms / HOUR_MS) + 1) * HOUR_MS;
  return ANNOUNCE_STEPS_MS.find((step) => ms < step);
}

/** "1 h", "3 h", "30 min" for an announce bound. */
export function formatBound(ms) {
  return ms >= HOUR_MS
    ? COUNTDOWN_LABELS.hours(ms / HOUR_MS)
    : COUNTDOWN_LABELS.minutes(ms / 60_000);
}

/**
 * Countdown to the donor-declared use-by time (ADR-0015 D15). `serverTime` and the local
 * receive time give a clock offset, so a wrong device clock does not shift the countdown.
 * It is a display of the donor's declaration, never a statement that the food is safe.
 *
 * @param {{ safeUntil: string, serverTime: string, receivedAt?: number, now?: () => number }} props
 */
export function Countdown({ safeUntil, serverTime, receivedAt, now = Date.now }) {
  const offset = useMemo(() => {
    const server = Date.parse(serverTime);
    return Number.isFinite(server) ? server - (receivedAt ?? now()) : 0;
    // The offset is fixed for one server response.
  }, [serverTime, receivedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const target = Date.parse(safeUntil);
  const [remaining, setRemaining] = useState(() => target - (now() + offset));

  useEffect(() => {
    const tick = () => setRemaining(target - (now() + offset));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target, offset, now]);

  const text = Number.isFinite(target) ? formatRemaining(remaining) : null;
  const announcement = text
    ? COUNTDOWN_LABELS.announce(LABELS.safeUntil, formatBound(announceBound(remaining)))
    : LABELS.expired;

  return (
    <div>
      <p className="text-sm text-ink-muted">{LABELS.safeUntil}</p>
      <p className="font-semibold tabular-nums text-ink" aria-hidden="true">
        {text ?? LABELS.expired}
      </p>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
