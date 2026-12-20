import express from 'express';
import {
  ROLES,
  createOrganizationSchemaFor,
  organizationDocumentKindSchema,
  organizationTypeForUser,
  updateOrganizationSchemaFor,
} from '@annmitra/shared';
import { authorize, requireVerifiedEmail } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { parseDocumentUpload, sendDocument } from '../verification/documents.js';
import { organizationSubject } from './organization.service.js';

/**
 * Validate the body with the schema for the caller's organisation type.
 * @param {(type: string) => import('zod').ZodType} schemaFor
 */
function validateForType(schemaFor) {
  const cache = new Map();
  return (req, res, next) => {
    const type = organizationTypeForUser(req.auth.user);
    if (!cache.has(type)) cache.set(type, validate(schemaFor(type)));
    cache.get(type)(req, res, next);
  };
}

/**
 * `/api/v1/organizations` (PHASE-3 §5): the caller's own organisation. Only owners use these
 * routes; admins use `/admin/organizations`.
 * @param {{ authenticate: import('express').RequestHandler,
 *   organizations: ReturnType<typeof import('./organization.service.js').createOrganizationService>,
 *   verification: ReturnType<typeof import('../verification/verification.service.js').createVerificationService>,
 *   limiters: { uploads: import('express').RequestHandler } }} deps
 */
export function createOrganizationRouter({ authenticate, organizations, verification, limiters }) {
  const router = express.Router();
  const owner = [authenticate, authorize(ROLES.NGO, ROLES.PARTNER, ROLES.DONOR)];
  const writer = [...owner, requireVerifiedEmail];
  const ctx = (req) => ({ actorId: req.auth.userId, ip: req.ip });

  router.get('/me', ...owner, async (req, res) => {
    const organization = await organizations.findMine(req.auth.user);
    res.status(200).json({ organization: organization ? organization.toJSON() : null });
  });

  router.post('/me', ...writer, validateForType(createOrganizationSchemaFor), async (req, res) => {
    const organization = await organizations.create({
      user: req.auth.user,
      body: req.body,
      ip: req.ip,
    });
    res.status(201).json({ organization });
  });

  router.patch('/me', ...writer, validateForType(updateOrganizationSchemaFor), async (req, res) => {
    const organization = await organizations.update({
      user: req.auth.user,
      body: req.body,
      ip: req.ip,
    });
    res.status(200).json({ organization });
  });

  router.post(
    '/me/documents',
    ...writer,
    limiters.uploads,
    // The organisation must exist before the upload body is read.
    async (req, res, next) => {
      req.organization = await organizations.requireMine(req.auth.user);
      next();
    },
    parseDocumentUpload(organizationDocumentKindSchema),
    async (req, res) => {
      const organization = await verification.addDocument({
        subject: organizationSubject(req.organization),
        document: req.document,
        ...ctx(req),
      });
      res.status(201).json({ organization });
    },
  );

  router.delete('/me/documents/:documentId', ...writer, async (req, res) => {
    const mine = await organizations.requireMine(req.auth.user);
    const organization = await verification.removeDocument({
      subject: organizationSubject(mine),
      documentId: req.params.documentId,
      ...ctx(req),
    });
    res.status(200).json({ organization });
  });

  router.get('/me/documents/:documentId', ...owner, async (req, res) => {
    const mine = await organizations.requireMine(req.auth.user);
    const { entry, buffer } = await verification.readDocument(
      mine,
      'verification',
      req.params.documentId,
    );
    sendDocument(res, entry, buffer);
  });

  router.post('/me/submit', ...writer, async (req, res) => {
    const mine = await organizations.requireMine(req.auth.user);
    const organization = await verification.submit({
      subject: organizationSubject(mine),
      ...ctx(req),
    });
    res.status(200).json({ organization });
  });

  return router;
}
