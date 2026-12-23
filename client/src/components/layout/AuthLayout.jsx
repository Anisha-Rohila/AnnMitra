import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'framer-motion';
import { Brand, BrandMark } from './Brand.jsx';
import { LanguageSwitcher } from './LanguageSwitcher.jsx';
import { useFocusOnNavigate } from './useFocusOnNavigate.js';

const CHAIN = [
  ['people', 'bg-primary'],
  ['animals', 'bg-[#e7b53c]'],
  ['soil', 'bg-[#3d8f57]'],
];

/** Sample foods floating around the bowl, as in the Login reference (decorative). */
const CHIPS = [
  // Positions measured from the reference, relative to the 280 px orbit.
  ['chipRotis', 'bg-primary', '-left-[6.6rem] top-[2.2rem]', '0s'],
  ['chipDalChawal', 'bg-[#e7b53c]', 'left-[17.6rem] top-[7.1rem]', '1.2s'],
  ['chipSabzi', 'bg-[#3d8f57]', '-left-[5rem] top-[14.25rem]', '2.4s'],
];

/**
 * The bowl in a dashed orbit with three coloured dots and floating food chips
 * (docs/Warm Saffron Login@1x.png). Decorative: hidden from assistive technology; the chips
 * float only when the user has not asked for reduced motion (ADR-0010).
 */
function HeroIllustration() {
  const { t } = useTranslation();
  return (
    <div
      aria-hidden="true"
      style={{ animationDelay: '80ms' }}
      className="relative mt-8 hidden h-[19rem] motion-safe:animate-[rise_0.5s_ease-out_backwards] lg:block"
    >
      <div className="absolute left-1/2 top-1/2 size-[17.5rem] -translate-x-1/2 -translate-y-1/2">
        <div className="absolute inset-0 rounded-full border-2 border-dashed border-primary/35">
          <span className="absolute left-[7%] top-[16%] size-5 rounded-full bg-[#e0612f] ring-4 ring-panel" />
          <span className="absolute -right-[3px] top-[30%] size-5 rounded-full bg-[#e7b53c] ring-4 ring-panel" />
          <span className="absolute bottom-[-0.6rem] left-1/2 size-5 -translate-x-1/2 rounded-full bg-[#3d8f57] ring-4 ring-panel" />
        </div>
        <div className="absolute inset-5 flex items-center justify-center rounded-full bg-cream">
          <BrandMark className="size-44" />
        </div>
        {CHIPS.map(([key, dot, position, delay]) => (
          <span
            key={key}
            style={{ animationDelay: delay }}
            className={`absolute ${position} inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink shadow-[var(--shadow-chip)] motion-safe:animate-float`}
          >
            <span className={`size-2.5 rounded-full ${dot}`} />
            {t(`app.${key}`)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Split layout of the Login reference (docs/Warm Saffron Login@1x.png). */
export function AuthLayout({ children }) {
  const { t } = useTranslation();
  const mainRef = useFocusOnNavigate();
  // No entrance movement at all for users who ask for reduced motion (ADR-0010).
  const reduceMotion = useReducedMotion();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-2">
      <a href="#main" className="skip-link">
        {t('app.skipToContent')}
      </a>
      <aside className="relative overflow-hidden bg-panel px-6 py-8 sm:px-12 lg:py-12">
        <div
          aria-hidden="true"
          className="absolute -right-24 -top-24 size-80 rounded-full bg-[#ffdcb8]"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-20 -left-20 hidden size-56 rounded-full bg-[#ffdcb8]/70 lg:block"
        />
        <div className="relative">
          <div className="motion-safe:animate-[rise_0.5s_ease-out_backwards]">
            <Brand />
          </div>
          <HeroIllustration />
          <p
            style={{ animationDelay: '150ms' }}
            className="mt-8 font-heading text-4xl font-bold leading-tight text-ink motion-safe:animate-[rise_0.5s_ease-out_backwards] sm:text-5xl"
          >
            {t('app.heroTitle')}
            <br />
            <span className="relative inline-block text-primary">
              {t('app.heroAccent')}
              <span
                aria-hidden="true"
                className="absolute -bottom-1.5 left-0 h-1.5 w-full rounded-full bg-[#e7b53c]"
              />
            </span>
          </p>
          <p
            style={{ animationDelay: '250ms' }}
            className="mt-6 hidden max-w-md text-lg leading-relaxed text-ink-muted motion-safe:animate-[rise_0.5s_ease-out_backwards] sm:block"
          >
            {t('app.heroBody')}
          </p>
          <ul
            aria-label={t('app.chain')}
            style={{ animationDelay: '350ms' }}
            className="mt-7 hidden flex-wrap items-center motion-safe:animate-[rise_0.5s_ease-out_backwards] sm:flex"
          >
            {CHAIN.map(([key, dot], index) => (
              <li key={key} className="flex items-center">
                <span className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 py-2 font-medium text-ink">
                  <span aria-hidden="true" className={`size-2.5 rounded-full ${dot}`} />
                  {t(`app.${key}`)}
                </span>
                {index < CHAIN.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="mx-2 w-8 border-t-2 border-dashed border-primary"
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <main
        id="main"
        ref={mainRef}
        className="flex items-start justify-center bg-cream bg-[radial-gradient(#f1dcc6_1px,transparent_1px)] bg-[size:18px_18px] px-4 py-8 sm:px-8 lg:items-center"
      >
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="w-full max-w-md overflow-hidden rounded-[1.5rem] bg-white shadow-[var(--shadow-card)]"
        >
          <div aria-hidden="true" className="flex h-1.5">
            <span className="flex-[5] bg-primary" />
            <span className="flex-[4] bg-[#e7b53c]" />
            <span className="flex-[2] bg-[#3d8f57]" />
          </div>
          <div className="p-6 sm:p-8">
            <LanguageSwitcher className="mb-6 justify-end" />
            {children}
          </div>
        </motion.div>
      </main>
    </div>
  );
}
