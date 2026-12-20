/**
 * Hindi: DRAFT (ADR-0009). Not reviewed by a fluent reviewer; never shown in production
 * until `i18n.publishedLocales` includes `hi`. Missing keys fall back to English.
 */
export default {
  app: {
    tagline: 'बचा हुआ भोजन पहले लोगों तक, फिर पशुओं तक, फिर मिट्टी तक।',
    skipToContent: 'मुख्य सामग्री पर जाएँ',
    loading: 'लोड हो रहा है…',
    notCertified: 'अन्नमित्र भोजन की जाँच या प्रमाणन नहीं करता।',
  },
  nav: {
    dashboard: 'डैशबोर्ड',
    profile: 'प्रोफ़ाइल',
    organization: 'संस्था',
    verification: 'पहचान जाँच',
    sessions: 'डिवाइस',
    security: 'पासवर्ड',
    signIn: 'साइन इन',
    register: 'खाता बनाएँ',
    signOut: 'साइन आउट',
    language: 'भाषा',
    languageDraft: '{{name}} (मसौदा)',
  },
  roles: { donor: 'दाता', ngo: 'एनजीओ', volunteer: 'स्वयंसेवक', partner: 'साझेदार', admin: 'व्यवस्थापक' },
  status: {
    unsubmitted: 'जमा नहीं किया गया',
    pending: 'समीक्षा में',
    verified: 'सत्यापित',
    rejected: 'बदलाव ज़रूरी',
  },
  fields: {
    name: 'पूरा नाम',
    email: 'ईमेल पता',
    phone: 'मोबाइल नंबर',
    password: 'पासवर्ड',
    rememberMe: 'इस डिवाइस पर साइन इन रखें',
  },
  auth: {
    loginTitle: 'फिर से स्वागत है',
    loginLead: 'अपने आस-पास भोजन बचाने के लिए साइन इन करें।',
    loginButton: 'साइन इन',
    forgotLink: 'पासवर्ड भूल गए?',
    registerTitle: 'अपना खाता बनाएँ',
    registerButton: 'खाता बनाएँ',
    checkEmailTitle: 'अपना ईमेल देखें',
  },
  dashboard: { greeting: 'नमस्ते, {{name}}' },
  common: { save: 'बदलाव सहेजें', cancel: 'रद्द करें', back: 'वापस' },
};
