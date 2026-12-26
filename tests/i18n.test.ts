import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { materializeAuthPreset } from '../src/core/authPresets';
import { detectProfileConflicts } from '../src/core/conflictDetector';
import { decryptVault } from '../src/core/cryptoVault';
import { createDefaultState, createEmptyProfile } from '../src/core/defaults';
import { importModHeaderJson, importProfilesFromJson } from '../src/core/importers';
import { compileProfilesToDnrRules } from '../src/core/ruleCompiler';
import { validateDomain, validateHeaderName, validateRe2Regex } from '../src/core/validation';
import type { Profile } from '../src/types/models';
import { getUiLanguage, t } from '../src/ui/i18n';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = ['en', 'ja', 'zh_CN', 'de', 'fr', 'es', 'pt_BR', 'ko'] as const;
const MAX_EXT_DESCRIPTION_LENGTH = 132;

type LocaleMessages = Record<string, { message: string; description?: string }>;

function localePath(locale: string): string {
  return resolve(ROOT, 'public', '_locales', locale, 'messages.json');
}

function loadLocale(locale: string): LocaleMessages {
  const path = localePath(locale);
  expect(existsSync(path), `missing locale file: ${path}`).toBe(true);
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  expect(parsed && typeof parsed === 'object' && !Array.isArray(parsed)).toBe(true);
  return parsed as LocaleMessages;
}

function extractPlaceholders(message: string): string[] {
  const positional = message.match(/\$\d+/g) ?? [];
  const named = message.match(/\$[A-Za-z][A-Za-z0-9_]*\$/g) ?? [];
  return [...new Set([...positional, ...named])].sort();
}


function message(messages: LocaleMessages, key: string): string {
  const entry = messages[key];
  if (!entry) throw new Error(`Missing message key: ${key}`);
  return entry.message;
}

function applyPositionalSubstitutions(template: string, substitutions?: string | string[]): string {
  if (substitutions === undefined) return template;
  const values = Array.isArray(substitutions) ? substitutions : [substitutions];
  return template.replace(/\$(\d+)/g, (match, index: string) => {
    const position = Number(index) - 1;
    if (position < 0 || position >= values.length) return match;
    return values[position] ?? '';
  });
}

function installChromeLocale(locale: string) {
  const messages = loadLocale(locale);
  const globalScope = globalThis as { chrome?: unknown };
  const original = globalScope.chrome;
  let calls = 0;

  globalScope.chrome = {
    i18n: {
      getMessage: (key: string, substitutions?: string | string[]) => {
        calls++;
        const template = messages[key]?.message;
        if (!template) return '';
        return applyPositionalSubstitutions(template, substitutions);
      },
      getUILanguage: () => locale,
    },
  };

  return {
    messages,
    getCalls: () => calls,
    restore: () => {
      if (original === undefined) {
        delete globalScope.chrome;
      } else {
        globalScope.chrome = original;
      }
    },
  };
}

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  const now = '2026-12-25T13:00:00.000Z';
  return {
    id: 'prof_i18n_1',
    name: 'Profile 1',
    color: '#10b981',
    enabled: true,
    priority: 10,
    requestHeaders: [],
    responseHeaders: [],
    queryParams: [],
    authPresets: [],
    scope: { includeDomains: [], excludeDomains: [] },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('i18n locale files', () => {
  it('provides all 8 locale files as valid JSON', () => {
    for (const locale of LOCALES) {
      const messages = loadLocale(locale);
      expect(Object.keys(messages).length, `${locale} has messages`).toBeGreaterThan(0);
    }
  });

  it('has 100% key parity with en and zero empty messages', () => {
    const en = loadLocale('en');
    const enKeys = Object.keys(en).sort();

    for (const locale of LOCALES) {
      const messages = loadLocale(locale);
      const localeKeys = Object.keys(messages).sort();
      expect(localeKeys, `${locale} keys match en`).toEqual(enKeys);

      for (const key of enKeys) {
        const entry = messages[key];
        expect(entry, `${locale}.${key} exists`).toBeDefined();
        expect(typeof entry?.message, `${locale}.${key} message is a string`).toBe('string');
        expect(entry?.message.trim().length, `${locale}.${key} is non-empty`).toBeGreaterThan(0);
      }
    }
  });

  it('preserves placeholder parity with en in every locale', () => {
    const en = loadLocale('en');

    for (const locale of LOCALES) {
      const messages = loadLocale(locale);
      for (const [key, enEntry] of Object.entries(en)) {
        const expected = extractPlaceholders(enEntry.message);
        const actual = extractPlaceholders(messages[key]?.message ?? '');
        expect(actual, `${locale}.${key} placeholders match en`).toEqual(expected);
      }
    }
  });

  it('keeps extDescription within the 132-character Chrome Web Store limit', () => {
    for (const locale of LOCALES) {
      const messages = loadLocale(locale);
      const description = messages.extDescription?.message ?? '';
      expect(description.length, `${locale} extDescription length`).toBeLessThanOrEqual(
        MAX_EXT_DESCRIPTION_LENGTH
      );
      expect(description.length, `${locale} extDescription non-empty`).toBeGreaterThan(0);
    }
  });

  it('keeps the HeaderGuard brand name untranslated', () => {
    for (const locale of LOCALES) {
      const messages = loadLocale(locale);
      expect(messages.extName?.message, `${locale} extName`).toBe('HeaderGuard');
      expect(messages.extShortName?.message, `${locale} extShortName`).toBe('HeaderGuard');
    }
  });
});

describe('manifest localization', () => {
  it('declares default_locale and __MSG_* references for localized manifest fields', () => {
    const manifestPath = resolve(ROOT, 'public', 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      default_locale?: string;
      name?: string;
      short_name?: string;
      description?: string;
      action?: { default_title?: string };
    };
    expect(manifest.default_locale).toBe('en');
    expect(manifest.name).toBe('__MSG_extName__');
    expect(manifest.short_name).toBe('__MSG_extShortName__');
    expect(manifest.description).toBe('__MSG_extDescription__');
    expect(manifest.action?.default_title).toBe('__MSG_extActionTitle__');
  });
});

describe('i18n helper', () => {
  it('falls back to bundled English strings and substitutes positional placeholders', () => {
    expect(t('commonCopy')).toBe('Copy');
    expect(t('commonCopied', 'cURL')).toBe('Copied cURL');
    expect(t('popupCopiedCurlCount', ['3'])).toBe('Copied cURL (3)');
    expect(t('popupScopedSkips', ['api.example.com', 'other.com'])).toBe(
      'Scoped to api.example.com — skips other.com'
    );
    expect(t('optionsImportDetected', ['modheader', '2', '3', '4'])).toBe(
      'Detected modheader: 2 profile(s), 3 request header(s), 4 response header(s).'
    );
  });

  it('returns the UI language with an English fallback outside an extension context', () => {
    expect(getUiLanguage()).toBe('en');
  });

  it('delegates to chrome.i18n when running inside an extension context', () => {
    const globalScope = globalThis as { chrome?: unknown };
    const original = globalScope.chrome;
    try {
      globalScope.chrome = {
        i18n: {
          getMessage: (key: string, substitutions?: string | string[]) =>
            `[${key}:${Array.isArray(substitutions) ? substitutions.join('|') : (substitutions ?? '')}]`,
          getUILanguage: () => 'de-DE',
        },
      };
      expect(t('commonCopy')).toBe('[commonCopy:]');
      expect(t('commonCopied', 'cURL')).toBe('[commonCopied:cURL]');
      expect(t('popupScopedSkips', ['a', 'b'])).toBe('[popupScopedSkips:a|b]');
      expect(getUiLanguage()).toBe('de-DE');
    } finally {
      if (original === undefined) {
        delete globalScope.chrome;
      } else {
        globalScope.chrome = original;
      }
    }
  });
});

describe('core localization through chrome.i18n.getMessage', () => {
  it('resolves validation, auth, importer, compiler, conflict, vault, and default strings in German', async () => {
    const env = installChromeLocale('de');
    const { messages: de } = env;
    try {
      expect(getUiLanguage()).toBe('de');

      // validation.ts
      expect(validateHeaderName('').error).toBe(message(de, 'validationHeaderNameEmpty'));
      expect(validateHeaderName('Bad Header').error).toBe(
        message(de, 'validationHeaderNameWhitespace')
      );
      expect(validateHeaderName('Bad:Header').error).toBe(
        applyPositionalSubstitutions(message(de, 'validationHeaderNameChars'), 'Bad:Header')
      );
      expect(validateDomain('bad domain').error).toBe(
        applyPositionalSubstitutions(message(de, 'validationDomainInvalid'), 'bad domain')
      );
      expect(validateRe2Regex('(?=foo)').error).toBe(message(de, 'validationRegexLookaround'));
      expect(validateRe2Regex('(a)\\1').error).toBe(
        applyPositionalSubstitutions(message(de, 'validationRegexBackreference'), '\\1')
      );

      // authPresets.ts
      expect(
        materializeAuthPreset({ id: 'a1', enabled: true, type: 'bearer', token: '' }).error
      ).toBe(message(de, 'authErrorBearerMissingToken'));
      expect(
        materializeAuthPreset({ id: 'a2', enabled: true, type: 'basic' }).error
      ).toBe(message(de, 'authErrorBasicMissing'));
      expect(
        materializeAuthPreset({ id: 'a3', enabled: true, type: 'apiKey', headerName: '', apiKey: 'k' }).error
      ).toBe(message(de, 'authErrorApiKeyMissingHeader'));

      // importers.ts
      expect(() => importProfilesFromJson('not json')).toThrow(message(de, 'importErrorInvalidJson'));
      expect(() =>
        importProfilesFromJson(JSON.stringify({ format: 'headerguard-vault', version: 1 }))
      ).toThrow(message(de, 'importErrorEncryptedVault'));
      expect(() => importModHeaderJson('not json')).toThrow(
        message(de, 'importErrorModHeaderInvalidJson')
      );

      const modHeaderResult = importModHeaderJson([
        {
          title: 'Staging',
          headers: [{ enabled: true, name: 'X-Env', value: 'staging' }],
          filters: [{ enabled: true, type: 'requestMethod', value: 'POST' }],
        },
      ]);
      expect(modHeaderResult.warnings[0]).toBe(
        applyPositionalSubstitutions(message(de, 'importWarnUnsupportedFilterType'), [
          'Staging',
          'requestMethod',
        ])
      );

      // conflictDetector.ts
      const conflicts = detectProfileConflicts([
        makeProfile({
          id: 'p_high',
          name: 'High',
          priority: 20,
          requestHeaders: [
            { id: 'h1', enabled: true, operation: 'set', name: 'X-Test', value: 'one' },
          ],
        }),
        makeProfile({
          id: 'p_low',
          name: 'Low',
          priority: 10,
          requestHeaders: [
            { id: 'h2', enabled: true, operation: 'set', name: 'X-Test', value: 'two' },
          ],
        }),
      ]);
      expect(conflicts).toHaveLength(1);
      const conflict = conflicts[0]!;
      expect(conflict.overlapSummary).toBe(message(de, 'conflictAllUrls'));
      expect(conflict.message).toBe(
        applyPositionalSubstitutions(message(de, 'conflictMessageOverride'), [
          'High',
          'set',
          'Low',
          'set',
          message(de, 'conflictTargetRequestHeader'),
          'X-Test',
          message(de, 'conflictAllUrls'),
        ])
      );
      expect(conflict.suggestion).toBe(
        applyPositionalSubstitutions(message(de, 'conflictSuggestionOverride'), [
          message(de, 'conflictTargetRequestHeader'),
        ])
      );

      // ruleCompiler.ts
      const invalidHeaderResult = compileProfilesToDnrRules([
        makeProfile({
          requestHeaders: [
            { id: 'h1', enabled: true, operation: 'set', name: 'Bad Header', value: 'x' },
          ],
        }),
      ]);
      expect(invalidHeaderResult.diagnostics[0]?.message).toBe(
        message(de, 'validationHeaderNameWhitespace')
      );

      const mutuallyExclusive = compileProfilesToDnrRules([
        makeProfile({
          requestHeaders: [
            { id: 'h1', enabled: true, operation: 'set', name: 'X-Test', value: '1' },
          ],
          scope: {
            includeDomains: [],
            excludeDomains: [],
            urlFilter: '||example.com/',
            regexFilter: '^https://example\\.com/',
          },
        }),
      ]);
      expect(mutuallyExclusive.diagnostics[0]?.message).toBe(
        message(de, 'ruleMutuallyExclusiveFilters')
      );

      // cryptoVault.ts
      await expect(decryptVault('not json', 'passphrase-123')).rejects.toThrow(
        message(de, 'vaultErrorInvalidJson')
      );
      await expect(
        decryptVault(JSON.stringify({ format: 'wrong', version: 1 }), 'passphrase-123')
      ).rejects.toThrow(message(de, 'vaultErrorInvalidFormat'));

      // defaults.ts
      expect(createDefaultState().profiles[0]?.name).toBe(message(de, 'defaultProfileName'));
      expect(createEmptyProfile().name).toBe(message(de, 'defaultNewProfileName'));

      expect(env.getCalls()).toBeGreaterThan(0);
    } finally {
      env.restore();
    }
  });
});
