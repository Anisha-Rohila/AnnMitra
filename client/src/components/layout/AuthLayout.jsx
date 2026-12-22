import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'framer-motion';
import { Brand, BrandMark } from './Brand.jsx';
import { LanguageSwitcher } from './LanguageSwitcher.jsx';
import { useFocusOnNavigate } from './useFocusOnNavigate.js';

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
        <div className="relative">
          <Brand />
          <div className="mt-10 hidden justify-center lg:flex" aria-hidden="true">
            <div className="flex size-60 items-center justify-center rounded-full bg-cream border-2 border-dashed border-primary/40">
              <BrandMark className="size-36" />
            </div>
          </div>
          <p className="mt-8 font-heading text-4xl font-bold leading-tight text-ink sm:text-5xl">
            {t('app.heroTitle')}
            <br />
            <span className="text-primary-700">{t('app.heroAccent')}</span>
          </p>
          <p className="mt-4 hidden max-w-md text-ink-muted sm:block">{t('app.heroBody')}</p>
          <ul
            aria-label={t('app.chain')}
            className="mt-6 hidden flex-wrap items-center gap-2 sm:flex"
          >
            {[
              ['people', 'bg-primary'],
              ['animals', 'bg-[#e7b53c]'],
              ['soil', 'bg-[#3d8f57]'],
            ].map(([key, dot]) => (
              <li
                key={key}
                className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 font-medium"
              >
                <span aria-hidden="true" className={`size-2.5 rounded-full ${dot}`} />
                {t(`app.${key}`)}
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
