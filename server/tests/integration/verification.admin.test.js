import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { API_ERROR_CODES, AUTH_ERROR_CODES, VALIDATION_CODES } from '@annmitra/shared';
import { clearDatabase, startTestDatabase } from '../helpers/db.js';
import { buildTestApp } from '../helpers/auth.js';
import { FILES, api, ngoBody, signIn } from '../helpers/phase3.js';
import { AuditLog } from '../../src/modules/audit/auditLog.model.js';
import { Organization } from '../../src/modules/organizations/organization.model.js';
import { User } from '../../src/modules/users/user.model.js';

let stop;
beforeAll(async () => {
  stop = await startTestDatabase('phase3-verification');
});
afterAll(() => stop());
beforeEach(() => clearDatabase());

/** An NGO whose organisation is complete and submitted. */
async function pendingNgo(app) {
  const ngo = await signIn(app, { role: 'ngo' });
  const owner = api(app, ngo.token);
  const created = await owner.post('/organizations/me').send(ngoBody());
  await owner.upload('/organizations/me/documents', { kind: 'registration_certificate' });
  const submitted = await owner.post('/organizations/me/submit');
  expect(submitted.status).toBe(200);
  return { ...ngo, organizationId: created.body.organization.id };
}

/** A volunteer whose ID check is submitted. */
async function pendingVolunteer(app) {
  const volunteer = await signIn(app, { role: 'volunteer' });
  const self = api(app, volunteer.token);
  const up = await self.upload('/users/me/id-verification/documents', {
    kind: 'government_id',
    file: FILES.jpg,
    name: 'id.jpg',
  });
  expect(up.status).toBe(201);
  const submitted = await self.post('/users/me/id-verification/submit');
  expect(submitted.body.profile.idVerification.status).toBe('pending');
  return volunteer;
}

describe('admin access control', () => {
  it.each(['donor', 'ngo', 'volunteer', 'partner'])(
    'a %s gets 403 on every admin route',
    async (role) => {
      const { app } = buildTestApp();
      const fields = role === 'partner' ? { role, partnerType: 'compost' } : { role };
      const { token } = await signIn(app, fields);
      const client = api(app, token);
      for (const res of await Promise.all([
        client.get('/admin/overview'),
        client.get('/admin/organizations'),
        client.get('/admin/volunteers'),
        client.get('/admin/config'),
        client.put('/admin/config/pilot.name').send({ value: 'X' }),
        client
          .post('/admin/organizations/000000000000000000000000/verification')
          .send({ decision: 'verify' }),
      ])) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe(AUTH_ERROR_CODES.FORBIDDEN);
      }
    },
  );

  it('signed-out callers get 401', async () => {
    const { app } = buildTestApp();
    expect((await api(app).get('/admin/overview')).status).toBe(401);
  });
});

describe('organisation verification', () => {
  it('lists pending organisations oldest first, with counts in the overview', async () => {
    const { app } = buildTestApp();
    const first = await pendingNgo(app);
    await pendingNgo(app);
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    expect((await client.get('/admin/overview')).body).toEqual({
      pendingOrganizations: 2,
      pendingVolunteers: 0,
    });
    const list = await client.get('/admin/organizations?status=pending');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 2, page: 1, pageSize: 20 });
    expect(list.body.items[0]).toMatchObject({
      id: first.organizationId,
      status: 'pending',
      documentCount: 1,
    });
    expect((await client.get('/admin/organizations?status=verified')).body.total).toBe(0);
  });

  it.each([
    ['?status=approved', 'status', VALIDATION_CODES.STATUS_INVALID],
    ['?page=0', 'page', VALIDATION_CODES.PAGE_INVALID],
    ['?page=abc', 'page', VALIDATION_CODES.PAGE_INVALID],
  ])('refuses the query %s', async (query, path, code) => {
    const { app } = buildTestApp();
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token).get(`/admin/organizations${query}`);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toContainEqual({ path, code });
  });

  it('shows the organisation with its owner and lets the admin download documents', async () => {
    const { app } = buildTestApp();
    const { organizationId, user } = await pendingNgo(app);
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const detail = await client.get(`/admin/organizations/${organizationId}`);
    expect(detail.body.owner).toMatchObject({
      id: String(user._id),
      email: user.email,
      role: 'ngo',
    });
    const docId = detail.body.organization.verification.documents[0].id;
    const file = await client.get(`/admin/organizations/${organizationId}/documents/${docId}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect((await client.get('/admin/organizations/000000000000000000000000')).status).toBe(404);
    expect((await client.get('/admin/organizations/nonsense')).status).toBe(404);
  });

  it('verifies a pending organisation, audits it and emails the owner', async () => {
    const { app, outbox, settle } = buildTestApp();
    const { organizationId, user } = await pendingNgo(app);
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token)
      .post(`/admin/organizations/${organizationId}/verification`)
      .send({ decision: 'verify' });
    expect(res.status).toBe(200);
    expect(res.body.organization.verification).toMatchObject({
      status: 'verified',
      rejectionReason: null,
    });
    const stored = await Organization.findById(organizationId).lean();
    expect(String(stored.verification.reviewedBy)).toBe(String(admin.user._id));
    const entry = await AuditLog.findOne({ action: 'verification.approved' }).lean();
    expect(entry).toMatchObject({
      entity: 'organization',
      before: { status: 'pending' },
      after: { status: 'verified' },
    });
    expect(String(entry.actor)).toBe(String(admin.user._id));
    await settle();
    const mail = outbox.find((m) => m.to === user.email && /verified/.test(m.subject));
    expect(mail).toBeDefined();
  });

  it('rejects with a required reason that the owner then sees, and allows resubmission', async () => {
    const { app, outbox, settle } = buildTestApp();
    const { organizationId, token, user } = await pendingNgo(app);
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const missing = await client
      .post(`/admin/organizations/${organizationId}/verification`)
      .send({ decision: 'reject' });
    expect(missing.body.error.details).toEqual([
      { path: 'reason', code: VALIDATION_CODES.REASON_REQUIRED },
    ]);
    const res = await client
      .post(`/admin/organizations/${organizationId}/verification`)
      .send({ decision: 'reject', reason: 'Certificate is unreadable <b>' });
    expect(res.body.organization.verification).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Certificate is unreadable <b>',
    });
    await settle();
    const mail = outbox.find((m) => m.to === user.email && /needs changes/.test(m.subject));
    expect(mail.html).toContain('&lt;b&gt;');
    const mine = await api(app, token).get('/organizations/me');
    expect(mine.body.organization.verification.rejectionReason).toBe(
      'Certificate is unreadable <b>',
    );
    const again = await api(app, token).post('/organizations/me/submit');
    expect(again.body.organization.verification).toMatchObject({
      status: 'pending',
      rejectionReason: null,
    });
  });

  it('decisions follow the state rules; concurrent decisions apply exactly once', async () => {
    const { app } = buildTestApp();
    const { organizationId } = await pendingNgo(app);
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const path = `/admin/organizations/${organizationId}/verification`;
    const results = await Promise.all([
      client.post(path).send({ decision: 'verify' }),
      client.post(path).send({ decision: 'verify' }),
      client.post(path).send({ decision: 'verify' }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.body.error.code).toBe(API_ERROR_CODES.VERIFICATION_STATE_CONFLICT);
    }
    expect(await AuditLog.countDocuments({ action: 'verification.approved' })).toBe(1);
    // Verified → verify again: conflict. Verified → reject (revocation): allowed.
    expect((await client.post(path).send({ decision: 'verify' })).status).toBe(409);
    const revoked = await client
      .post(path)
      .send({ decision: 'reject', reason: 'Registration lapsed' });
    expect(revoked.body.organization.verification.status).toBe('rejected');
    // Rejected → verify without resubmission: conflict.
    expect((await client.post(path).send({ decision: 'verify' })).status).toBe(409);
  });

  it('an unsubmitted organisation cannot be verified', async () => {
    const { app } = buildTestApp();
    const ngo = await signIn(app, { role: 'ngo' });
    const created = await api(app, ngo.token).post('/organizations/me').send(ngoBody());
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token)
      .post(`/admin/organizations/${created.body.organization.id}/verification`)
      .send({ decision: 'verify' });
    expect(res.status).toBe(409);
  });
});

describe('volunteer ID verification', () => {
  it('only volunteers use the ID-check routes', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'donor' });
    const res = await api(app, token).upload('/users/me/id-verification/documents', {
      kind: 'government_id',
    });
    expect(res.status).toBe(403);
  });

  it('requires a government ID before submitting', async () => {
    const { app } = buildTestApp();
    const { token } = await signIn(app, { role: 'volunteer' });
    const res = await api(app, token).post('/users/me/id-verification/submit');
    expect(res.body.error).toEqual({
      code: API_ERROR_CODES.DOCUMENTS_REQUIRED,
      details: [{ path: 'documents.government_id', code: VALIDATION_CODES.DOCUMENT_REQUIRED }],
    });
  });

  it('works for a volunteer created before Phase 3 (no ID-check record yet)', async () => {
    const { app } = buildTestApp();
    const { user, token } = await signIn(app, { role: 'volunteer' });
    await User.collection.updateOne({ _id: user._id }, { $unset: { idVerification: '' } });
    const up = await api(app, token).upload('/users/me/id-verification/documents', {
      kind: 'government_id',
    });
    expect(up.status).toBe(201);
    expect(up.body.profile.idVerification.documents).toHaveLength(1);
  });

  it('an admin verifies a pending volunteer; the volunteer can download their own file', async () => {
    const { app, outbox, settle } = buildTestApp();
    const volunteer = await pendingVolunteer(app);
    const admin = await signIn(app, { role: 'admin' });
    const client = api(app, admin.token);
    const list = await client.get('/admin/volunteers');
    expect(list.body.items).toHaveLength(1);
    const detail = await client.get(`/admin/volunteers/${volunteer.user._id}`);
    const docId = detail.body.volunteer.idVerification.documents[0].id;
    expect(
      (await client.get(`/admin/volunteers/${volunteer.user._id}/documents/${docId}`)).headers[
        'content-type'
      ],
    ).toBe('image/jpeg');
    const res = await client
      .post(`/admin/volunteers/${volunteer.user._id}/verification`)
      .send({ decision: 'verify' });
    expect(res.body.volunteer.idVerification.status).toBe('verified');
    await settle();
    expect(
      outbox.some(
        (m) => m.to === volunteer.user.email && /volunteer ID check is verified/.test(m.subject),
      ),
    ).toBe(true);
    const own = await api(app, volunteer.token).get(`/users/me/id-verification/documents/${docId}`);
    expect(own.status).toBe(200);
  });

  it('admin volunteer routes return 404 for non-volunteers', async () => {
    const { app } = buildTestApp();
    const donor = await signIn(app, { role: 'donor' });
    const admin = await signIn(app, { role: 'admin' });
    const res = await api(app, admin.token).get(`/admin/volunteers/${donor.user._id}`);
    expect(res.status).toBe(404);
  });

  it('adding a document to a verified ID check returns it to unsubmitted', async () => {
    const { app } = buildTestApp();
    const volunteer = await pendingVolunteer(app);
    const admin = await signIn(app, { role: 'admin' });
    await api(app, admin.token)
      .post(`/admin/volunteers/${volunteer.user._id}/verification`)
      .send({ decision: 'verify' });
    const res = await api(app, volunteer.token).upload('/users/me/id-verification/documents', {
      kind: 'other',
    });
    expect(res.body.profile.idVerification.status).toBe('unsubmitted');
    expect(await AuditLog.countDocuments({ action: 'verification.reset' })).toBe(1);
  });
});
