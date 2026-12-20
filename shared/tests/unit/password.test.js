import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_LENGTH,
  codePointLength,
  getPasswordIssues,
  getPresentedPasswordIssues,
  hasForbiddenPasswordCharacter,
  hasUnpairedSurrogate,
  newPasswordSchema,
  presentedPasswordSchema,
  utf8ByteLength,
} from '../../src/index.js';
import { issuesOf } from './helpers.js';

describe('password policy constants (ADR-0013 §5)', () => {
  it('is 8 characters minimum and 72 UTF-8 bytes maximum', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(8);
    expect(PASSWORD_MAX_BYTES).toBe(72);
  });
});

describe('length helpers', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(codePointLength('😀')).toBe(1);
    expect('😀'.length).toBe(2);
    expect(codePointLength('नमस्ते')).toBe(6);
  });

  it('counts UTF-8 bytes', () => {
    expect(utf8ByteLength('a')).toBe(1);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('न')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
  });
});

const HIGH = '\uD83D'; // first half of 😀 (U+1F600)
const LOW = '\uDE00'; // second half of 😀

describe('hasUnpairedSurrogate', () => {
  it('accepts plain, accented, Indic and CJK text', () => {
    for (const value of ['', 'password', 'pässwörd', 'नमस्ते दुनिया', 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', '密码密码']) {
      expect(hasUnpairedSurrogate(value)).toBe(false);
    }
  });

  it('accepts valid surrogate pairs, including emoji sequences', () => {
    expect(`${HIGH}${LOW}`).toBe('😀');
    for (const value of ['😀', '😀😀', 'a😀b', '👩🏽‍🍳', '🇮🇳', '𝔸𝔹ℂ', '😀'.repeat(18)]) {
      expect(hasUnpairedSurrogate(value)).toBe(false);
    }
  });

  it('detects an unpaired high surrogate at the start, middle and end', () => {
    expect(hasUnpairedSurrogate(`${HIGH}abc`)).toBe(true);
    expect(hasUnpairedSurrogate(`ab${HIGH}cd`)).toBe(true);
    expect(hasUnpairedSurrogate(`abc${HIGH}`)).toBe(true);
    expect(hasUnpairedSurrogate(HIGH)).toBe(true);
    expect(hasUnpairedSurrogate(`${HIGH}${HIGH}`)).toBe(true);
  });

  it('detects an unpaired low surrogate at the start, middle and end', () => {
    expect(hasUnpairedSurrogate(`${LOW}abc`)).toBe(true);
    expect(hasUnpairedSurrogate(`ab${LOW}cd`)).toBe(true);
    expect(hasUnpairedSurrogate(`abc${LOW}`)).toBe(true);
    expect(hasUnpairedSurrogate(LOW)).toBe(true);
  });

  it('detects a reversed pair and a stray half next to a valid pair', () => {
    expect(hasUnpairedSurrogate(`${LOW}${HIGH}`)).toBe(true);
    expect(hasUnpairedSurrogate(`😀${LOW}`)).toBe(true);
    expect(hasUnpairedSurrogate(`${HIGH}😀`)).toBe(true);
    expect(hasUnpairedSurrogate(`😀${HIGH}`)).toBe(true);
  });

  it('accepts the boundary code units of each surrogate range when paired', () => {
    expect(hasUnpairedSurrogate('\uD800\uDC00')).toBe(false); // U+10000
    expect(hasUnpairedSurrogate('\uDBFF\uDFFF')).toBe(false); // U+10FFFF
  });

  it('ignores the BMP characters just outside the surrogate ranges', () => {
    expect(hasUnpairedSurrogate('\uD7FF\uE000\uFFFD')).toBe(false);
  });

  it('agrees with String.prototype.isWellFormed where the runtime has it', () => {
    const samples = ['abc', '😀', HIGH, LOW, `${LOW}${HIGH}`, `a${HIGH}${LOW}b`, `😀${LOW}`];
    for (const value of samples) {
      expect(hasUnpairedSurrogate(value)).toBe(!value.isWellFormed());
    }
  });

  it('does not use a regex lookbehind (unsupported before Safari 16.4)', () => {
    expect(hasUnpairedSurrogate.toString()).not.toMatch(/\(\?<[!=]/);
  });
});

describe('hasForbiddenPasswordCharacter', () => {
  it('flags NUL anywhere in the string', () => {
    expect(hasForbiddenPasswordCharacter('\u0000abcdefgh')).toBe(true);
    expect(hasForbiddenPasswordCharacter('abcd\u0000efgh')).toBe(true);
    expect(hasForbiddenPasswordCharacter('abcdefgh\u0000')).toBe(true);
  });

  it('allows other control-free Unicode text', () => {
    expect(hasForbiddenPasswordCharacter('नमस्ते 😀 pass')).toBe(false);
  });
});

describe('getPasswordIssues / newPasswordSchema', () => {
  it('rejects 7 characters and accepts 8', () => {
    expect(getPasswordIssues('a'.repeat(7))).toEqual(['PASSWORD_TOO_SHORT']);
    expect(getPasswordIssues('a'.repeat(8))).toEqual([]);
  });

  it('accepts 72 bytes and rejects 73', () => {
    expect(getPasswordIssues('a'.repeat(72))).toEqual([]);
    expect(getPasswordIssues('a'.repeat(73))).toEqual(['PASSWORD_TOO_LONG']);
  });

  it('measures the byte limit on multi-byte text', () => {
    // 24 Devanagari letters × 3 bytes = 72 bytes: allowed. One more ASCII byte: 73.
    const devanagari = 'क'.repeat(24);
    expect(utf8ByteLength(devanagari)).toBe(72);
    expect(getPasswordIssues(devanagari)).toEqual([]);
    expect(getPasswordIssues(`${devanagari}a`)).toEqual(['PASSWORD_TOO_LONG']);

    // 18 emoji × 4 bytes = 72 bytes; 19 = 76 bytes.
    expect(getPasswordIssues('😀'.repeat(18))).toEqual([]);
    expect(getPasswordIssues('😀'.repeat(19))).toEqual(['PASSWORD_TOO_LONG']);
  });

  it('counts the minimum in characters, so 8 emoji pass and 7 do not', () => {
    expect(getPasswordIssues('😀'.repeat(8))).toEqual([]);
    expect(getPasswordIssues('😀'.repeat(7))).toEqual(['PASSWORD_TOO_SHORT']);
  });

  it('has no composition rules and keeps spaces', () => {
    expect(getPasswordIssues('aaaaaaaa')).toEqual([]);
    expect(getPasswordIssues('        ')).toEqual([]);
    expect(newPasswordSchema.parse('  pass phrase  ')).toBe('  pass phrase  ');
  });

  it('rejects characters that would make different passwords hash the same', () => {
    expect(getPasswordIssues('abcd\u0000efgh')).toEqual(['PASSWORD_INVALID_CHARACTER']);
    expect(getPasswordIssues('abcdefg\uD800')).toEqual(['PASSWORD_INVALID_CHARACTER']);
    expect(getPasswordIssues('\uDC00abcdefg')).toEqual(['PASSWORD_INVALID_CHARACTER']);
  });

  it('accepts valid Unicode passwords', () => {
    for (const value of ['पासवर्ड१२३', 'ਪਾਸਵਰਡ ਪੱਕਾ', 'mot de passé', '😀 secret 🇮🇳']) {
      expect(getPasswordIssues(value)).toEqual([]);
    }
  });

  it('reports every problem at once', () => {
    expect(getPasswordIssues('a\u0000')).toEqual([
      'PASSWORD_INVALID_CHARACTER',
      'PASSWORD_TOO_SHORT',
    ]);
  });

  it('rejects missing and non-string values', () => {
    expect(issuesOf(newPasswordSchema, undefined)).toEqual([':REQUIRED']);
    expect(issuesOf(newPasswordSchema, 12345678)).toEqual([':INVALID_TYPE']);
    expect(issuesOf(newPasswordSchema, null)).toEqual([':INVALID_TYPE']);
  });

  it('returns the password unchanged', () => {
    const value = 'Ｐａｓｓｗｏｒｄ'; // full-width: not normalised for passwords
    expect(newPasswordSchema.parse(value)).toBe(value);
  });
});

describe('presentedPasswordSchema (login, current password)', () => {
  it('does not apply the minimum length, so older passwords keep working', () => {
    expect(issuesOf(presentedPasswordSchema, 'short')).toEqual([]);
  });

  it('rejects an empty password', () => {
    expect(issuesOf(presentedPasswordSchema, '')).toEqual([':REQUIRED']);
  });

  it('rejects more than 72 bytes, which bcrypt would silently truncate', () => {
    expect(issuesOf(presentedPasswordSchema, 'a'.repeat(72))).toEqual([]);
    expect(issuesOf(presentedPasswordSchema, 'a'.repeat(73))).toEqual([':PASSWORD_TOO_LONG']);
  });

  it('rejects missing and non-string values', () => {
    expect(issuesOf(presentedPasswordSchema, undefined)).toEqual([':REQUIRED']);
    expect(issuesOf(presentedPasswordSchema, ['secret'])).toEqual([':INVALID_TYPE']);
  });

  it('accepts valid Unicode passwords, including emoji', () => {
    for (const value of ['पासवर्ड', 'ਪਾਸਵਰਡ', '密码', '😀', '👩🏽‍🍳🇮🇳', 'क'.repeat(24)]) {
      expect(issuesOf(presentedPasswordSchema, value)).toEqual([]);
    }
  });

  it('rejects NUL, which a C-based bcrypt would treat as the end of the password', () => {
    expect(issuesOf(presentedPasswordSchema, 'realpass\u0000x')).toEqual([
      ':PASSWORD_INVALID_CHARACTER',
    ]);
    expect(issuesOf(presentedPasswordSchema, '\u0000')).toEqual([':PASSWORD_INVALID_CHARACTER']);
  });

  it('rejects unpaired high and low surrogates', () => {
    expect(issuesOf(presentedPasswordSchema, `pass${HIGH}`)).toEqual([
      ':PASSWORD_INVALID_CHARACTER',
    ]);
    expect(issuesOf(presentedPasswordSchema, `${LOW}pass`)).toEqual([
      ':PASSWORD_INVALID_CHARACTER',
    ]);
    expect(issuesOf(presentedPasswordSchema, `${LOW}${HIGH}`)).toEqual([
      ':PASSWORD_INVALID_CHARACTER',
    ]);
  });

  it('reports an invalid character and excess length together', () => {
    expect(getPresentedPasswordIssues(`${'a'.repeat(73)}\u0000`)).toEqual([
      'PASSWORD_INVALID_CHARACTER',
      'PASSWORD_TOO_LONG',
    ]);
  });

  it('reports only REQUIRED for an empty password', () => {
    expect(getPresentedPasswordIssues('')).toEqual(['REQUIRED']);
  });
});
