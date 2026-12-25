import type { Profile } from '../types/models';
import { materializeAuthPreset } from './authPresets';
import { domainMatchesPattern } from './conflictDetector';
import { sortProfilesByPriority } from './ruleCompiler';
import { validateHeaderName, validateHeaderValue } from './validation';

/**
 * Bulletproof POSIX single-quote shell escaping (safe against $(), backticks,
 * environment variable expansion, spaces, quotes, and special characters).
 */
export function shellQuote(value: string): string {
  const sanitized = value.replace(/[\r\n\0]/g, '');
  if (sanitized.length === 0) {
    return "''";
  }
  return `'${sanitized.replace(/'/g, "'\\''")}'`;
}

/**
 * Evaluates a Chrome declarativeNetRequest urlFilter pattern against a URL string.
 * Supports `||` domain anchor, `|` start/end anchors, `*` wildcard, and `^` separator.
 */
export function matchesDnrUrlFilter(urlString: string, rawFilter: string): boolean {
  let pattern = rawFilter.trim();
  if (!pattern) return true;

  let startAnchor = false;
  let domainAnchor = false;
  let endAnchor = false;

  if (pattern.startsWith('||')) {
    domainAnchor = true;
    pattern = pattern.slice(2);
  } else if (pattern.startsWith('|')) {
    startAnchor = true;
    pattern = pattern.slice(1);
  }

  if (pattern.endsWith('|')) {
    endAnchor = true;
    pattern = pattern.slice(0, -1);
  }

  // Convert DNR urlFilter tokens (* and ^) into a JS RegExp safely
  let regexSource = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '*') {
      regexSource += '.*';
    } else if (ch === '^') {
      regexSource += '(?:[^a-zA-Z0-9_.%-]|$)';
    } else {
      regexSource += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }

  if (domainAnchor) {
    regexSource = `^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#]+\\.)?${regexSource}`;
  } else if (startAnchor) {
    regexSource = `^${regexSource}`;
  }
  if (endAnchor) {
    regexSource = `${regexSource}$`;
  }

  try {
    return new RegExp(regexSource, 'i').test(urlString);
  } catch {
    return urlString.toLowerCase().includes(rawFilter.toLowerCase());
  }
}

export function profileMatchesUrl(profile: Profile, urlString: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const scope = profile.scope;

  if (scope.includeDomains.length > 0) {
    const included = scope.includeDomains.some((d) => domainMatchesPattern(host, d));
    if (!included) return false;
  }

  if (scope.excludeDomains.length > 0) {
    const excluded = scope.excludeDomains.some((d) => domainMatchesPattern(host, d));
    if (excluded) return false;
  }

  if (scope.urlFilter && scope.urlFilter.trim()) {
    if (!matchesDnrUrlFilter(urlString, scope.urlFilter)) {
      return false;
    }
  }

  if (scope.regexFilter && scope.regexFilter.trim()) {
    try {
      if (!new RegExp(scope.regexFilter).test(urlString)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

export interface ResolvedRequestHeader {
  name: string;
  value: string;
  removed?: boolean;
}

export interface ResolvedRequestState {
  originalUrl: string;
  resolvedUrl: string;
  headers: ResolvedRequestHeader[];
  matchedProfileIds: string[];
  matchedProfileNames: string[];
}

/**
 * Resolves all active matching profiles against targetUrl in Chrome DNR priority order,
 * applying query parameter transforms and request header set/append/remove rules.
 */
export function resolveEffectiveRequestForUrl(
  targetUrl: string,
  profiles: readonly Profile[]
): ResolvedRequestState {
  const parsedUrl = new URL(targetUrl);
  const activeMatching = sortProfilesByPriority(
    profiles.filter((p) => p.enabled && profileMatchesUrl(p, targetUrl))
  );

  // Query parameters: higher priority profile wins per key.
  const queryDecisions = new Map<string, { operation: 'set' | 'remove'; value?: string }>();
  for (const profile of activeMatching) {
    for (const qp of profile.queryParams) {
      if (!qp.enabled || !qp.key.trim()) continue;
      if (queryDecisions.has(qp.key)) continue;
      if (qp.operation === 'remove') {
        queryDecisions.set(qp.key, { operation: 'remove' });
      } else {
        queryDecisions.set(qp.key, { operation: 'set', value: qp.value });
      }
    }
  }

  for (const [key, decision] of queryDecisions) {
    if (decision.operation === 'remove') {
      parsedUrl.searchParams.delete(key);
    } else {
      parsedUrl.searchParams.set(key, decision.value ?? '');
    }
  }

  // Request headers: higher priority set/remove locks header; appends combine cleanly.
  const lockedHeaders = new Set<string>();
  const resolvedMap = new Map<string, ResolvedRequestHeader>();

  for (const profile of activeMatching) {
    // Within a single profile, explicit requestHeaders override authPresets for set/remove
    const profileHeaders: Array<{ name: string; operation: 'set' | 'append' | 'remove'; value: string }> = [];

    for (const preset of profile.authPresets) {
      if (!preset.enabled) continue;
      const mat = materializeAuthPreset(preset);
      if (mat.header) {
        profileHeaders.push({
          name: mat.header.name,
          operation: mat.header.operation,
          value: mat.header.value,
        });
      }
    }

    for (const hdr of profile.requestHeaders) {
      if (!hdr.enabled) continue;
      profileHeaders.push({
        name: hdr.name,
        operation: hdr.operation,
        value: hdr.value,
      });
    }

    // Deduplicate intra-profile set/remove (last explicit wins inside profile)
    const dedupedProfile: typeof profileHeaders = [];
    for (const h of profileHeaders) {
      if (!validateHeaderName(h.name).valid) continue;
      if (h.operation !== 'remove' && !validateHeaderValue(h.value).valid) continue;

      if (h.operation === 'append') {
        dedupedProfile.push(h);
      } else {
        const lower = h.name.toLowerCase();
        const existingIdx = dedupedProfile.findIndex(
          (e) => e.operation !== 'append' && e.name.toLowerCase() === lower
        );
        if (existingIdx >= 0) {
          dedupedProfile[existingIdx] = h;
        } else {
          dedupedProfile.push(h);
        }
      }
    }

    // Apply across profiles (highest priority wins)
    for (const h of dedupedProfile) {
      const lower = h.name.toLowerCase();
      if (lockedHeaders.has(lower)) {
        continue;
      }

      if (h.operation === 'remove') {
        lockedHeaders.add(lower);
        if (!resolvedMap.has(lower)) {
          resolvedMap.set(lower, { name: h.name, value: '', removed: true });
        }
      } else if (h.operation === 'set') {
        lockedHeaders.add(lower);
        const prev = resolvedMap.get(lower);
        if (prev && !prev.removed && prev.value) {
          resolvedMap.set(lower, {
            name: prev.name,
            value: h.value ? `${h.value}, ${prev.value}` : prev.value,
          });
        } else {
          resolvedMap.set(lower, { name: h.name, value: h.value });
        }
      } else {
        // append
        const prev = resolvedMap.get(lower);
        if (prev && !prev.removed) {
          resolvedMap.set(lower, {
            name: prev.name,
            value: prev.value ? `${prev.value}, ${h.value}` : h.value,
          });
        } else {
          resolvedMap.set(lower, { name: h.name, value: h.value });
        }
      }
    }
  }

  return {
    originalUrl: targetUrl,
    resolvedUrl: parsedUrl.toString(),
    headers: [...resolvedMap.values()],
    matchedProfileIds: activeMatching.map((p) => p.id),
    matchedProfileNames: activeMatching.map((p) => p.name),
  };
}

export interface CurlExportOptions {
  method?: string;
  multiline?: boolean;
}

export interface CurlExportResult {
  command: string;
  resolved: ResolvedRequestState;
}

/**
 * Generates a properly shell-escaped cURL command reflecting all active matching
 * headers (including removed headers via `-H 'Name:'`) and query parameter transforms.
 */
export function generateCurlCommand(
  targetUrl: string,
  profiles: readonly Profile[],
  options: CurlExportOptions = {}
): CurlExportResult {
  const resolved = resolveEffectiveRequestForUrl(targetUrl, profiles);
  const method = (options.method ?? 'GET').toUpperCase();
  const multiline = options.multiline ?? true;
  const joiner = multiline ? ' \\\n  ' : ' ';

  const parts: string[] = ['curl'];
  if (method !== 'GET') {
    parts.push(`-X ${shellQuote(method)}`);
  }

  for (const hdr of resolved.headers) {
    if (hdr.removed) {
      // Standard cURL syntax to remove a default header
      parts.push(`-H ${shellQuote(`${hdr.name}:`)}`);
    } else {
      parts.push(`-H ${shellQuote(`${hdr.name}: ${hdr.value}`)}`);
    }
  }

  parts.push(shellQuote(resolved.resolvedUrl));

  return {
    command: parts.join(joiner),
    resolved,
  };
}

/**
 * Generates a JavaScript fetch() snippet reflecting all active matching request headers
 * and query parameter transforms for targetUrl.
 */
export function generateFetchSnippet(
  targetUrl: string,
  profiles: readonly Profile[],
  options: { method?: string } = {}
): string {
  const resolved = resolveEffectiveRequestForUrl(targetUrl, profiles);
  const method = (options.method ?? 'GET').toUpperCase();

  const headerObj: Record<string, string> = {};
  for (const hdr of resolved.headers) {
    if (!hdr.removed) {
      headerObj[hdr.name] = hdr.value;
    }
  }

  const init: Record<string, unknown> = {
    method,
    headers: headerObj,
  };

  return `const response = await fetch(${JSON.stringify(resolved.resolvedUrl)}, ${JSON.stringify(init, null, 2)});\nconst data = await response.json();`;
}
