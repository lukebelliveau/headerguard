import type {
  ConflictParticipant,
  ConflictTargetType,
  HeaderOperation,
  Profile,
  ProfileConflict,
  QueryParamOperation,
  UrlScopeFilter,
} from '../types/models';
import { materializeAuthPreset } from './authPresets';
import { t } from './i18n';
import { sortProfilesByPriority } from './ruleCompiler';
import { isValidHeaderName, normalizeResourceType } from './validation';

/**
 * Returns true if candidateDomain matches patternDomain under DNR requestDomains semantics
 * (exact match or subdomain of patternDomain).
 */
export function domainMatchesPattern(candidateDomain: string, patternDomain: string): boolean {
  const c = candidateDomain.trim().toLowerCase();
  const p = patternDomain.trim().toLowerCase();
  if (!c || !p) return false;
  return c === p || c.endsWith(`.${p}`);
}

function isDomainExcluded(domain: string, excludeDomains: readonly string[]): boolean {
  return excludeDomains.some((ex) => domainMatchesPattern(domain, ex));
}

interface ScopeOverlapResult {
  overlaps: boolean;
  summary: string;
}

function extractLiteralUrlPrefix(urlFilter: string): string | null {
  const trimmed = urlFilter.trim();
  if (!trimmed) return null;
  if (trimmed.includes('*') || trimmed.includes('^') || trimmed.startsWith('||')) {
    return null;
  }
  const clean = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  if (/^https?:\/\//i.test(clean)) {
    return clean.toLowerCase();
  }
  return null;
}

function urlFiltersProvablyDisjoint(scopeA: UrlScopeFilter, scopeB: UrlScopeFilter): boolean {
  const aUrl = scopeA.urlFilter?.trim();
  const bUrl = scopeB.urlFilter?.trim();
  if (aUrl && bUrl) {
    const prefA = extractLiteralUrlPrefix(aUrl);
    const prefB = extractLiteralUrlPrefix(bUrl);
    if (prefA && prefB) {
      if (!prefA.startsWith(prefB) && !prefB.startsWith(prefA)) {
        return true;
      }
    }
  }
  return false;
}

export function checkScopesOverlap(scopeA: UrlScopeFilter, scopeB: UrlScopeFilter): ScopeOverlapResult {
  // 1. Check resourceTypes overlap
  const typesA = (scopeA.resourceTypes ?? [])
    .map((t) => normalizeResourceType(t))
    .filter((t): t is NonNullable<typeof t> => t !== null);
  const typesB = (scopeB.resourceTypes ?? [])
    .map((t) => normalizeResourceType(t))
    .filter((t): t is NonNullable<typeof t> => t !== null);

  let sharedTypesSummary = '';
  if (typesA.length > 0 && typesB.length > 0) {
    const setB = new Set(typesB);
    const intersection = typesA.filter((t) => setB.has(t));
    if (intersection.length === 0) {
      return { overlaps: false, summary: '' };
    }
    sharedTypesSummary = intersection.join(', ');
  }

  // 2. Check domain overlap (respecting subdomains and excludeDomains)
  const incA = scopeA.includeDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  const incB = scopeB.includeDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  const excA = scopeA.excludeDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);
  const excB = scopeB.excludeDomains.map((d) => d.trim().toLowerCase()).filter(Boolean);

  let domainSummary = t('conflictAllUrls');

  if (incA.length === 0 && incB.length === 0) {
    domainSummary = t('conflictAllUrls');
  } else if (incA.length === 0 && incB.length > 0) {
    const overlapping = incB.filter((d) => !isDomainExcluded(d, excA) && !isDomainExcluded(d, excB));
    if (overlapping.length === 0) {
      return { overlaps: false, summary: '' };
    }
    domainSummary = overlapping.join(', ');
  } else if (incA.length > 0 && incB.length === 0) {
    const overlapping = incA.filter((d) => !isDomainExcluded(d, excB) && !isDomainExcluded(d, excA));
    if (overlapping.length === 0) {
      return { overlaps: false, summary: '' };
    }
    domainSummary = overlapping.join(', ');
  } else {
    const overlaps: string[] = [];
    for (const dA of incA) {
      for (const dB of incB) {
        if (domainMatchesPattern(dA, dB)) {
          // dA is equal to or narrower than dB
          if (!isDomainExcluded(dA, excA) && !isDomainExcluded(dA, excB)) {
            if (!overlaps.includes(dA)) overlaps.push(dA);
          }
        } else if (domainMatchesPattern(dB, dA)) {
          // dB is narrower than dA
          if (!isDomainExcluded(dB, excA) && !isDomainExcluded(dB, excB)) {
            if (!overlaps.includes(dB)) overlaps.push(dB);
          }
        }
      }
    }
    if (overlaps.length === 0) {
      return { overlaps: false, summary: '' };
    }
    domainSummary = overlaps.join(', ');
  }

  // 3. Check provably disjoint URL filters
  if (urlFiltersProvablyDisjoint(scopeA, scopeB)) {
    return { overlaps: false, summary: '' };
  }

  const parts = [domainSummary];
  if (sharedTypesSummary) {
    parts.push(`[${sharedTypesSummary}]`);
  }
  if (scopeA.urlFilter || scopeB.urlFilter || scopeA.regexFilter || scopeB.regexFilter) {
    parts.push(t('conflictUrlFilterOverlap'));
  }

  return {
    overlaps: true,
    summary: parts.join(' '),
  };
}

interface EffectiveTarget {
  targetType: ConflictTargetType;
  normalizedKey: string;
  displayName: string;
  operation: HeaderOperation | QueryParamOperation;
  source: 'header' | 'authPreset' | 'queryParam';
}

function extractProfileTargets(profile: Profile): EffectiveTarget[] {
  const map = new Map<string, EffectiveTarget>();

  // Auth presets materialize to request headers
  for (const preset of profile.authPresets) {
    if (!preset.enabled) continue;
    const mat = materializeAuthPreset(preset);
    if (!mat.header || !isValidHeaderName(mat.header.name)) continue;
    const key = `req:${mat.header.name.toLowerCase()}`;
    map.set(key, {
      targetType: 'requestHeader',
      normalizedKey: mat.header.name.toLowerCase(),
      displayName: mat.header.name,
      operation: mat.header.operation,
      source: 'authPreset',
    });
  }

  // Explicit request headers
  for (const hdr of profile.requestHeaders) {
    if (!hdr.enabled || !isValidHeaderName(hdr.name)) continue;
    const key = `req:${hdr.name.toLowerCase()}`;
    map.set(key, {
      targetType: 'requestHeader',
      normalizedKey: hdr.name.toLowerCase(),
      displayName: hdr.name,
      operation: hdr.operation,
      source: 'header',
    });
  }

  // Response headers
  for (const hdr of profile.responseHeaders) {
    if (!hdr.enabled || !isValidHeaderName(hdr.name)) continue;
    const key = `resp:${hdr.name.toLowerCase()}`;
    map.set(key, {
      targetType: 'responseHeader',
      normalizedKey: hdr.name.toLowerCase(),
      displayName: hdr.name,
      operation: hdr.operation,
      source: 'header',
    });
  }

  // Query parameters
  for (const qp of profile.queryParams) {
    if (!qp.enabled || !qp.key.trim()) continue;
    const key = `qp:${qp.key}`;
    map.set(key, {
      targetType: 'queryParam',
      normalizedKey: qp.key,
      displayName: qp.key,
      operation: qp.operation,
      source: 'queryParam',
    });
  }

  return [...map.values()];
}

function targetTypeLabel(type: ConflictTargetType): string {
  switch (type) {
    case 'requestHeader':
      return t('conflictTargetRequestHeader');
    case 'responseHeader':
      return t('conflictTargetResponseHeader');
    case 'queryParam':
      return t('conflictTargetQueryParam');
  }
}

/**
 * Detects when two or more active profiles simultaneously modify or remove
 * the same request header, response header, or query parameter on overlapping URL scopes.
 */
export function detectProfileConflicts(profiles: readonly Profile[]): ProfileConflict[] {
  const activeProfiles = sortProfilesByPriority(profiles.filter((p) => p.enabled));
  if (activeProfiles.length < 2) {
    return [];
  }

  const targetsByProfile = activeProfiles.map((profile) => ({
    profile,
    targets: extractProfileTargets(profile),
  }));

  const conflicts: ProfileConflict[] = [];

  for (let i = 0; i < targetsByProfile.length; i++) {
    for (let j = i + 1; j < targetsByProfile.length; j++) {
      const higher = targetsByProfile[i]!;
      const lower = targetsByProfile[j]!;

      const overlap = checkScopesOverlap(higher.profile.scope, lower.profile.scope);
      if (!overlap.overlaps) {
        continue;
      }

      const lowerByComposite = new Map<string, EffectiveTarget>();
      for (const t of lower.targets) {
        lowerByComposite.set(`${t.targetType}:${t.normalizedKey}`, t);
      }

      for (const highTarget of higher.targets) {
        const compositeKey = `${highTarget.targetType}:${highTarget.normalizedKey}`;
        const lowTarget = lowerByComposite.get(compositeKey);
        if (!lowTarget) continue;

        const bothAppend = highTarget.operation === 'append' && lowTarget.operation === 'append';
        const severity: 'error' | 'warning' = bothAppend ? 'warning' : 'error';

        const winningProfile: ConflictParticipant = {
          profileId: higher.profile.id,
          profileName: higher.profile.name,
          priority: higher.profile.priority,
          operation: highTarget.operation,
          source: highTarget.source,
        };

        const shadowedProfile: ConflictParticipant = {
          profileId: lower.profile.id,
          profileName: lower.profile.name,
          priority: lower.profile.priority,
          operation: lowTarget.operation,
          source: lowTarget.source,
        };

        const label = targetTypeLabel(highTarget.targetType);
        const message = bothAppend
          ? t('conflictMessageBothAppend', [
              higher.profile.name,
              lower.profile.name,
              label,
              highTarget.displayName,
              overlap.summary,
            ])
          : t('conflictMessageOverride', [
              higher.profile.name,
              highTarget.operation,
              lower.profile.name,
              lowTarget.operation,
              label,
              highTarget.displayName,
              overlap.summary,
            ]);

        const suggestion = bothAppend
          ? t('conflictSuggestionAppend')
          : t('conflictSuggestionOverride', [label]);

        conflicts.push({
          id: `${higher.profile.id}::${lower.profile.id}::${compositeKey}`,
          severity,
          targetType: highTarget.targetType,
          targetName: highTarget.displayName,
          winningProfile,
          shadowedProfile,
          overlapSummary: overlap.summary,
          message,
          suggestion,
        });
      }
    }
  }

  return conflicts;
}
