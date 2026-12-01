import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocales } from 'expo-localization';
import en from './en.json';
import hi from './hi.json';
import kn from './kn.json';

export const supportedLanguages = ['en', 'hi', 'kn'] as const;
export type Language = (typeof supportedLanguages)[number];

const deviceLanguage = getLocales()[0]?.languageCode ?? 'en';
const initial: Language = (supportedLanguages as readonly string[]).includes(deviceLanguage)
  ? (deviceLanguage as Language)
  : 'en';

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, hi: { translation: hi }, kn: { translation: kn } },
  lng: initial,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  compatibilityJSON: 'v4',
});

export default i18n;
