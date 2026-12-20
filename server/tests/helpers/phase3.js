import request from 'supertest';
import { createUser, login } from './auth.js';

/** Minimal files whose first bytes match each accepted type (PHASE-3 §7). */
export const FILES = Object.freeze({
  pdf: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)]),
  png: Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(32, 1),
  ]),
  jpg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]),
  html: Buffer.from('<html><script>alert(1)</script></html>'),
});

export const LOCATION = Object.freeze({ lat: 30.6794, lng: 76.6094 });
export const ADDRESS = Object.freeze({
  line1: '12 Main Road',
  city: 'Landran',
  state: 'Punjab',
  postalCode: '140307',
});

/** A complete NGO profile body. */
export const ngoBody = (overrides = {}) => ({
  name: 'Annapurna Seva Trust',
  registrationNo: 'PB/2019/0042',
  address: { ...ADDRESS },
  location: { ...LOCATION },
  dailyCapacityServings: 300,
  beneficiaryCount: 120,
  dietaryAccepts: ['veg'],
  ...overrides,
});

/** A complete partner (animal shelter or compost) profile body. */
export const partnerBody = (overrides = {}) => ({
  name: 'Green Earth Compost',
  registrationNo: 'MC-7781',
  address: { ...ADDRESS },
  location: { ...LOCATION },
  ...overrides,
});

/** A complete donor food-business profile body. */
export const businessBody = (overrides = {}) => ({
  name: 'Sharma Caterers',
  fssaiNo: '12345678901234',
  address: { ...ADDRESS },
  location: { ...LOCATION },
  ...overrides,
});

/**
 * Create a user and sign in.
 * @param {import('express').Express} app
 * @param {object} [overrides] createUser overrides
 */
export async function signIn(app, overrides = {}) {
  const user = await createUser(overrides);
  const { accessToken } = await login(app, { email: user.email });
  return { user, token: accessToken };
}

/** Request builders with a bearer token. */
export function api(app, token) {
  const withAuth = (req) => (token ? req.set('Authorization', `Bearer ${token}`) : req);
  return {
    get: (path) => withAuth(request(app).get(`/api/v1${path}`)),
    post: (path) => withAuth(request(app).post(`/api/v1${path}`)),
    patch: (path) => withAuth(request(app).patch(`/api/v1${path}`)),
    put: (path) => withAuth(request(app).put(`/api/v1${path}`)),
    delete: (path) => withAuth(request(app).delete(`/api/v1${path}`)),
    upload: (path, { kind, file = FILES.pdf, name = 'certificate.pdf' } = {}) => {
      const req = withAuth(request(app).post(`/api/v1${path}`));
      if (kind !== undefined) req.field('kind', kind);
      return file === null ? req : req.attach('file', file, name);
    },
  };
}
