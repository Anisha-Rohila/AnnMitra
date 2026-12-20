# ADR-0010: Warm Saffron contrast fix and multi-script fonts

- Status: Accepted (2026-12-20)

## Context
Calculated WCAG contrast ratios (approximate):
- `#C2541C` on `#FFF8F0` ≈ 4.35:1, on `#FFE9D2` ≈ 3.9:1. Both fail AA for normal text (4.5:1).
- White on `#C2541C` ≈ 4.6:1 (passes AA).

Baloo 2 covers Latin and Devanagari but not Gurmukhi; Inter covers neither Indic script.

## Decision
- Use `#C2541C` for filled buttons (white text), large headings, icons and accents.
- Add `primary-700 #9E4316` (≈ 6.1:1 on `#FFF8F0`, ≈ 5.5:1 on `#FFE9D2`) for links and
  small coloured text.
- Per-locale font stacks, self-hosted with @fontsource:

  | Locale | Headings | Body |
  |---|---|---|
  | en | Baloo 2 | Inter |
  | hi | Baloo 2 | Noto Sans Devanagari |
  | pa | Baloo Paaji 2 | Noto Sans Gurmukhi |

- Motion through Framer Motion with `MotionConfig reducedMotion="user"` and Tailwind
  `motion-safe:` variants.

## Consequences
- The brand colours are preserved while meeting WCAG 2.2 AA.
- Fonts work offline in the PWA and are not loaded from third-party CDNs.
