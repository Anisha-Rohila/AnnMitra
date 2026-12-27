import { describe, expect, it } from 'vitest';
import {
  ALL_DECLINE_REASONS,
  DONATION_LIMITS,
  DONOR_CANCELLABLE_STATUSES,
  EXCLUDING_OFFER_STATUSES,
  EXPIRABLE_STATUSES,
  OFFER_LIMITS,
  PHASE5_SCORING,
  candidateFactors,
  declineOfferSchema,
  needFactors,
  relistDonationSchema,
  weightedScore,
} from '../../src/index.js';

const context = {
  servings: 10,
  safeMinutes: 600,
  radiusKm: 10,
  avgSpeedKmh: 20,
  handlingBufferMinutes: 15,
};

describe('Phase 5 policy constants (ADR-0016)', () => {
  it('decline taxonomy is exactly decision 21', () => {
    expect([...ALL_DECLINE_REASONS]).toEqual([
      'excess',
      'no_capacity',
      'logistics',
      'timing',
      'quality_concern',
      'other',
    ]);
    expect(OFFER_LIMITS.noteMax).toBe(500);
    expect(OFFER_LIMITS.noteMax).toBe(DONATION_LIMITS.notesMax);
  });

  it('donor cancel never includes accepted; expiry covers accepted awaiting handoff', () => {
    expect([...DONOR_CANCELLABLE_STATUSES]).toEqual(['listed', 'review_required', 'unallocated']);
    expect([...EXPIRABLE_STATUSES]).toEqual([
      'listed',
      'review_required',
      'unallocated',
      'accepted',
    ]);
  });

  it('only declined and expired offers exclude; a safety closure does not', () => {
    expect([...EXCLUDING_OFFER_STATUSES]).toEqual(['declined', 'expired']);
  });
});

describe('declineOfferSchema', () => {
  it.each(['excess', 'no_capacity', 'logistics', 'timing'])('note optional for %s', (reason) => {
    expect(declineOfferSchema.safeParse({ reason }).success).toBe(true);
  });
  it.each(['other', 'quality_concern'])('note required for %s', (reason) => {
    expect(declineOfferSchema.safeParse({ reason }).success).toBe(false);
    expect(declineOfferSchema.safeParse({ reason, note: '   ' }).success).toBe(false);
    expect(declineOfferSchema.safeParse({ reason, note: 'Why' }).success).toBe(true);
  });
  it('limits the note to 500 characters and refuses unknown fields and reasons', () => {
    expect(declineOfferSchema.safeParse({ reason: 'timing', note: 'x'.repeat(500) }).success).toBe(
      true,
    );
    expect(declineOfferSchema.safeParse({ reason: 'timing', note: 'x'.repeat(501) }).success).toBe(
      false,
    );
    expect(declineOfferSchema.safeParse({ reason: 'unsafe' }).success).toBe(false);
    expect(declineOfferSchema.safeParse({ reason: 'timing', route: 'animal' }).success).toBe(false);
  });
  it('relist takes only an optional note', () => {
    expect(relistDonationSchema.safeParse({}).success).toBe(true);
    expect(relistDonationSchema.safeParse({ allocationRound: 1 }).success).toBe(false);
  });
});

describe('scoring (decision 18)', () => {
  it('R is fixed at 0.5', () => {
    expect(candidateFactors({ distanceKm: 1, remainingCapacity: null }, context).R).toBe(0.5);
    expect(PHASE5_SCORING.fixedReliability).toBe(0.5);
  });
  it('N is 0.5 without history and min-max normalised otherwise', () => {
    expect(needFactors([{ needRatio: null }, { needRatio: 2 }, { needRatio: 4 }])).toEqual([
      0.5, 0, 1,
    ]);
    expect(needFactors([{ needRatio: 3 }, { needRatio: 3 }])).toEqual([0.5, 0.5]);
  });
  it('hard filters: outside radius, infeasible, no capacity left', () => {
    expect(candidateFactors({ distanceKm: 11, remainingCapacity: null }, context)).toBeNull();
    expect(
      candidateFactors({ distanceKm: 9, remainingCapacity: null }, { ...context, safeMinutes: 30 }),
    ).toBeNull();
    expect(candidateFactors({ distanceKm: 1, remainingCapacity: 0 }, context)).toBeNull();
  });
  it('weights the factors', () => {
    const w = { D: 0.3, C: 0.25, U: 0.2, R: 0.15, N: 0.1 };
    expect(weightedScore({ D: 1, C: 1, U: 1, R: 1, N: 1 }, w)).toBe(1);
    expect(weightedScore({ D: 0, C: 0, U: 0, R: 0.5, N: 0.5 }, w)).toBe(0.125);
  });
});
