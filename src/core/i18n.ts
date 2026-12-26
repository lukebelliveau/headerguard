import enMessages from '../../public/_locales/en/messages.json';

type RawMessage = {
  message: string;
  description?: string;
};

type RawMessages = Record<string, RawMessage>;

const englishMessages = enMessages as RawMessages;

export type MessageKey = keyof typeof enMessages;

function getChromeI18n(): typeof chrome.i18n | undefined {
  const maybeChrome = (globalThis as { chrome?: typeof chrome }).chrome;
  return maybeChrome?.i18n;
}

function applySubstitutions(template: string, substitutions?: string | string[]): string {
  if (substitutions === undefined) return template;
  const values = Array.isArray(substitutions) ? substitutions : [substitutions];
  return template.replace(/\$(\d+)/g, (match, index: string) => {
    const position = Number(index) - 1;
    if (position < 0 || position >= values.length) return match;
    return values[position] ?? '';
  });
}

/**
 * Resolves a localized UI string.
 * Uses chrome.i18n in extension pages and falls back to the bundled English
 * locale when running in Vitest, Vite dev preview, or SSR.
 */
export function t(key: MessageKey, substitutions?: string | string[]): string {
  const chromeI18n = getChromeI18n();
  if (chromeI18n?.getMessage) {
    const localized = chromeI18n.getMessage(key, substitutions);
    if (localized) return localized;
  }
  const fallback = englishMessages[key]?.message ?? key;
  return applySubstitutions(fallback, substitutions);
}

/**
 * Returns the browser UI language (e.g. "en-US", "ja", "zh-CN") with an English fallback.
 */
export function getUiLanguage(): string {
  const chromeI18n = getChromeI18n();
  if (chromeI18n?.getUILanguage) {
    const language = chromeI18n.getUILanguage();
    if (language) return language;
  }
  return 'en';
}
