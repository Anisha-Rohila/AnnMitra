# Developer setup and verification

Commands below exist in `package.json`; nothing here describes unbuilt features.

## Prerequisites

- Node **22** (`.nvmrc`; `engines` requires `>=22.12.0`). CI uses Node 22 on ubuntu.
- npm (workspaces: `client`, `server`, `shared`).
- Google Chrome, for Playwright (`channel: 'chrome'`; no browser download).
- No local MongoDB is needed for tests: `mongodb-memory-server` starts an in-memory replica set
  (the first run downloads the MongoDB binary).

## Setup

```sh
npm ci
cp .env.example .env   # fill in values; never commit .env
```

`.env.example` documents every variable. In production the server refuses to start without
SMTP and Cloudinary settings (`server/src/config/env.js`).

## Running

```sh
npm run dev:server     # API on http://localhost:4000 (needs MONGODB_URI, a replica set)
npm run dev:client     # http://localhost:5173, proxies /api to the server
npm run seed:admin -w server   # first admin; see server/README.md
```

## Verifying a change (same steps as CI)

```sh
npm run format:check
npm run lint
npm test               # shared, server, client (Vitest)
npm run build
npm run test:e2e -w client     # Playwright, after the build
npm audit && npm audit --omit=dev
git diff --check
```

`npm run check` runs format, lint, test and build in one go.

On a machine with little memory, run suites one at a time with one worker, for example
`cd server && npx vitest run --maxWorkers=1`.

The client suite already runs at most 2 workers (`maxWorkers: 2` in `client/vite.config.js`):
each worker runs its own jsdom, and one per core exhausted memory on an 8 GiB machine. This
reduces memory pressure; it does not guarantee that the heaviest full-app tests never pass
Vitest's 5 s timeout on a busy machine, so treat a single local timeout with care and use CI as
the reference.

## Troubleshooting

- **MongoDB start timeout in tests**: usually memory pressure; rerun the suite on its own.
- **Playwright cannot launch**: install Google Chrome.
- **Git Bash rewrites `/login`-style arguments into Windows paths**: drop the leading slash.
- **`sharp` fails to load**: reinstall with `npm ci` on the target platform; the lockfile
  includes the Windows and Linux x64 binaries.

## Where things are documented

- Architecture: `docs/ARCHITECTURE.md`; decisions: `docs/decisions/`.
- API: `server/README.md` (auth, profiles, organisations), `docs/phases/PHASE-4.md` (donations,
  food-safety rules).
- Phase status: `docs/phases/PHASE-4-PLAN.md` §40–41; Phase 5 handoff:
  `docs/phases/PHASE-5-HANDOFF.md`.
