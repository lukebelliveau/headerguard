import { ALL_DNR_RESOURCE_TYPES, type DnrResourceType } from '../types/models';
import { t } from './i18n';

/**
 * RFC 7230 Section 3.2.6 HTTP token characters (`tchar`).
 * Disallows spaces, control characters, colons, CR/LF, and delimiters.
 */
const RFC7230_HEADER_NAME_REGEX = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Reject CR (\r), LF (\n), NUL (\0), and ASCII control characters (0x00-0x08, 0x0A-0x1F, 0x7F).
 * Horizontal tab (0x09) and space (0x20) are permitted in RFC 7230/9110 field-values.
 */
const FORBIDDEN_HEADER_VALUE_CHARS = /[\x00-\x08\x0a-\x1f\x7f]/;

/**
 * Strict domain/hostname pattern for DNR requestDomains / excludedRequestDomains.
 */
const DOMAIN_REGEX =
  /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|(?:\d{1,3}\.){3}\d{1,3})$/;

const RESOURCE_TYPE_SET = new Set<string>(ALL_DNR_RESOURCE_TYPES);

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function isValidHeaderName(name: string): boolean {
  return name.length > 0 && RFC7230_HEADER_NAME_REGEX.test(name);
}

export function validateHeaderName(name: string): ValidationResult {
  if (!name || name.length === 0) {
    return { valid: false, error: t('validationHeaderNameEmpty') };
  }
  if (/[\r\n]/.test(name)) {
    return { valid: false, error: t('validationHeaderNameCrlf') };
  }
  if (/\s/.test(name)) {
    return { valid: false, error: t('validationHeaderNameWhitespace') };
  }
  if (!RFC7230_HEADER_NAME_REGEX.test(name)) {
    return {
      valid: false,
      error: t('validationHeaderNameChars', [name]),
    };
  }
  return { valid: true };
}

export function validateHeaderValue(value: string): ValidationResult {
  if (/[\r\n]/.test(value)) {
    return {
      valid: false,
      error: t('validationHeaderValueCrlf'),
    };
  }
  if (FORBIDDEN_HEADER_VALUE_CHARS.test(value)) {
    return {
      valid: false,
      error: t('validationHeaderValueControl'),
    };
  }
  return { valid: true };
}

export function validateQueryParamKey(key: string): ValidationResult {
  if (!key || key.length === 0) {
    return { valid: false, error: t('validationQueryKeyEmpty') };
  }
  if (FORBIDDEN_HEADER_VALUE_CHARS.test(key) || /[\r\n]/.test(key)) {
    return { valid: false, error: t('validationQueryKeyControl') };
  }
  return { valid: true };
}

export function validateQueryParamValue(value: string): ValidationResult {
  if (FORBIDDEN_HEADER_VALUE_CHARS.test(value) || /[\r\n]/.test(value)) {
    return { valid: false, error: t('validationQueryValueControl') };
  }
  return { valid: true };
}

export function normalizeDomain(raw: string): string {
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//, '');
  cleaned = cleaned.replace(/^\*\./, '');
  cleaned = cleaned.replace(/\/.*$/, '');
  cleaned = cleaned.replace(/:\d+$/, '');
  cleaned = cleaned.replace(/\.+$/, '');
  return cleaned;
}

export function validateDomain(domain: string): ValidationResult {
  const normalized = domain.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, error: t('validationDomainEmpty') };
  }
  if (!DOMAIN_REGEX.test(normalized)) {
    return {
      valid: false,
      error: t('validationDomainInvalid', [domain]),
    };
  }
  return { valid: true };
}

/**
 * Validates regex syntax and checks for constructs rejected by Chrome/Edge DNR's RE2 engine
 * (lookaheads, lookbehinds, and backreferences).
 */
export function validateRe2Regex(pattern: string): ValidationResult {
  if (!pattern || pattern.trim().length === 0) {
    return { valid: false, error: t('validationRegexEmpty') };
  }
  if (/[\r\n\0]/.test(pattern)) {
    return { valid: false, error: t('validationRegexControl') };
  }
  try {
    new RegExp(pattern);
  } catch (err) {
    const message = err instanceof Error ? err.message : t('validationRegexInvalidFallback');
    return { valid: false, error: t('validationRegexSyntax', [message]) };
  }

  // Scan outside character classes for RE2-unsupported lookarounds and backreferences
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inCharClass && next !== undefined && /[1-9]/.test(next)) {
        return {
          valid: false,
          error: t('validationRegexBackreference', [`\\${next}`]),
        };
      }
      i++; // skip escaped character
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (!inCharClass && ch === '(' && pattern[i + 1] === '?') {
      const ahead2 = pattern.slice(i, i + 3);
      const ahead3 = pattern.slice(i, i + 4);
      if (ahead2 === '(?=' || ahead2 === '(?!' || ahead3 === '(?<=' || ahead3 === '(?<!') {
        return {
          valid: false,
          error: t('validationRegexLookaround'),
        };
      }
    }
  }

  return { valid: true };
}

export function normalizeResourceType(raw: string): DnrResourceType | null {
  const lower = raw.trim().toLowerCase();
  if (lower === 'fetch' || lower === 'xhr') {
    return 'xmlhttprequest';
  }
  if (RESOURCE_TYPE_SET.has(lower)) {
    return lower as DnrResourceType;
  }
  return null;
}
