/**
 * i18n foundation (#108): typed dictionaries with English fallback.
 * Locale from localStorage `vyntheryx:locale`, else browser language.
 * Coverage is deliberately honest: shell strings (skip link, loading,
 * offline) are translated en/te today; page bodies remain English
 * until each page adopts t() — do not claim full localisation.
 */
export type Locale = 'en' | 'te';
const en = {
  'skipToMain': 'Skip to main content',
  'loading': 'Loading…',
  'offline': 'You are offline. Live agent data needs a connection.',
  'operatorUnlock': 'Operator unlock',
  'publicReadOnly': 'Public read-only view',
} as const;
export type MessageKey = keyof typeof en;
const te: Record<MessageKey, string> = {
  'skipToMain': 'ప్రధాన కంటెంట్‌కు వెళ్ళండి',
  'loading': 'లోడ్ అవుతోంది…',
  'offline': 'మీరు ఆఫ్‌లైన్‌లో ఉన్నారు. లైవ్ ఏజెంట్ డేటాకు కనెక్షన్ అవసరం.',
  'operatorUnlock': 'ఆపరేటర్ అన్‌లాక్',
  'publicReadOnly': 'పబ్లిక్ రీడ్-ఓన్లీ వీక్షణ',
};
const dictionaries: Record<Locale, Record<MessageKey, string>> = { en, te };
export function resolveLocale(stored?: string | null, browser?: string): Locale {
  if (stored === 'en' || stored === 'te') return stored;
  return (browser ?? '').toLowerCase().startsWith('te') ? 'te' : 'en';
}
export function currentLocale(): Locale {
  try {
    return resolveLocale(localStorage.getItem('vyntheryx:locale'), navigator.language);
  } catch {
    return 'en';
  }
}
export function t(key: MessageKey, locale: Locale = currentLocale()): string {
  return dictionaries[locale][key] ?? en[key];
}
export function setLocale(locale: Locale): void {
  try { localStorage.setItem('vyntheryx:locale', locale); } catch { /* private mode */ }
  document.documentElement.lang = locale;
}
