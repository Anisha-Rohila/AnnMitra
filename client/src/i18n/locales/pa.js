/**
 * Punjabi: DRAFT (ADR-0009). Not reviewed by a fluent reviewer; never shown in production
 * until `i18n.publishedLocales` includes `pa`. Missing keys fall back to English.
 */
export default {
  app: {
    tagline: 'ਬਚਿਆ ਭੋਜਨ ਪਹਿਲਾਂ ਲੋਕਾਂ ਤੱਕ, ਫਿਰ ਜਾਨਵਰਾਂ ਤੱਕ, ਫਿਰ ਮਿੱਟੀ ਤੱਕ।',
    skipToContent: 'ਮੁੱਖ ਸਮੱਗਰੀ ’ਤੇ ਜਾਓ',
    loading: 'ਲੋਡ ਹੋ ਰਿਹਾ ਹੈ…',
    notCertified: 'ਅੰਨਮਿੱਤਰ ਭੋਜਨ ਦੀ ਜਾਂਚ ਜਾਂ ਪ੍ਰਮਾਣਨ ਨਹੀਂ ਕਰਦਾ।',
  },
  nav: {
    dashboard: 'ਡੈਸ਼ਬੋਰਡ',
    profile: 'ਪ੍ਰੋਫਾਈਲ',
    organization: 'ਸੰਸਥਾ',
    verification: 'ਪਛਾਣ ਜਾਂਚ',
    sessions: 'ਡਿਵਾਈਸ',
    security: 'ਪਾਸਵਰਡ',
    signIn: 'ਸਾਈਨ ਇਨ',
    register: 'ਖਾਤਾ ਬਣਾਓ',
    signOut: 'ਸਾਈਨ ਆਉਟ',
    language: 'ਭਾਸ਼ਾ',
    languageDraft: '{{name}} (ਖਰੜਾ)',
  },
  roles: { donor: 'ਦਾਨੀ', ngo: 'ਐਨਜੀਓ', volunteer: 'ਵਲੰਟੀਅਰ', partner: 'ਸਾਥੀ', admin: 'ਪ੍ਰਬੰਧਕ' },
  status: {
    unsubmitted: 'ਜਮ੍ਹਾਂ ਨਹੀਂ ਕੀਤਾ',
    pending: 'ਸਮੀਖਿਆ ਅਧੀਨ',
    verified: 'ਪ੍ਰਮਾਣਿਤ',
    rejected: 'ਤਬਦੀਲੀਆਂ ਲੋੜੀਂਦੀਆਂ',
  },
  fields: {
    name: 'ਪੂਰਾ ਨਾਮ',
    email: 'ਈਮੇਲ ਪਤਾ',
    phone: 'ਮੋਬਾਈਲ ਨੰਬਰ',
    password: 'ਪਾਸਵਰਡ',
    rememberMe: 'ਇਸ ਡਿਵਾਈਸ ’ਤੇ ਸਾਈਨ ਇਨ ਰੱਖੋ',
  },
  auth: {
    loginTitle: 'ਮੁੜ ਜੀ ਆਇਆਂ ਨੂੰ',
    loginLead: 'ਆਪਣੇ ਨੇੜੇ ਭੋਜਨ ਬਚਾਉਣ ਲਈ ਸਾਈਨ ਇਨ ਕਰੋ।',
    loginButton: 'ਸਾਈਨ ਇਨ',
    forgotLink: 'ਪਾਸਵਰਡ ਭੁੱਲ ਗਏ?',
    registerTitle: 'ਆਪਣਾ ਖਾਤਾ ਬਣਾਓ',
    registerButton: 'ਖਾਤਾ ਬਣਾਓ',
    checkEmailTitle: 'ਆਪਣੀ ਈਮੇਲ ਵੇਖੋ',
  },
  dashboard: { greeting: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, {{name}}' },
  common: { save: 'ਤਬਦੀਲੀਆਂ ਸੰਭਾਲੋ', cancel: 'ਰੱਦ ਕਰੋ', back: 'ਵਾਪਸ' },
};
