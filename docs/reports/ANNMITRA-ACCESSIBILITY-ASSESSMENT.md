# Accessibility and responsive assessment (2026-12-22)

## Automated browser sweep (Verified)

Chrome (system install, Playwright), the app served by Vite with mocked API responses, 13
routed pages × 5 widths (360, 390, 768, 1024, 1440 px) = **65 page loads**. Pages: login,
register, forgot password (guest); dashboard, Post food, My listings, organisation, profile,
sessions (donor); verification (volunteer); admin verifications, settings, food-safety rules.

| Check                                                       | Result                    |
| ----------------------------------------------------------- | ------------------------- |
| Horizontal overflow (`scrollWidth > innerWidth`)            | **0** of 65               |
| axe-core (WCAG 2.0/2.1 A and AA, WCAG 2.2 AA tags)          | **0 violations** in 65    |
| Console errors and page errors                              | **0** in 65               |
| Interactive elements smaller than 24 × 24 px                 | see below                 |

The only elements under 24 px were native radio buttons and checkboxes inside their text
labels (Post food, register, login "remember me"), inline text links inside sentences ("Sign
in", "Create account"), and the map attribution links drawn by Leaflet on the profile page.
Labelled native controls and inline links are exceptions in WCAG 2.5.8; axe's `target-size`
rule reported nothing. Screenshots at 360, 768 and 1440 px are in the session scratch folder
(not in the repository).

Note: the mocks did not serve `GET /organizations/me` or the admin settings endpoint, so the
dashboard's organisation card and the settings page showed "Not found." in the sweep. The real
server answers `200 { organization: null }` for a donor without an organisation (route code);
these were mock artefacts, not defects.

## Component tests (Verified)

axe assertions run in 10 client test files (sign-in, Phase 3 screens, Post food, My listings,
donation form and list, rule admin, live pickup preview). Reduced motion: measured in Chrome
earlier on 2026-12-22 (content visible at +50 ms with `prefers-reduced-motion: reduce`, no chip
animation running); Framer Motion uses `MotionConfig reducedMotion="user"`.

## Not verified

- **Screen readers** (NVDA, TalkBack, VoiceOver): no manual pass was done. axe results do not
  replace one. Priority **P1** before the pilot.
- **Keyboard walk-through of every page:** done for Post food only (Tab + Enter on every
  control sent no request). Other pages rely on component tests. **P2.**
- **Colour contrast in all states** (hover, disabled, error): axe checks rendered states only.
- **Language switching:** checked on My listings in Chrome (menu switches to Hindi; Phase 4
  labels stay English by design until translations are approved).
