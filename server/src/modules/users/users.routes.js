import express from 'express';
import { ROLES, updateProfileSchema, volunteerDocumentKindSchema } from '@annmitra/shared';
import { authorize, requireVerifiedEmail } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { parseDocumentUpload, sendDocument } from '../verification/documents.js';
import {
  ensureIdVerification,
  profileToJSON,
  updateProfile,
  volunteerSubject,
} from './profile.service.js';
import { User } from './user.model.js';

/**
 * `/api/v1/users` (PHASE-3 §5): the signed-in user's profile and the volunteer ID check.
 * @param {{ authenticate: import('express').RequestHandler,
 *   verification: ReturnType<typeof import('../verification/verification.service.js').createVerificationService>,
 *   limiters: { uploads: import('express').RequestHandler } }} deps
 */
export function createUsersRouter({ authenticate, verification, limiters }) {
  const router = express.Router();
  const volunteer = [authenticate, authorize(ROLES.VOLUNTEER)];
  const subjectOf = async (req) => {
    await ensureIdVerification(req.auth.user._id);
    return volunteerSubject(req.auth.user._id);
  };
  const ctx = (req) => ({ actorId: req.auth.userId, ip: req.ip });

  router.get('/me', authenticate, async (req, res) => {
    res.status(200).json({ profile: profileToJSON(req.auth.user) });
  });

  router.patch('/me', authenticate, validate(updateProfileSchema), async (req, res) => {
    const user = await updateProfile({ user: req.auth.user, body: req.body, ip: req.ip });
    res.status(200).json({ profile: profileToJSON(user) });
  });

  router.post(
    '/me/id-verification/documents',
    ...volunteer,
    requireVerifiedEmail,
    limiters.uploads,
    parseDocumentUpload(volunteerDocumentKindSchema),
    async (req, res) => {
      const user = await verification.addDocument({
        subject: await subjectOf(req),
        document: req.document,
        ...ctx(req),
      });
      res.status(201).json({ profile: profileToJSON(user) });
    },
  );

  router.delete(
    '/me/id-verification/documents/:documentId',
    ...volunteer,
    requireVerifiedEmail,
    async (req, res) => {
      const user = await verification.removeDocument({
        subject: await subjectOf(req),
        documentId: req.params.documentId,
        ...ctx(req),
      });
      res.status(200).json({ profile: profileToJSON(user) });
    },
  );

  router.get('/me/id-verification/documents/:documentId', ...volunteer, async (req, res) => {
    const user = await User.findById(req.auth.user._id);
    const { entry, buffer } = await verification.readDocument(
      user,
      'idVerification',
      req.params.documentId,
    );
    sendDocument(res, entry, buffer);
  });

  router.post(
    '/me/id-verification/submit',
    ...volunteer,
    requireVerifiedEmail,
    async (req, res) => {
      const user = await verification.submit({ subject: await subjectOf(req), ...ctx(req) });
      res.status(200).json({ profile: profileToJSON(user) });
    },
  );

  return router;
}
