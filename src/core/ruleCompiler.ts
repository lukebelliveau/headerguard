import {
  ALL_DNR_RESOURCE_TYPES,
  type CompilationDiagnostic,
  type CompileOptions,
  type CompileResult,
  type DnrModifyHeaderInfo,
  type DnrQueryKeyValue,
  type DnrResourceType,
  type DnrRule,
  type DnrRuleCondition,
  type HeaderRule,
  type Profile,
  type RuleOrigin,
} from '../types/models';
import { materializeAuthPreset } from './authPresets';
import { t } from './i18n';
import {
  normalizeResourceType,
  validateDomain,
  validateHeaderName,
  validateHeaderValue,
  validateQueryParamKey,
  validateQueryParamValue,
  validateRe2Regex,
} from './validation';

/**
 * Chrome & Edge Manifest V3 dynamic rule baseline quota.
 * Callers can override with chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES.
 */
export const DEFAULT_MAX_DYNAMIC_RULES = 5000;
export const DEFAULT_MAX_REGEX_RULES = 1000;
export const MAX_DNR_RULE_ID = 2_147_483_647;

/**
 * Deterministic 31-bit FNV-1a hash mapped into [1, MAX_DNR_RULE_ID].
 * Guarantees stable numeric rule IDs across recompilations and browser restarts.
 */
export function hashRuleSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const positive31 = hash & 0x7fffffff;
  return positive31 === 0 ? 1 : positive31;
}

function allocateStableRuleId(seed: string, usedIds: Set<number>): number {
  let candidate = hashRuleSeed(seed);
  while (usedIds.has(candidate)) {
    candidate = candidate >= MAX_DNR_RULE_ID ? 1 : candidate + 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function sortProfilesByPriority(profiles: readonly Profile[]): Profile[] {
  return profiles
    .map((profile, index) => ({ profile, index }))
    .sort((a, b) => {
      if (b.profile.priority !== a.profile.priority) {
        return b.profile.priority - a.profile.priority;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.profile);
}

/**
 * Expands enabled auth presets + enabled request headers for a profile,
 * preserving deterministic precedence (explicit requestHeaders override authPresets for set/remove).
 */
export function collectEffectiveRequestHeaders(
  profile: Profile,
  diagnostics: CompilationDiagnostic[]
): HeaderRule[] {
  const raw: HeaderRule[] = [];

  for (const preset of profile.authPresets) {
    if (!preset.enabled) continue;
    const mat = materializeAuthPreset(preset);
    if (mat.error) {
      diagnostics.push({
        severity: 'warning',
        code: 'AUTH_PRESET_INCOMPLETE',
        profileId: profile.id,
        profileName: profile.name,
        itemId: preset.id,
        message: mat.error,
      });
      continue;
    }
    if (mat.header) {
      raw.push(mat.header);
    }
  }

  for (const hdr of profile.requestHeaders) {
    if (hdr.enabled) {
      raw.push(hdr);
    }
  }

  return raw;
}

function compileHeaderList(
  headers: HeaderRule[],
  profile: Profile,
  diagnostics: CompilationDiagnostic[]
): DnrModifyHeaderInfo[] {
  const validItems: DnrModifyHeaderInfo[] = [];

  for (const hdr of headers) {
    if (!hdr.enabled) continue;
    // Skip untouched blank draft rows without surfacing a premature validation error.
    if (hdr.name.trim() === '' && (hdr.operation === 'remove' || hdr.value.trim() === '')) {
      continue;
    }

    const nameCheck = validateHeaderName(hdr.name);
    if (!nameCheck.valid) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_HEADER_NAME',
        profileId: profile.id,
        profileName: profile.name,
        itemId: hdr.id,
        message: nameCheck.error ?? t('ruleInvalidHeaderNameFallback', [hdr.name]),
      });
      continue;
    }

    if (hdr.operation !== 'remove') {
      const valueCheck = validateHeaderValue(hdr.value);
      if (!valueCheck.valid) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_HEADER_VALUE',
          profileId: profile.id,
          profileName: profile.name,
          itemId: hdr.id,
          message: t('ruleHeaderValueError', [hdr.name, valueCheck.error ?? '']),
        });
        continue;
      }
    }

    const entry: DnrModifyHeaderInfo =
      hdr.operation === 'remove'
        ? { header: hdr.name, operation: 'remove' }
        : { header: hdr.name, operation: hdr.operation, value: hdr.value };

    if (entry.operation === 'append') {
      // DNR supports multiple append operations for the same header (e.g., Set-Cookie)
      validItems.push(entry);
    } else {
      // Deterministic deduplication within a single profile: later explicit set/remove wins
      const lowerName = entry.header.toLowerCase();
      const existingIdx = validItems.findIndex(
        (existing) =>
          existing.operation !== 'append' && existing.header.toLowerCase() === lowerName
      );
      if (existingIdx >= 0) {
        validItems[existingIdx] = entry;
      } else {
        validItems.push(entry);
      }
    }
  }

  return validItems;
}

function compileCondition(
  profile: Profile,
  diagnostics: CompilationDiagnostic[]
): { condition: DnrRuleCondition; valid: boolean; isRegex: boolean } {
  const condition: DnrRuleCondition = {};
  const scope = profile.scope;

  const includeDomains: string[] = [];
  for (const domain of scope.includeDomains) {
    const trimmed = domain.trim().toLowerCase();
    if (!trimmed) continue;
    const check = validateDomain(trimmed);
    if (!check.valid) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_DOMAIN',
        profileId: profile.id,
        profileName: profile.name,
        message: t('ruleIncludeDomainError', [check.error ?? '']),
      });
      continue;
    }
    if (!includeDomains.includes(trimmed)) {
      includeDomains.push(trimmed);
    }
  }
  if (includeDomains.length > 0) {
    condition.requestDomains = includeDomains;
  }

  const excludeDomains: string[] = [];
  for (const domain of scope.excludeDomains) {
    const trimmed = domain.trim().toLowerCase();
    if (!trimmed) continue;
    const check = validateDomain(trimmed);
    if (!check.valid) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_DOMAIN',
        profileId: profile.id,
        profileName: profile.name,
        message: t('ruleExcludeDomainError', [check.error ?? '']),
      });
      continue;
    }
    if (!excludeDomains.includes(trimmed)) {
      excludeDomains.push(trimmed);
    }
  }
  if (excludeDomains.length > 0) {
    condition.excludedRequestDomains = excludeDomains;
  }

  const hasUrlFilter = Boolean(scope.urlFilter && scope.urlFilter.trim().length > 0);
  const hasRegexFilter = Boolean(scope.regexFilter && scope.regexFilter.trim().length > 0);

  if (hasUrlFilter && hasRegexFilter) {
    diagnostics.push({
      severity: 'error',
      code: 'MUTUALLY_EXCLUSIVE_FILTERS',
      profileId: profile.id,
      profileName: profile.name,
      message: t('ruleMutuallyExclusiveFilters'),
    });
    return { condition, valid: false, isRegex: false };
  }

  let isRegex = false;
  if (hasUrlFilter) {
    const urlFilter = scope.urlFilter!.trim();
    if (/[\r\n\0]/.test(urlFilter)) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_REGEX',
        profileId: profile.id,
        profileName: profile.name,
        message: t('ruleUrlFilterControlChars'),
      });
      return { condition, valid: false, isRegex: false };
    }
    condition.urlFilter = urlFilter;
  } else if (hasRegexFilter) {
    const regexFilter = scope.regexFilter!.trim();
    const regexCheck = validateRe2Regex(regexFilter);
    if (!regexCheck.valid) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_REGEX',
        profileId: profile.id,
        profileName: profile.name,
        message: regexCheck.error ?? t('ruleInvalidRegexFallback'),
      });
      return { condition, valid: false, isRegex: false };
    }
    condition.regexFilter = regexFilter;
    isRegex = true;
  }

  if (scope.resourceTypes && scope.resourceTypes.length > 0) {
    const normalized: DnrResourceType[] = [];
    for (const rawType of scope.resourceTypes) {
      const rt = normalizeResourceType(rawType);
      if (!rt) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_RESOURCE_TYPE',
          profileId: profile.id,
          profileName: profile.name,
          message: t('ruleUnsupportedResourceType', [String(rawType)]),
        });
        continue;
      }
      if (!normalized.includes(rt)) {
        normalized.push(rt);
      }
    }
    if (normalized.length > 0) {
      condition.resourceTypes = normalized;
    } else {
      // Chrome MV3 omits `main_frame` when resourceTypes is absent; always emit all types explicitly.
      condition.resourceTypes = [...ALL_DNR_RESOURCE_TYPES];
    }
  } else {
    // Chrome MV3 declarativeNetRequest excludes `main_frame` by default when `resourceTypes` is omitted.
    condition.resourceTypes = [...ALL_DNR_RESOURCE_TYPES];
  }

  return { condition, valid: true, isRegex };
}

/**
 * Deterministically compiles all enabled HeaderGuard profiles into Manifest V3
 * chrome.declarativeNetRequest.Rule[] with collision-free stable IDs, strict priority
 * ordering, RFC-7230 validation, and dynamic/regex rule quota enforcement.
 */
export function compileProfilesToDnrRules(
  profiles: readonly Profile[],
  options: CompileOptions = {}
): CompileResult {
  const maxDynamicRules = Math.max(1, options.maxDynamicRules ?? DEFAULT_MAX_DYNAMIC_RULES);
  const maxRegexRules = Math.max(1, options.maxRegexRules ?? DEFAULT_MAX_REGEX_RULES);

  const diagnostics: CompilationDiagnostic[] = [];
  const usedIds = new Set<number>();

  const enabledProfiles = sortProfilesByPriority(profiles.filter((p) => p.enabled));

  interface CandidateRule {
    rule: DnrRule;
    origin: RuleOrigin;
    isRegex: boolean;
  }

  const candidates: CandidateRule[] = [];
  const totalEnabled = enabledProfiles.length;

  enabledProfiles.forEach((profile, idx) => {
    // Explicit priority ordering: strictly decreasing positive integer priority
    // preserving both numeric profile.priority and deterministic tie-breaking.
    const clampedBase = Math.max(1, Math.min(1_000_000, Math.floor(profile.priority || 1)));
    const effectivePriority = clampedBase * 1000 + (totalEnabled - idx);

    const { condition, valid, isRegex } = compileCondition(profile, diagnostics);
    if (!valid) {
      return;
    }

    // 1. Compile Request Headers (including Auth Presets) & Response Headers
    const effectiveRequestHeaders = collectEffectiveRequestHeaders(profile, diagnostics);
    const compiledRequestHeaders = compileHeaderList(effectiveRequestHeaders, profile, diagnostics);
    const compiledResponseHeaders = compileHeaderList(profile.responseHeaders, profile, diagnostics);

    if (compiledRequestHeaders.length > 0 || compiledResponseHeaders.length > 0) {
      const action: DnrRule['action'] = {
        type: 'modifyHeaders',
      };
      if (compiledRequestHeaders.length > 0) {
        action.requestHeaders = compiledRequestHeaders;
      }
      if (compiledResponseHeaders.length > 0) {
        action.responseHeaders = compiledResponseHeaders;
      }

      const id = allocateStableRuleId(`${profile.id}:headers`, usedIds);
      candidates.push({
        rule: {
          id,
          priority: effectivePriority,
          action,
          condition: { ...condition },
        },
        origin: {
          ruleId: id,
          profileId: profile.id,
          profileName: profile.name,
          kind: 'headers',
        },
        isRegex,
      });
    }

    // 2. Compile URL Query Parameter Transform Rules (redirect -> transform -> queryTransform)
    const addOrReplaceParams: DnrQueryKeyValue[] = [];
    const removeParams: string[] = [];

    for (const qp of profile.queryParams) {
      if (!qp.enabled) continue;
      if (qp.key.trim() === '' && (qp.operation === 'remove' || qp.value.trim() === '')) {
        continue;
      }
      const keyCheck = validateQueryParamKey(qp.key);
      if (!keyCheck.valid) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_QUERY_KEY',
          profileId: profile.id,
          profileName: profile.name,
          itemId: qp.id,
          message: keyCheck.error ?? t('ruleInvalidQueryKeyFallback', [qp.key]),
        });
        continue;
      }

      if (qp.operation === 'remove') {
        if (!removeParams.includes(qp.key)) {
          removeParams.push(qp.key);
        }
        // Remove any prior set for the same key within this profile
        const setIdx = addOrReplaceParams.findIndex((item) => item.key === qp.key);
        if (setIdx >= 0) addOrReplaceParams.splice(setIdx, 1);
      } else {
        const valCheck = validateQueryParamValue(qp.value);
        if (!valCheck.valid) {
          diagnostics.push({
            severity: 'error',
            code: 'INVALID_QUERY_VALUE',
            profileId: profile.id,
            profileName: profile.name,
            itemId: qp.id,
            message: t('ruleQueryValueError', [qp.key, valCheck.error ?? '']),
          });
          continue;
        }
        const remIdx = removeParams.indexOf(qp.key);
        if (remIdx >= 0) removeParams.splice(remIdx, 1);

        const existingIdx = addOrReplaceParams.findIndex((item) => item.key === qp.key);
        if (existingIdx >= 0) {
          addOrReplaceParams[existingIdx] = { key: qp.key, value: qp.value };
        } else {
          addOrReplaceParams.push({ key: qp.key, value: qp.value });
        }
      }
    }

    if (addOrReplaceParams.length > 0 || removeParams.length > 0) {
      const queryTransform: {
        addOrReplaceParams?: DnrQueryKeyValue[];
        removeParams?: string[];
      } = {};
      if (addOrReplaceParams.length > 0) {
        queryTransform.addOrReplaceParams = addOrReplaceParams;
      }
      if (removeParams.length > 0) {
        queryTransform.removeParams = removeParams;
      }

      const id = allocateStableRuleId(`${profile.id}:query`, usedIds);
      candidates.push({
        rule: {
          id,
          priority: effectivePriority,
          action: {
            type: 'redirect',
            redirect: {
              transform: {
                queryTransform,
              },
            },
          },
          condition: { ...condition },
        },
        origin: {
          ruleId: id,
          profileId: profile.id,
          profileName: profile.name,
          kind: 'query',
        },
        isRegex,
      });
    }
  });

  // Enforce Chrome/Edge dynamic rule quota & regex rule quota deterministically
  // (candidates are already sorted highest-priority first).
  const finalRules: DnrRule[] = [];
  const finalOrigins: RuleOrigin[] = [];
  let regexCount = 0;
  let headerRuleCount = 0;
  let queryRuleCount = 0;
  let quotaExceeded = false;
  let regexQuotaExceeded = false;

  for (const item of candidates) {
    if (item.isRegex && regexCount >= maxRegexRules) {
      regexQuotaExceeded = true;
      diagnostics.push({
        severity: 'error',
        code: 'REGEX_QUOTA_EXCEEDED',
        profileId: item.origin.profileId,
        profileName: item.origin.profileName,
        message: t('ruleRegexQuotaExceeded', [
          String(maxRegexRules),
          t(item.origin.kind === 'headers' ? 'ruleKindHeaders' : 'ruleKindQuery'),
          item.origin.profileName,
        ]),
      });
      continue;
    }

    if (finalRules.length >= maxDynamicRules) {
      quotaExceeded = true;
      diagnostics.push({
        severity: 'error',
        code: 'QUOTA_EXCEEDED',
        profileId: item.origin.profileId,
        profileName: item.origin.profileName,
        message: t('ruleDynamicQuotaExceeded', [
          String(maxDynamicRules),
          t(item.origin.kind === 'headers' ? 'ruleKindHeaders' : 'ruleKindQuery'),
          item.origin.profileName,
        ]),
      });
      continue;
    }

    finalRules.push(item.rule);
    finalOrigins.push(item.origin);
    if (item.isRegex) regexCount++;
    if (item.origin.kind === 'headers') headerRuleCount++;
    else queryRuleCount++;
  }

  return {
    rules: finalRules,
    diagnostics,
    origins: finalOrigins,
    stats: {
      activeProfiles: enabledProfiles.length,
      totalRules: finalRules.length,
      headerRules: headerRuleCount,
      queryRules: queryRuleCount,
      regexRules: regexCount,
      maxDynamicRules,
      maxRegexRules,
      quotaExceeded,
      regexQuotaExceeded,
    },
  };
}
