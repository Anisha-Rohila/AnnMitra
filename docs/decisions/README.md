# Architecture Decision Records

Each record captures one decision, its context and consequences. Records are never deleted;
a changed decision gets a new record that supersedes the old one.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-technology-stack.md) | Technology stack (JavaScript, React 18 + Vite, Express) | Accepted |
| [0002](0002-monorepo-and-layering.md) | Monorepo with npm workspaces and layered modules | Accepted |
| [0003](0003-authentication-and-rbac.md) | JWT authentication with refresh rotation; two-layer RBAC | Accepted |
| [0004](0004-urgency-priority-and-feasibility.md) | Urgency split: donation priority vs candidate feasibility | Accepted |
| [0005](0005-offer-lifecycle-defaults.md) | Offer lifecycle defaults (5 min, 3 attempts, 10 km) | Accepted |
| [0006](0006-reliability-scoring.md) | Reliability scoring and pause rule | Accepted |
| [0007](0007-zero-waste-routing-and-animal-tier.md) | Zero-waste routing; animal tier gated by vet approval | Accepted |
| [0008](0008-ngo-self-pickup.md) | Optional NGO self-pickup | Accepted |
| [0009](0009-i18n-publication-gating.md) | Translation drafts and publication gating | Accepted |
| [0010](0010-design-system-contrast-and-fonts.md) | Warm Saffron contrast fix and multi-script fonts | Accepted |
| [0011](0011-food-safety-and-fssai.md) | Food-safety rules and FSSAI verification | Accepted (rule values pending) |
| [0012](0012-data-integrity-and-environment.md) | No fake data; repository outside OneDrive | Accepted |
| [0013](0013-phase-1-authentication-refinements.md) | Phase 1 auth refinements: 7/30-day sessions, `/api/v1`, change password, rate limits, email-only login, remember me | Accepted |
| [0014](0014-phase-2-3-client-and-verification.md) | Phase 2 and 3: React Router 7, `glob` override, O1–O4, Playwright, private document storage, verification state machine, organisation model, ClamAV before production, E2E in CI | Accepted |
| [0015](0015-phase-4-food-safety-and-donations.md) | Phase 4: FSSAI findings, binding-citation food-safety rules (inactive, fail closed), donations, photos (`sharp`), declaration options (not chosen), Use-by vs Best Before | **Proposed** (revision 4; §8 items 1, 6 (Q12 `start_of_day`) and 7 approved; others pending) |
| [0016](0016-phase-5-human-tier-allocation-and-offers.md) | Phase 5: human-tier allocation and offers, `review_required` safety review, admin relisting, four new system audit actions, 15-second polling | **Accepted** (2026-12-27; drafted 2026-12-26; owner decisions 1–24 recorded 2026-12-26, decision 25 on 2026-12-27; implemented uncommitted 2026-12-27; nothing scheduled, no rule active, posting closed) |
