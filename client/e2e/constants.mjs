/** Ports and the seeded admin of the end-to-end stack (test data only). */
export const E2E = Object.freeze({
  apiPort: 4100,
  outboxPort: 4199,
  // Phase 5 test data (POST creates it; test stack only).
  fixturePort: 4198,
  clientPort: 4173,
  clientOrigin: 'http://localhost:4173',
  admin: Object.freeze({
    name: 'E2E Admin',
    email: 'admin@e2e.annmitra.test',
    phone: '+919800000000',
    password: 'E2e-Admin-Pass-1!',
  }),
});
