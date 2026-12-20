import express from 'express';
import {
  ROLES,
  adminOrganizationListQuerySchema,
  adminVolunteerListQuerySchema,
  updateSystemConfigSchema,
  verificationDecisionSchema,
} from '@annmitra/shared';
import { authorize } from '../../middlewares/authorize.js';
import { validate, validateQuery } from '../../middlewares/validate.js';
import { listSettings, updateSetting } from '../systemConfig/systemConfig.service.js';
import { profileToJSON } from '../users/profile.service.js';
import { sendDocument } from '../verification/documents.js';

/**
 * `/api/v1/admin` (PHASE-3 §5). Admins only: every route checks the database role.
 * @param {{ authenticate: import('express').RequestHandler,
 *   admin: ReturnType<typeof import('./admin.service.js').createAdminService>,
 *   verification: ReturnType<typeof import('../verification/verification.service.js').createVerificationService> }} deps
 */
export function createAdminRouter({ authenticate, admin, verification }) {
  const router = express.Router();
  router.use(authenticate, authorize(ROLES.ADMIN));

  router.get('/overview', async (req, res) => {
    res.status(200).json(await admin.overview());
  });

  router.get(
    '/organizations',
    validateQuery(adminOrganizationListQuerySchema),
    async (req, res) => {
      res.status(200).json(await admin.listOrganizations(req.validQuery));
    },
  );

  router.get('/organizations/:id', async (req, res) => {
    res.status(200).json(await admin.getOrganization(req.params.id));
  });

  router.post(
    '/organizations/:id/verification',
    validate(verificationDecisionSchema),
    async (req, res) => {
      const result = await admin.decideOrganization({
        id: req.params.id,
        ...req.body,
        adminId: req.auth.userId,
        ip: req.ip,
      });
      res.status(200).json(result);
    },
  );

  router.get('/organizations/:id/documents/:documentId', async (req, res) => {
    const { organization } = await admin.getOrganization(req.params.id);
    const { entry, buffer } = await verification.readDocument(
      organization,
      'verification',
      req.params.documentId,
    );
    sendDocument(res, entry, buffer);
  });

  router.get('/volunteers', validateQuery(adminVolunteerListQuerySchema), async (req, res) => {
    res.status(200).json(await admin.listVolunteers(req.validQuery));
  });

  router.get('/volunteers/:id', async (req, res) => {
    res.status(200).json({ volunteer: profileToJSON(await admin.getVolunteer(req.params.id)) });
  });

  router.post(
    '/volunteers/:id/verification',
    validate(verificationDecisionSchema),
    async (req, res) => {
      const volunteer = await admin.decideVolunteer({
        id: req.params.id,
        ...req.body,
        adminId: req.auth.userId,
        ip: req.ip,
      });
      res.status(200).json({ volunteer });
    },
  );

  router.get('/volunteers/:id/documents/:documentId', async (req, res) => {
    const user = await admin.getVolunteer(req.params.id);
    const { entry, buffer } = await verification.readDocument(
      user,
      'idVerification',
      req.params.documentId,
    );
    sendDocument(res, entry, buffer);
  });

  router.get('/config', async (req, res) => {
    res.status(200).json({ settings: await listSettings() });
  });

  router.put('/config/:key', validate(updateSystemConfigSchema), async (req, res) => {
    const setting = await updateSetting({
      key: req.params.key,
      value: req.body.value,
      adminId: req.auth.userId,
      ip: req.ip,
    });
    res.status(200).json({ setting });
  });

  return router;
}
