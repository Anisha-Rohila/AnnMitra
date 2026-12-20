# ADR-0001: Technology stack

- Status: Accepted (2026-12-20). Amended by [ADR-0014](0014-phase-2-3-client-and-verification.md)
  D1 (approved 2026-12-20): React Router 7 instead of 6, because of security advisories with no
  6.x fix.

## Context
The project owner mandated a MERN stack in JavaScript.

## Decision
- **Language:** JavaScript (ES modules) everywhere. **Not TypeScript.**
- **Frontend:** React 18 + Vite, React Router 7 (ADR-0014 D1), TanStack Query 5, Zustand,
  React Hook Form + Zod, Tailwind CSS, Leaflet + OpenStreetMap, Socket.IO client,
  Framer Motion, react-i18next, vite-plugin-pwa, Recharts.
- **Backend:** Node.js + Express, Mongoose, Socket.IO, Multer + Cloudinary, Nodemailer,
  Zod, helmet, cors, express-rate-limit, bcrypt, jsonwebtoken, pino.
- **Database:** MongoDB Atlas (replica set, enabling multi-document transactions).
- **Testing:** Vitest, Supertest, mongodb-memory-server (replica-set mode), React Testing Library, axe.

## Consequences
- Without static types, correctness relies on Zod schemas (shared between client and server),
  JSDoc on public functions, ESLint and tests.
- Framer Motion, react-i18next, vite-plugin-pwa and Recharts are additions needed to meet the
  animation, language, PWA and dashboard requirements.
