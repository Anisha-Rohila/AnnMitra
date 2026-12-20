import { createHash } from 'node:crypto';
import multer from 'multer';
import { API_ERROR_CODES, AUTH_ERROR_CODES, DOCUMENT_MAX_BYTES } from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { toValidationDetails } from '../../middlewares/validate.js';

/*
 * Document uploads and downloads (PHASE-3 §7). The type is detected from the file's first
 * bytes; the client's file name and Content-Type are never trusted.
 */

const SIGNATURES = [
  { mimeType: 'application/pdf', extension: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mimeType: 'image/jpeg', extension: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  {
    mimeType: 'image/png',
    extension: 'png',
    bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
];

/**
 * @param {Buffer} buffer
 * @returns {{ mimeType: string, extension: string } | null}
 */
export function detectDocumentType(buffer) {
  const match = SIGNATURES.find(
    ({ bytes }) => buffer.length > bytes.length && bytes.every((byte, i) => buffer[i] === byte),
  );
  return match ? { mimeType: match.mimeType, extension: match.extension } : null;
}

/**
 * A display name safe for storage and for `Content-Disposition`: no path, no control or
 * quote characters, at most 100 characters, ending with the detected extension.
 * @param {unknown} original
 * @param {string} extension
 */
export function safeFileName(original, extension) {
  const base = (typeof original === 'string' ? original : '')
    .split(/[\\/]/)
    .pop()
    .normalize('NFKC')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${base || 'document'}.${extension}`;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 2, parts: 3, fieldSize: 200 },
}).single('file');

/**
 * Parse one multipart upload (`file` and `kind`), validate `kind` with `kindSchema`, detect
 * the type and set `req.document = { kind, buffer, mimeType, extension, fileName, size,
 * sha256 }`.
 * @param {import('zod').ZodType} kindSchema
 * @returns {import('express').RequestHandler}
 */
export function parseDocumentUpload(kindSchema) {
  return function documentUpload(req, res, next) {
    if (!req.is('multipart/form-data')) {
      next(new AppError(400, API_ERROR_CODES.FILE_REQUIRED));
      return;
    }
    upload(req, res, (error) => {
      if (error) {
        if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          next(new AppError(400, API_ERROR_CODES.FILE_TOO_LARGE));
          return;
        }
        // Malformed multipart, extra files or fields: a plain validation error.
        next(new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR));
        return;
      }
      const kind = kindSchema.safeParse({ kind: req.body?.kind });
      if (!kind.success) {
        next(
          new AppError(400, AUTH_ERROR_CODES.VALIDATION_ERROR, {
            details: toValidationDetails(kind.error),
          }),
        );
        return;
      }
      if (!req.file || req.file.size === 0) {
        next(new AppError(400, API_ERROR_CODES.FILE_REQUIRED));
        return;
      }
      const type = detectDocumentType(req.file.buffer);
      if (!type) {
        next(new AppError(400, API_ERROR_CODES.FILE_TYPE_NOT_ALLOWED));
        return;
      }
      req.document = {
        kind: kind.data.kind,
        buffer: req.file.buffer,
        ...type,
        fileName: safeFileName(req.file.originalname, type.extension),
        size: req.file.size,
        sha256: createHash('sha256').update(req.file.buffer).digest('hex'),
      };
      next();
    });
  };
}

/**
 * `Content-Disposition` for a download (RFC 6266): an ASCII fallback, and the exact name as
 * RFC 5987 `filename*`, which also needs `'()*` percent-encoded.
 * @param {string} fileName a name from safeFileName
 */
export function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]|"/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Send a stored document as a download that a browser can never render as a page.
 * @param {import('express').Response} res
 * @param {{ fileName: string, mimeType: string }} doc
 * @param {Buffer} buffer
 */
export function sendDocument(res, doc, buffer) {
  res
    .status(200)
    .set({
      'Content-Type': doc.mimeType,
      'Content-Length': String(buffer.length),
      'Content-Disposition': contentDisposition(doc.fileName),
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    })
    .end(buffer);
}
