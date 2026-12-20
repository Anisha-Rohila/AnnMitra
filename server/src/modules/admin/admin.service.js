import mongoose from 'mongoose';
import { ADMIN_PAGE_SIZE, API_ERROR_CODES, ROLES, VERIFICATION_STATUS } from '@annmitra/shared';
import { AppError } from '../../utils/AppError.js';
import { Organization } from '../organizations/organization.model.js';
import { organizationSubject } from '../organizations/organization.service.js';
import { User } from '../users/user.model.js';
import { profileToJSON, volunteerSubject } from '../users/profile.service.js';
import { verificationDecisionEmail } from '../verification/verification.emails.js';

const notFound = () => new AppError(404, API_ERROR_CODES.NOT_FOUND);

/** The owner fields an admin needs to review a subject. */
const ownerSummary = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
  isEmailVerified: user.isEmailVerified,
  standing: user.standing,
});

/** Pending items oldest first (a fair queue); other states most recently changed first. */
const sortFor = (status, path) =>
  status === VERIFICATION_STATUS.PENDING
    ? { [`${path}.submittedAt`]: 1, _id: 1 }
    : { updatedAt: -1, _id: -1 };

/**
 * Admin verification queues and decisions (PHASE-3 §5, §6).
 * @param {{ verification: ReturnType<typeof import('../verification/verification.service.js').createVerificationService>,
 *   emailSender: { send: Function }, config: { appBaseUrl: string } }} deps
 */
export function createAdminService({ verification, emailSender, config }) {
  async function overview() {
    const [pendingOrganizations, pendingVolunteers] = await Promise.all([
      Organization.countDocuments({ 'verification.status': VERIFICATION_STATUS.PENDING }),
      User.countDocuments({
        role: ROLES.VOLUNTEER,
        'idVerification.status': VERIFICATION_STATUS.PENDING,
      }),
    ]);
    return { pendingOrganizations, pendingVolunteers };
  }

  /** @param {{ status: string, type?: string, page: number }} query */
  async function listOrganizations({ status, type, page }) {
    const filter = { 'verification.status': status };
    if (type) filter.type = type;
    const [total, items] = await Promise.all([
      Organization.countDocuments(filter),
      Organization.find(filter)
        .sort(sortFor(status, 'verification'))
        .skip((page - 1) * ADMIN_PAGE_SIZE)
        .limit(ADMIN_PAGE_SIZE)
        .populate('owner', 'name email'),
    ]);
    return {
      page,
      pageSize: ADMIN_PAGE_SIZE,
      total,
      items: items.map((org) => ({
        id: String(org._id),
        name: org.name,
        type: org.type,
        status: org.verification.status,
        submittedAt: org.verification.submittedAt ?? null,
        documentCount: org.verification.documents.length,
        owner: org.owner ? { name: org.owner.name, email: org.owner.email } : null,
      })),
    };
  }

  /** @param {string} id */
  async function getOrganization(id) {
    if (!mongoose.isValidObjectId(id)) throw notFound();
    const organization = await Organization.findById(id);
    if (!organization) throw notFound();
    const owner = await User.findById(organization.owner);
    return { organization, owner: owner ? ownerSummary(owner) : null };
  }

  /** @param {{ status: string, page: number }} query */
  async function listVolunteers({ status, page }) {
    const filter = { role: ROLES.VOLUNTEER, 'idVerification.status': status };
    const [total, items] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .sort(sortFor(status, 'idVerification'))
        .skip((page - 1) * ADMIN_PAGE_SIZE)
        .limit(ADMIN_PAGE_SIZE),
    ]);
    return {
      page,
      pageSize: ADMIN_PAGE_SIZE,
      total,
      items: items.map((user) => ({
        id: String(user._id),
        name: user.name,
        email: user.email,
        status: user.idVerification.status,
        submittedAt: user.idVerification.submittedAt ?? null,
        documentCount: user.idVerification.documents.length,
      })),
    };
  }

  /** @param {string} id */
  async function getVolunteer(id) {
    if (!mongoose.isValidObjectId(id)) throw notFound();
    const user = await User.findOne({ _id: id, role: ROLES.VOLUNTEER });
    if (!user) throw notFound();
    return user;
  }

  function notify(user, { approved, reason, subjectLabel, path }) {
    emailSender.send(
      {
        to: user.email,
        ...verificationDecisionEmail({
          name: user.name,
          subjectLabel,
          approved,
          reason,
          appBaseUrl: config.appBaseUrl,
          path,
        }),
      },
      approved ? 'verification_approved' : 'verification_rejected',
    );
  }

  /** @param {{ id: string, decision: string, reason?: string, adminId: string, ip: string }} input */
  async function decideOrganization({ id, decision, reason, adminId, ip }) {
    const { organization } = await getOrganization(id);
    const updated = await verification.decide({
      subject: organizationSubject(organization),
      decision,
      reason,
      adminId,
      ip,
    });
    const owner = await User.findById(updated.owner);
    if (owner) {
      notify(owner, {
        approved: updated.verification.status === VERIFICATION_STATUS.VERIFIED,
        reason,
        subjectLabel: 'organisation',
        path: '/organization',
      });
    }
    return getOrganization(id);
  }

  /** @param {{ id: string, decision: string, reason?: string, adminId: string, ip: string }} input */
  async function decideVolunteer({ id, decision, reason, adminId, ip }) {
    const user = await getVolunteer(id);
    const updated = await verification.decide({
      subject: volunteerSubject(user._id),
      decision,
      reason,
      adminId,
      ip,
    });
    notify(updated, {
      approved: updated.idVerification.status === VERIFICATION_STATUS.VERIFIED,
      reason,
      subjectLabel: 'volunteer ID check',
      path: '/verification',
    });
    return profileToJSON(updated);
  }

  return {
    overview,
    listOrganizations,
    getOrganization,
    decideOrganization,
    listVolunteers,
    getVolunteer,
    decideVolunteer,
  };
}
