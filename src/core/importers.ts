import type {
  DnrResourceType,
  HeaderOperation,
  HeaderRule,
  ImportResult,
  Profile,
  QueryParamRule,
  UrlScopeFilter,
} from '../types/models';
import { createId, PROFILE_COLORS } from './defaults';
import {
  normalizeDomain,
  normalizeResourceType,
  validateDomain,
  validateRe2Regex,
} from './validation';

interface ModHeaderEntry {
  enabled?: boolean;
  name?: string;
  value?: string;
  comment?: string;
  appendMode?: boolean;
  remove?: boolean;
  operation?: string;
}

interface ModHeaderFilter {
  enabled?: boolean;
  type?: string;
  urlPattern?: string;
  urlRegex?: string;
  pattern?: string;
  value?: string;
  exclude?: boolean;
}

interface ModHeaderQueryParam {
  enabled?: boolean;
  name?: string;
  key?: string;
  value?: string;
  comment?: string;
  remove?: boolean;
  operation?: string;
}

interface ModHeaderProfileRaw {
  title?: string;
  shortTitle?: string;
  name?: string;
  version?: number;
  appendMode?: boolean;
  headers?: ModHeaderEntry[];
  respHeaders?: ModHeaderEntry[];
  removeHeaders?: Array<ModHeaderEntry | string>;
  removeRespHeaders?: Array<ModHeaderEntry | string>;
  filters?: ModHeaderFilter[];
  urlFilters?: ModHeaderFilter[];
  urlParams?: ModHeaderQueryParam[];
  queryParams?: ModHeaderQueryParam[];
}

export type DetectedFormat =
  | 'modheader'
  | 'headerguard'
  | 'headerguard-redacted'
  | 'vault'
  | 'unknown';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function looksLikeModHeaderProfile(item: unknown): item is ModHeaderProfileRaw {
  if (!isRecord(item)) return false;
  return (
    Array.isArray(item.headers) ||
    Array.isArray(item.respHeaders) ||
    Array.isArray(item.filters) ||
    Array.isArray(item.urlFilters) ||
    typeof item.title === 'string'
  );
}

export function detectImportFormat(data: unknown): DetectedFormat {
  if (isRecord(data)) {
    if (data.format === 'headerguard-vault') return 'vault';
    if (data.format === 'headerguard-redacted' && Array.isArray(data.profiles)) {
      return 'headerguard-redacted';
    }
    if (data.format === 'headerguard-profiles' && Array.isArray(data.profiles)) {
      return 'headerguard';
    }
    if (Array.isArray(data.profiles) && data.profiles.length > 0) {
      const first = data.profiles[0];
      if (isRecord(first) && Array.isArray(first.requestHeaders)) {
        return 'headerguard';
      }
      if (looksLikeModHeaderProfile(first)) {
        return 'modheader';
      }
    }
    if (looksLikeModHeaderProfile(data)) {
      return 'modheader';
    }
  }

  if (Array.isArray(data) && data.length > 0) {
    const first = data[0];
    if (isRecord(first) && Array.isArray(first.requestHeaders)) {
      return 'headerguard';
    }
    if (data.some(looksLikeModHeaderProfile)) {
      return 'modheader';
    }
  }

  return 'unknown';
}

function parseHeaderEntries(
  entries: ModHeaderEntry[] | undefined,
  profileAppendMode: boolean,
  prefix: string
): HeaderRule[] {
  if (!Array.isArray(entries)) return [];
  const result: HeaderRule[] = [];

  for (const item of entries) {
    if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
    let operation: HeaderOperation = 'set';
    if (item.remove === true || item.operation === 'remove') {
      operation = 'remove';
    } else if (
      item.appendMode === true ||
      item.operation === 'append' ||
      profileAppendMode
    ) {
      operation = 'append';
    }

    result.push({
      id: createId(prefix),
      enabled: item.enabled !== false,
      operation,
      name: item.name.trim(),
      value: operation === 'remove' ? '' : String(item.value ?? ''),
      ...(item.comment ? { comment: String(item.comment) } : {}),
    });
  }

  return result;
}

function parseRemoveHeaderEntries(
  entries: Array<ModHeaderEntry | string> | undefined,
  prefix: string
): HeaderRule[] {
  if (!Array.isArray(entries)) return [];
  const result: HeaderRule[] = [];
  for (const item of entries) {
    if (typeof item === 'string' && item.trim()) {
      result.push({
        id: createId(prefix),
        enabled: true,
        operation: 'remove',
        name: item.trim(),
        value: '',
      });
    } else if (item && typeof item === 'object' && typeof item.name === 'string' && item.name.trim()) {
      result.push({
        id: createId(prefix),
        enabled: item.enabled !== false,
        operation: 'remove',
        name: item.name.trim(),
        value: '',
        ...(item.comment ? { comment: String(item.comment) } : {}),
      });
    }
  }
  return result;
}

function parseModHeaderFilters(
  rawFilters: ModHeaderFilter[],
  profileTitle: string,
  warnings: string[]
): { scope: UrlScopeFilter; filterCount: number } {
  const includeDomains: string[] = [];
  const excludeDomains: string[] = [];
  const regexPatterns: string[] = [];
  const resourceTypes: DnrResourceType[] = [];
  let filterCount = 0;

  for (const filter of rawFilters) {
    if (!filter || filter.enabled === false) continue;
    const rawType = (filter.type ?? 'url').toLowerCase();
    const rawPattern = (filter.urlRegex ?? filter.urlPattern ?? filter.pattern ?? filter.value ?? '').trim();
    if (!rawPattern) continue;

    if (rawType === 'domain' || rawType === 'tabdomain' || rawType === 'host') {
      const normalized = normalizeDomain(rawPattern);
      const check = validateDomain(normalized);
      if (!check.valid) {
        warnings.push(
          `Profile "${profileTitle}": skipped invalid domain filter "${rawPattern}".`
        );
        continue;
      }
      if (filter.exclude) {
        if (!excludeDomains.includes(normalized)) excludeDomains.push(normalized);
      } else {
        if (!includeDomains.includes(normalized)) includeDomains.push(normalized);
      }
      filterCount++;
      continue;
    }

    if (rawType === 'resourcetype') {
      const rt = normalizeResourceType(rawPattern);
      if (rt) {
        if (!resourceTypes.includes(rt)) resourceTypes.push(rt);
        filterCount++;
      } else {
        warnings.push(
          `Profile "${profileTitle}": skipped unsupported resourceType filter "${rawPattern}".`
        );
      }
      continue;
    }

    if (rawType === 'url' || rawType === 'urlregex' || rawType === 'regex') {
      if (filter.exclude) {
        // Attempt domain extraction for excluded URL filters when possible
        const maybeDomain = normalizeDomain(rawPattern.replace(/^\.\*/, '').replace(/\.\*$/, '').replace(/\\\./g, '.'));
        if (validateDomain(maybeDomain).valid) {
          if (!excludeDomains.includes(maybeDomain)) excludeDomains.push(maybeDomain);
          filterCount++;
        } else {
          warnings.push(
            `Profile "${profileTitle}": MV3 declarativeNetRequest does not support negative regex exclusions ("${rawPattern}"); narrow using Exclude Domains.`
          );
        }
        continue;
      }

      // Check if rawPattern is actually a bare domain without regex metacharacters
      if (!/[\\^$*+?()[\]{}|]/.test(rawPattern) && !rawPattern.includes('/')) {
        const normalized = normalizeDomain(rawPattern);
        if (validateDomain(normalized).valid) {
          if (!includeDomains.includes(normalized)) includeDomains.push(normalized);
          filterCount++;
          continue;
        }
      }

      const regexCheck = validateRe2Regex(rawPattern);
      if (!regexCheck.valid) {
        warnings.push(
          `Profile "${profileTitle}": skipped incompatible regex filter "${rawPattern}" (${regexCheck.error}).`
        );
        continue;
      }
      regexPatterns.push(rawPattern);
      filterCount++;
      continue;
    }

    warnings.push(
      `Profile "${profileTitle}": ModHeader filter type "${filter.type}" is not supported in MV3 declarativeNetRequest and was skipped.`
    );
  }

  const scope: UrlScopeFilter = {
    includeDomains,
    excludeDomains,
  };

  if (regexPatterns.length === 1) {
    scope.regexFilter = regexPatterns[0];
  } else if (regexPatterns.length > 1) {
    scope.regexFilter = regexPatterns.map((p) => `(?:${p})`).join('|');
    warnings.push(
      `Profile "${profileTitle}": combined ${regexPatterns.length} ModHeader URL regex filters into a single RE2 alternation regexFilter.`
    );
  }

  if (resourceTypes.length > 0) {
    scope.resourceTypes = resourceTypes;
  }

  return { scope, filterCount };
}

/**
 * Parses legacy ModHeader JSON export (profile array, single profile, or `{ profiles: [...] }`)
 * into clean HeaderGuard Profile objects.
 */
export function importModHeaderJson(input: string | unknown): ImportResult {
  let parsed: unknown;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error('ModHeader import failed: input is not valid JSON.');
    }
  } else {
    parsed = input;
  }

  let rawProfiles: ModHeaderProfileRaw[] = [];
  if (Array.isArray(parsed)) {
    rawProfiles = parsed.filter(looksLikeModHeaderProfile);
  } else if (isRecord(parsed) && Array.isArray(parsed.profiles)) {
    rawProfiles = parsed.profiles.filter(looksLikeModHeaderProfile);
  } else if (looksLikeModHeaderProfile(parsed)) {
    rawProfiles = [parsed];
  }

  if (rawProfiles.length === 0) {
    throw new Error(
      'No ModHeader profiles found. Expected an array of ModHeader profile objects with headers/respHeaders/filters.'
    );
  }

  const warnings: string[] = [];
  const now = new Date().toISOString();
  const profiles: Profile[] = [];

  let requestHeaderCount = 0;
  let responseHeaderCount = 0;
  let queryParamCount = 0;
  let filterCount = 0;

  rawProfiles.forEach((raw, idx) => {
    const title = (raw.title || raw.name || `Imported ModHeader Profile ${idx + 1}`).trim();
    const profileAppend = raw.appendMode === true;

    const reqHeaders = [
      ...parseHeaderEntries(raw.headers, profileAppend, 'hdr_req'),
      ...parseRemoveHeaderEntries(raw.removeHeaders, 'hdr_req'),
    ];
    const respHeaders = [
      ...parseHeaderEntries(raw.respHeaders, profileAppend, 'hdr_resp'),
      ...parseRemoveHeaderEntries(raw.removeRespHeaders, 'hdr_resp'),
    ];

    const rawQp = [...(raw.urlParams ?? []), ...(raw.queryParams ?? [])];
    const queryParams: QueryParamRule[] = [];
    for (const qp of rawQp) {
      const key = (qp.key ?? qp.name ?? '').trim();
      if (!key) continue;
      const op = qp.remove === true || qp.operation === 'remove' ? 'remove' : 'set';
      queryParams.push({
        id: createId('qp'),
        enabled: qp.enabled !== false,
        operation: op,
        key,
        value: op === 'remove' ? '' : String(qp.value ?? ''),
        ...(qp.comment ? { comment: String(qp.comment) } : {}),
      });
    }

    const combinedFilters = [...(raw.filters ?? []), ...(raw.urlFilters ?? [])];
    const parsedScope = parseModHeaderFilters(combinedFilters, title, warnings);

    requestHeaderCount += reqHeaders.length;
    responseHeaderCount += respHeaders.length;
    queryParamCount += queryParams.length;
    filterCount += parsedScope.filterCount;

    profiles.push({
      id: createId('prof'),
      name: title,
      description: 'Imported from ModHeader JSON',
      color: PROFILE_COLORS[idx % PROFILE_COLORS.length]!,
      enabled: false,
      priority: Math.max(1, (rawProfiles.length - idx) * 10),
      requestHeaders: reqHeaders,
      responseHeaders: respHeaders,
      queryParams,
      authPresets: [],
      scope: parsedScope.scope,
      createdAt: now,
      updatedAt: now,
    });
  });

  return {
    sourceFormat: 'modheader',
    profiles,
    warnings,
    stats: {
      profileCount: profiles.length,
      requestHeaderCount,
      responseHeaderCount,
      queryParamCount,
      authPresetCount: 0,
      filterCount,
    },
  };
}

function normalizeNativeProfile(raw: Partial<Profile>, idx: number): Profile {
  const now = new Date().toISOString();
  return {
    id: createId('prof'),
    name: (raw.name || `Imported Profile ${idx + 1}`).trim(),
    description: raw.description ?? '',
    color: raw.color || PROFILE_COLORS[idx % PROFILE_COLORS.length]!,
    enabled: false,
    priority: typeof raw.priority === 'number' && raw.priority >= 1 ? raw.priority : 10,
    requestHeaders: Array.isArray(raw.requestHeaders)
      ? raw.requestHeaders.map((h) => ({ ...h, id: createId('hdr_req') }))
      : [],
    responseHeaders: Array.isArray(raw.responseHeaders)
      ? raw.responseHeaders.map((h) => ({ ...h, id: createId('hdr_resp') }))
      : [],
    queryParams: Array.isArray(raw.queryParams)
      ? raw.queryParams.map((q) => ({ ...q, id: createId('qp') }))
      : [],
    authPresets: Array.isArray(raw.authPresets)
      ? raw.authPresets.map((a) => ({ ...a, id: createId('auth') }))
      : [],
    scope: {
      includeDomains: Array.isArray(raw.scope?.includeDomains)
        ? [...raw.scope.includeDomains]
        : [],
      excludeDomains: Array.isArray(raw.scope?.excludeDomains)
        ? [...raw.scope.excludeDomains]
        : [],
      ...(raw.scope?.urlFilter ? { urlFilter: raw.scope.urlFilter } : {}),
      ...(raw.scope?.regexFilter ? { regexFilter: raw.scope.regexFilter } : {}),
      ...(Array.isArray(raw.scope?.resourceTypes) && raw.scope.resourceTypes.length > 0
        ? { resourceTypes: [...raw.scope.resourceTypes] }
        : {}),
    },
    createdAt: raw.createdAt || now,
    updatedAt: now,
  };
}

/**
 * Unified JSON importer supporting ModHeader JSON, HeaderGuard native JSON,
 * and HeaderGuard Redacted JSON exports.
 */
export function importProfilesFromJson(input: string | unknown): ImportResult {
  let parsed: unknown;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error('Import failed: input is not valid JSON.');
    }
  } else {
    parsed = input;
  }

  const format = detectImportFormat(parsed);
  if (format === 'vault') {
    throw new Error(
      'This file is an encrypted HeaderGuard vault (.headerguard.enc.json). Use the Encrypted Vault Decrypt tab with its passphrase.'
    );
  }
  if (format === 'modheader') {
    return importModHeaderJson(parsed);
  }
  if (format === 'headerguard' || format === 'headerguard-redacted') {
    const rawList: Partial<Profile>[] = Array.isArray(parsed)
      ? (parsed as Partial<Profile>[])
      : ((parsed as { profiles: Partial<Profile>[] }).profiles ?? []);

    const profiles = rawList.map((p, i) => normalizeNativeProfile(p, i));
    const warnings: string[] = [];
    if (format === 'headerguard-redacted') {
      warnings.push(
        'Imported from a redacted bundle: sensitive header and auth values contain "<REDACTED>" placeholders that must be replaced before use.'
      );
    }

    return {
      sourceFormat: format,
      profiles,
      warnings,
      stats: {
        profileCount: profiles.length,
        requestHeaderCount: profiles.reduce((acc, p) => acc + p.requestHeaders.length, 0),
        responseHeaderCount: profiles.reduce((acc, p) => acc + p.responseHeaders.length, 0),
        queryParamCount: profiles.reduce((acc, p) => acc + p.queryParams.length, 0),
        authPresetCount: profiles.reduce((acc, p) => acc + p.authPresets.length, 0),
        filterCount: profiles.reduce(
          (acc, p) =>
            acc +
            p.scope.includeDomains.length +
            p.scope.excludeDomains.length +
            (p.scope.urlFilter ? 1 : 0) +
            (p.scope.regexFilter ? 1 : 0),
          0
        ),
      },
    };
  }

  throw new Error(
    'Unrecognized JSON format. Supported formats: legacy ModHeader JSON export or HeaderGuard JSON export.'
  );
}
