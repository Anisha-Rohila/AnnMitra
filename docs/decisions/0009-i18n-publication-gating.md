# ADR-0009: Translation drafts and publication gating

- Status: Accepted (2026-12-20)

## Decision
- English, Hindi and Punjabi strings are prepared with react-i18next.
- Hindi and Punjabi are **drafts** until a fluent reviewer approves them.
- `i18n.publishedLocales` defaults to `['en']`. Only published locales appear in the language
  switcher in production, so there is never a language option that shows unreviewed text.
- Draft locales can be previewed only in development or with an explicit preview flag in
  non-production builds.
- Admin-managed content (e.g. awareness tips) stores a review status per locale; unreviewed
  locales fall back to English.

## Consequences
- Translation review is a release step, not a code change: publishing a locale means updating
  the configuration after approval.
