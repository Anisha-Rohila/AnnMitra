import { describe, expect, it } from 'vitest';
import {
  contentDisposition,
  detectDocumentType,
  safeFileName,
} from '../../src/modules/verification/documents.js';

const bytes = (...values) => Buffer.from([...values, 0, 0, 0, 0]);

describe('detectDocumentType (magic bytes, not the declared type)', () => {
  it.each([
    ['PDF', Buffer.from('%PDF-1.7\n...'), 'application/pdf', 'pdf'],
    ['PNG', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/png', 'png'],
    ['JPEG', bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg', 'jpg'],
  ])('recognises %s', (name, buffer, mimeType, extension) => {
    expect(detectDocumentType(buffer)).toEqual({ mimeType, extension });
  });

  it.each([
    ['HTML', Buffer.from('<!DOCTYPE html><script>alert(1)</script>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a ZIP or DOCX', bytes(0x50, 0x4b, 0x03, 0x04)],
    ['an empty file', Buffer.alloc(0)],
    ['a truncated signature', Buffer.from('%PDF')],
    ['text that mentions PDF later', Buffer.from(' %PDF-1.4')],
  ])('refuses %s', (name, buffer) => {
    expect(detectDocumentType(buffer)).toBeNull();
  });
});

describe('safeFileName', () => {
  it('keeps a readable name and forces the detected extension', () => {
    expect(safeFileName('Registration Certificate 2024.pdf', 'pdf')).toBe(
      'Registration Certificate 2024.pdf',
    );
    expect(safeFileName('photo.html', 'png')).toBe('photo.png');
  });

  it('drops any path, quotes, control and header characters', () => {
    expect(safeFileName('..\\..\\windows\\evil.pdf', 'pdf')).toBe('evil.pdf');
    expect(safeFileName('/etc/passwd', 'pdf')).toBe('passwd.pdf');
    expect(safeFileName('a"b\r\nSet-Cookie: x;.pdf', 'pdf')).toBe('abSet-Cookie x.pdf');
  });

  it('keeps Indian scripts and limits the length', () => {
    expect(safeFileName('पंजीकरण प्रमाणपत्र.pdf', 'pdf')).toBe('पंजीकरण प्रमाणपत्र.pdf');
    expect(safeFileName(`${'a'.repeat(300)}.pdf`, 'pdf')).toBe(`${'a'.repeat(100)}.pdf`);
  });

  it('falls back to "document" when nothing usable is left', () => {
    expect(safeFileName('"";.pdf', 'jpg')).toBe('document.jpg');
    expect(safeFileName(undefined, 'pdf')).toBe('document.pdf');
  });
});

describe('contentDisposition (RFC 6266 / 5987)', () => {
  it('gives an ASCII fallback and an exactly encoded UTF-8 name', () => {
    expect(contentDisposition('Certificate (2024).pdf')).toBe(
      `attachment; filename="Certificate (2024).pdf"; filename*=UTF-8''Certificate%20%282024%29.pdf`,
    );
    const hindi = contentDisposition('पंजीकरण.pdf');
    expect(hindi).toMatch(/^attachment; filename="_+\.pdf"; filename\*=UTF-8''%E0%A4/);
    expect(decodeURIComponent(hindi.split("''")[1])).toBe('पंजीकरण.pdf');
  });

  it("every character after UTF-8'' is an RFC 5987 attr-char or a percent escape", () => {
    const value = contentDisposition("a'b(c)*d!~.pdf").split("''")[1];
    expect(value).toMatch(/^(?:[A-Za-z0-9!#$&+\-.^_`|~]|%[0-9A-F]{2})+$/);
  });
});
