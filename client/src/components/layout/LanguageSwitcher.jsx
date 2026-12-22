import { useTranslation } from 'react-i18next';
import { changeLanguage, selectableLocales, useLocaleStore } from '../../i18n/index.js';

/**
 * Language choice (ADR-0009): published locales only; drafts appear only in development or a
 * preview build, labelled "(draft)". With one language nothing is shown.
 */
/** `compact`: smaller pills for the narrow desktop sidebar (still a 44 px target height). */
export function LanguageSwitcher({ className = '', compact = false }) {
  const { t, i18n } = useTranslation();
  const published = useLocaleStore((state) => state.published);
  const locales = selectableLocales(published);
  if (locales.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={t('nav.language')}
      className={`flex flex-wrap gap-2 ${className}`}
    >
      {locales.map(({ locale, draft }) => {
        const name = t(`languages.${locale}`, { lng: 'en' });
        const active = i18n.language === locale;
        return (
          <button
            key={locale}
            type="button"
            lang={locale}
            aria-pressed={active}
            onClick={() => changeLanguage(locale)}
            className={`min-h-11 rounded-full ${compact ? 'px-3 text-xs' : 'px-4 text-sm'} font-semibold ring-1 ring-inset ${
              active
                ? 'bg-primary text-white ring-primary'
                : 'bg-white text-ink ring-line hover:bg-panel'
            }`}
          >
            {draft ? t('nav.languageDraft', { name }) : name}
          </button>
        );
      })}
    </div>
  );
}
