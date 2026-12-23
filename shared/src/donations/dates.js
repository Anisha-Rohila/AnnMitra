import { USE_BY_CUTOFF_POLICIES } from './constants.js';

/*
 * Calendar-date handling for label dates (ADR-0015 D10). India uses one time zone,
 * Asia/Kolkata (UTC+05:30), with no daylight saving, so a fixed offset is exact and no date
 * library is needed.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse a real calendar date `YYYY-MM-DD` (no time, no offset).
 * @param {unknown} value
 * @returns {{ year: number, month: number, day: number } | null} null when not a real date
 */
export function parseCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const match = CALENDAR_DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 2000 || year > 2999) return null;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null;
  return { year, month, day };
}

/**
 * The instant at which `useBy` stops being acceptable, under an explicit cut-off policy
 * (ADR-0015 Q12, `start_of_day` approved 2026-12-22; the caller still passes it explicitly).
 * @param {string} useBy calendar date `YYYY-MM-DD`
 * @param {string} policy one of `USE_BY_CUTOFF_POLICIES`
 * @returns {Date | null} null when `useBy` is not a real calendar date
 * @throws {TypeError} when the policy is missing or unknown (a programming error)
 */
export function useByLimit(useBy, policy) {
  if (!Object.values(USE_BY_CUTOFF_POLICIES).includes(policy)) {
    throw new TypeError('A Use-by cut-off policy is required');
  }
  const date = parseCalendarDate(useBy);
  if (date === null) return null;
  const startOfDayIst = Date.UTC(date.year, date.month - 1, date.day) - IST_OFFSET_MS;
  return new Date(
    policy === USE_BY_CUTOFF_POLICIES.START_OF_DAY ? startOfDayIst : startOfDayIst + DAY_MS,
  );
}
