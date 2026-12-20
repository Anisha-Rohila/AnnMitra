# AnnMitra — Mandatory Requirements

AnnMitra is a MERN-based food rescue and zero-waste management platform.
This document is the source of truth for scope. Requirements here must not be
simplified or removed. Design decisions that refine them are recorded in
[`decisions/`](decisions/README.md).

Status: **Approved in principle — 2026-12-20.** Phase 0 (project foundation) is implemented.
Phase 1 (authentication) is approved. Phases 2 (design system and client) and 3 (profiles,
organisations, verification, system settings) are approved; see
[phases/PHASE-2.md](phases/PHASE-2.md) and [phases/PHASE-3.md](phases/PHASE-3.md).

---

## 1. User roles

| Role | Notes |
|---|---|
| Donor | Individuals or food businesses with surplus food |
| NGO | Verified organisations that receive human-safe food |
| Volunteer | Collect and deliver food |
| Partner | Subtype `animal_shelter` or `compost` |
| Admin | Created only via a seed script, never via public signup |

## 2. Zero-waste chain: People → Animals → Soil

- Food safe for human consumption goes to verified NGOs.
- Food unsuitable for humans may go to animal shelters **only** when it meets an
  admin-managed, **veterinarian-approved** animal food rule.
- Remaining unsuitable food goes to compost partners.
- Never assume that human-unsafe food is suitable for animals.
- The animal tier stays **disabled** until a qualified veterinarian approves the rules.
  Food is never routed to animals without an active, approved rule.
- Complete waste-routing records are maintained (WasteRoute).

## 3. Smart allocation

- Multi-factor score: **0.30·D + 0.25·C + 0.20·U + 0.15·R + 0.10·N**
  - D distance, C capacity, U urgency (*candidate feasibility*, see ADR-0004),
    R reliability, N NGO need.
- **Donation priority:** donations with the least remaining safe time are allocated first.
- **Candidate feasibility:** whether the NGO/partner can collect before the safe-until deadline.
- NGO/partner offer timeout: **5 minutes**.
- Maximum **3 attempts per tier**.
- Initial matching radius: **10 km**.
- Offer timeouts, retry limits and reassignment logic are required; all settings are
  admin-configurable.

## 4. Reliability and impact

| Event | Change |
|---|---|
| Starting score | 70 |
| On-time completion | +2 |
| Late completion | −3 |
| No-show | −8 |
| Timely decline | 0 |
| Offer timeout | 0 (recorded for monitoring) |

- Score below **60**: offers paused for **3 days** and admin notified.
- All changes are stored as append-only ReliabilityEvent records.
- Impact dashboards: meals rescued, food waste diverted, badges and awareness tips.

## 5. Food safety

- Prepared time and safe-until timer.
- Storage conditions.
- Allergens and dietary information.
- Food photos and safety declaration.
- Server-side safety validation.
- Automatic expiry.
- Volunteer (and NGO self-pickup) condition checklist.
- Safety reports and admin review.
- AnnMitra **never claims to certify food safety**.
- Current FSSAI guidance must be verified before safety rules are finalised.

## 6. UI/UX — Warm Saffron design system

| Token | Value |
|---|---|
| Primary | `#C2541C` |
| Panels | `#FFE9D2`, `#FFF8F0` |
| Text | `#2A1D14` |
| Headings | Baloo 2 |
| Body | Inter |

- Premium, modern, responsive, mobile-first UI.
- Smooth animations and micro-interactions; reduced-motion support.
- English, Hindi and Punjabi. Hindi and Punjabi are drafts and must not be published
  until a fluent reviewer approves them.
- Voice input support.
- Accessibility.
- Installable PWA.
- Role-specific dashboards.

## 7. Database models

At minimum: User, Organization, Donation, Offer, Pickup, WasteRoute, AnimalFoodRule,
Report, Notification, AuditLog. (Additional models are listed in ARCHITECTURE.md.)

## 8. Technology

JavaScript (not TypeScript), React 18 + Vite, Node.js + Express, MongoDB Atlas + Mongoose,
Socket.IO, Tailwind CSS, TanStack Query, Zustand, React Hook Form + Zod,
Leaflet + OpenStreetMap, Cloudinary, JWT authentication.

## 9. Pilot

Initial pilot: **CEC Landran**.

## 10. Development rules

- Preserve all requirements above; do not simplify or remove core features.
- Work phase by phase; stop after each phase for review and approval.
- Keep frontend and backend properly structured.
- Every implemented feature must be functional.
- No fake data or non-functional buttons in production features.
- Add tests for important business logic and security.
- NGO self-pickup is allowed for verified NGOs, with the same checklist, OTP,
  proof and reliability rules as volunteers.
