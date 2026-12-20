# ADR-0012: No fake data; repository outside OneDrive

- Status: Accepted (2026-12-20)

## Decision
- Production features never show fake data or controls that do nothing. Features that belong
  to a later phase are not shown until that phase is built.
- Production receives only reference data (safety rules, categories, tips, config defaults).
- A `seed:dev` script with clearly labelled sample data is allowed for local development and
  refuses to run when `NODE_ENV=production`.
- The repository will be **moved outside OneDrive before dependencies are installed**, to avoid
  `node_modules` sync, file locking and slow installs.
- Pilot: CEC Landran. Pilot settings (centre, service radius) live in config.

## Consequences
- Dashboards show empty states until real activity exists.
