# ADR-0002: Monorepo with npm workspaces and layered modules

- Status: Accepted (2026-12-20)

## Decision
- One repository with npm workspaces: `client/`, `server/`, `shared/`.
- `shared/` contains roles, status enums, config keys and Zod schemas used by both sides.
- Server code is organised by **feature module**; each module has
  `*.model.js`, `*.schema.js`, `*.service.js`, `*.controller.js`, `*.routes.js`.
- Layering: routes → controller (HTTP only) → service (business rules) → model.
- Client code is organised by **feature** under `src/features/`, with shared UI in
  `src/components/` and role dashboards in `src/dashboards/`.

## Consequences
- Business rules (allocation, reliability, safety, routing) live in services and pure
  functions that can be unit-tested without HTTP.
- Validation rules are defined once and reused by forms and API.
