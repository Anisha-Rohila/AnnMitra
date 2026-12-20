import { describe, expect, it } from 'vitest';
import { SHA256_HEX } from '../../src/modules/auth/tokenHash.js';
import { generateToken, hashToken } from '../../src/modules/auth/tokens.js';
import {
  duplicateRegistrationNotice,
  escapeHtml,
  verificationEmail,
  verificationLink,
} from '../../src/modules/auth/auth.emails.js';

describe('tokens', () => {
  it('generates 256-bit base64url tokens that differ every time', () => {
    const tokens = new Set(Array.from({ length: 200 }, generateToken));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
  });

  it('hashes to lower-case SHA-256 hex, the form the models accept', () => {
    const token = generateToken();
    expect(hashToken(token)).toMatch(SHA256_HEX);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(hashToken(generateToken()));
    // Known vector: SHA-256("abc").
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('auth emails', () => {
  const token = 'tok_EN-123';

  it('puts the token in the URL fragment of the verification link (decision B2)', () => {
    expect(verificationLink('https://annmitra.example.org', token)).toBe(
      'https://annmitra.example.org/verify-email#token=tok_EN-123',
    );
  });

  it('builds the verification email from APP_BASE_URL, in text and HTML', () => {
    const email = verificationEmail({
      name: 'Asha',
      token,
      appBaseUrl: 'https://annmitra.example.org/app',
    });
    const link = 'https://annmitra.example.org/app/verify-email#token=tok_EN-123';
    expect(email.subject).toBe('Verify your AnnMitra email address');
    expect(email.text).toContain(link);
    expect(email.text).toContain('expires in 24 hours');
    expect(email.html).toContain(`href="${link}"`);
  });

  it('escapes the name in HTML', () => {
    const email = verificationEmail({
      name: '<img src=x onerror=alert(1)> & "Co"',
      token,
      appBaseUrl: 'https://a.example',
    });
    expect(email.html).not.toContain('<img');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Co&quot;');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });

  it('is English only (ADR-0009): the template takes no language', () => {
    const email = verificationEmail({ name: 'Asha', token, appBaseUrl: 'https://a.example' });
    expect(email.text).toMatch(/^Hello Asha,/);
  });

  it('the duplicate-registration notice has no token and no link (decision B5)', () => {
    const notice = duplicateRegistrationNotice();
    const all = `${notice.subject}\n${notice.text}\n${notice.html}`;
    expect(all).not.toMatch(/https?:|token|href/i);
    expect(notice.text).toContain('No new account was created');
  });
});
