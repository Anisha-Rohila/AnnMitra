import { describe, expect, it } from 'vitest';
import { canonicalJson, requestFingerprint } from '../../src/modules/donations/donation.service.js';

const photo = (text) => ({ buffer: Buffer.from(text) });

describe('requestFingerprint (Idempotency-Key reuse detection)', () => {
  it('ignores object key order at every level, but not array order', () => {
    const a = { b: 1, a: { y: [1, 2], x: 'z' } };
    const reordered = { a: { x: 'z', y: [1, 2] }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(reordered));
    expect(requestFingerprint(a, [])).toBe(requestFingerprint(reordered, []));
    expect(requestFingerprint({ a: [1, 2] }, [])).not.toBe(requestFingerprint({ a: [2, 1] }, []));
  });

  it('changes with any value, type, photo byte, photo count or photo order', () => {
    const base = requestFingerprint({ n: 1 }, [photo('a'), photo('b')]);
    expect(requestFingerprint({ n: 2 }, [photo('a'), photo('b')])).not.toBe(base);
    expect(requestFingerprint({ n: '1' }, [photo('a'), photo('b')])).not.toBe(base);
    expect(requestFingerprint({ n: 1 }, [photo('a'), photo('c')])).not.toBe(base);
    expect(requestFingerprint({ n: 1 }, [photo('a')])).not.toBe(base);
    expect(requestFingerprint({ n: 1 }, [photo('b'), photo('a')])).not.toBe(base);
    expect(requestFingerprint({ n: 1 }, [photo('a'), photo('b')])).toBe(base);
  });

  it('cannot be confused by data that mimics the photo separator', () => {
    expect(requestFingerprint({ s: '\0photo\0' }, [])).not.toBe(
      requestFingerprint({ s: '' }, [photo('')]),
    );
  });

  it('treats undefined keys as absent, like JSON, and is a 64-character hex digest', () => {
    expect(requestFingerprint({ a: 1, b: undefined }, [])).toBe(requestFingerprint({ a: 1 }, []));
    expect(requestFingerprint(null, [])).toMatch(/^[a-f0-9]{64}$/);
  });
});
