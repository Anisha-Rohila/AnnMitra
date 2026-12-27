import { PHASE5_SCORING } from './constants.js';

/*
 * Phase 5 candidate scoring (ARCHITECTURE §4.2 with ADR-0016 decision 18). Pure.
 * score = w.D·D + w.C·C + w.U·U + w.R·R + w.N·N, each factor in [0, 1].
 * - R is fixed at 0.5 for every NGO (P7).
 * - N is beneficiaries ÷ servings received in the last 7 days, min-max normalised across the
 *   candidates that have such history; an NGO with none gets 0.5 (P5).
 */

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/**
 * Hard filters and factors for one candidate (ARCHITECTURE §4.2). Returns null when the
 * candidate fails a hard filter (outside the radius, not feasible, no capacity left).
 * @param {{ distanceKm: number, remainingCapacity: number | null }} candidate
 * @param {{ servings: number, safeMinutes: number, radiusKm: number, avgSpeedKmh: number,
 *   handlingBufferMinutes: number }} context
 */
export function candidateFactors(candidate, context) {
  const { distanceKm, remainingCapacity } = candidate;
  const { servings, safeMinutes, radiusKm, avgSpeedKmh, handlingBufferMinutes } = context;
  if (!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > radiusKm) return null;
  if (!(safeMinutes > 0)) return null;
  const etaMinutes = (distanceKm / avgSpeedKmh) * 60;
  const slack = safeMinutes - etaMinutes - handlingBufferMinutes;
  if (!(slack > 0)) return null;
  // An NGO that has not stated a daily capacity is not filtered on it and scores neutrally.
  let C = 0.5;
  if (remainingCapacity !== null) {
    if (!(remainingCapacity > 0)) return null;
    C = clamp01(remainingCapacity / Math.max(servings, 1));
  }
  return {
    D: clamp01(1 - Math.min(distanceKm / radiusKm, 1)),
    C,
    U: clamp01(slack / safeMinutes),
    R: PHASE5_SCORING.fixedReliability,
  };
}

/**
 * Need factor for every candidate (P5). `needRatio` is null for an NGO with no servings
 * received in the window ("no allocation history").
 * @param {Array<{ needRatio: number | null }>} candidates
 * @returns {number[]}
 */
export function needFactors(candidates) {
  const ratios = candidates.map((c) => c.needRatio).filter((r) => Number.isFinite(r));
  const min = Math.min(...ratios);
  const max = Math.max(...ratios);
  return candidates.map((c) => {
    if (!Number.isFinite(c.needRatio)) return PHASE5_SCORING.neutralNeed;
    if (max === min) return PHASE5_SCORING.neutralNeed;
    return clamp01((c.needRatio - min) / (max - min));
  });
}

/**
 * Weighted score, rounded to 6 decimals so equal inputs compare equal.
 * @param {{ D: number, C: number, U: number, R: number, N: number }} factors
 * @param {{ D: number, C: number, U: number, R: number, N: number }} weights
 */
export function weightedScore(factors, weights) {
  const raw =
    weights.D * factors.D +
    weights.C * factors.C +
    weights.U * factors.U +
    weights.R * factors.R +
    weights.N * factors.N;
  return Math.round(raw * 1e6) / 1e6;
}
