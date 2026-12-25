import { describe, expect, it } from 'vitest';
import {
  compileProfilesToDnrRules,
  hashRuleSeed,
} from '../src/core/ruleCompiler';
import { encodeBase64Utf8 } from '../src/core/authPresets';
import type { Profile } from '../src/types/models';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  const now = '2026-12-25T13:00:00.000Z';
  return {
    id: 'prof_test_1',
    name: 'Test Profile',
    color: '#10b981',
    enabled: true,
    priority: 10,
    requestHeaders: [],
    responseHeaders: [],
    queryParams: [],
    authPresets: [],
    scope: {
      includeDomains: [],
      excludeDomains: [],
    },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('ruleCompiler', () => {
  it('compiles request headers (set, append, remove), response headers, and omits empty fields', () => {
    const profile = makeProfile({
      id: 'prof_headers',
      requestHeaders: [
        { id: 'r1', enabled: true, operation: 'set', name: 'X-Tenant', value: 'acme' },
        { id: 'r2', enabled: true, operation: 'append', name: 'X-Trace', value: 'hop-1' },
        { id: 'r3', enabled: true, operation: 'remove', name: 'Referer', value: 'ignored' },
        { id: 'r4', enabled: false, operation: 'set', name: 'X-Disabled', value: 'nope' },
      ],
      responseHeaders: [
        {
          id: 'resp1',
          enabled: true,
          operation: 'set',
          name: 'Access-Control-Allow-Origin',
          value: '*',
        },
        {
          id: 'resp2',
          enabled: true,
          operation: 'remove',
          name: 'Content-Security-Policy',
          value: '',
        },
      ],
    });

    const result = compileProfilesToDnrRules([profile]);
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(1);

    const rule = result.rules[0]!;
    expect(rule.action.type).toBe('modifyHeaders');
    expect(rule.action.requestHeaders).toEqual([
      { header: 'X-Tenant', operation: 'set', value: 'acme' },
      { header: 'X-Trace', operation: 'append', value: 'hop-1' },
      { header: 'Referer', operation: 'remove' },
    ]);
    // Verify `value` key is completely absent on remove operation (required by Chrome DNR schema)
    expect('value' in rule.action.requestHeaders![2]!).toBe(false);
    expect(rule.action.responseHeaders).toEqual([
      { header: 'Access-Control-Allow-Origin', operation: 'set', value: '*' },
      { header: 'Content-Security-Policy', operation: 'remove' },
    ]);
  });

  it('compiles URL query parameter transforms into redirect rules', () => {
    const profile = makeProfile({
      id: 'prof_qp',
      queryParams: [
        { id: 'q1', enabled: true, operation: 'set', key: 'debug', value: 'true' },
        { id: 'q2', enabled: true, operation: 'set', key: 'feature_flag', value: 'v2' },
        { id: 'q3', enabled: true, operation: 'remove', key: 'utm_source', value: '' },
      ],
      scope: {
        includeDomains: ['qa.example.com'],
        excludeDomains: [],
      },
    });

    const result = compileProfilesToDnrRules([profile]);
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(1);
    const rule = result.rules[0]!;
    expect(rule.action).toEqual({
      type: 'redirect',
      redirect: {
        transform: {
          queryTransform: {
            addOrReplaceParams: [
              { key: 'debug', value: 'true' },
              { key: 'feature_flag', value: 'v2' },
            ],
            removeParams: ['utm_source'],
          },
        },
      },
    });
    expect(rule.condition.requestDomains).toEqual(['qa.example.com']);
  });

  it('compiles Bearer, UTF-8 Basic Auth, and custom API Key presets cleanly', () => {
    const profile = makeProfile({
      id: 'prof_auth',
      authPresets: [
        {
          id: 'a1',
          enabled: true,
          type: 'basic',
          username: 'admin@corp.io',
          password: 'p@ss:wörd!✓',
        },
        {
          id: 'a2',
          enabled: true,
          type: 'apiKey',
          headerName: 'X-Service-Key',
          apiKey: 'sk_live_987654',
        },
      ],
    });

    const result = compileProfilesToDnrRules([profile]);
    expect(result.diagnostics).toEqual([]);
    expect(result.rules).toHaveLength(1);
    const reqHeaders = result.rules[0]!.action.requestHeaders!;
    expect(reqHeaders).toContainEqual({
      header: 'Authorization',
      operation: 'set',
      value: `Basic ${encodeBase64Utf8('admin@corp.io:p@ss:wörd!✓')}`,
    });
    expect(reqHeaders).toContainEqual({
      header: 'X-Service-Key',
      operation: 'set',
      value: 'sk_live_987654',
    });

    // Explicit request header overrides auth preset Authorization within the same profile
    const overrideProfile = makeProfile({
      id: 'prof_override',
      authPresets: [{ id: 'a3', enabled: true, type: 'bearer', token: 'preset-token' }],
      requestHeaders: [
        {
          id: 'r1',
          enabled: true,
          operation: 'set',
          name: 'Authorization',
          value: 'Bearer manual-override',
        },
      ],
    });
    const res2 = compileProfilesToDnrRules([overrideProfile]);
    expect(res2.rules[0]!.action.requestHeaders).toEqual([
      { header: 'Authorization', operation: 'set', value: 'Bearer manual-override' },
    ]);
  });

  it('compiles domain, regex, urlFilter, and resourceTypes scoping (including fetch alias)', () => {
    const profile = makeProfile({
      id: 'prof_scoped',
      requestHeaders: [{ id: 'r1', enabled: true, operation: 'set', name: 'X-Env', value: 'stg' }],
      scope: {
        includeDomains: ['API.Staging.Example.COM'],
        excludeDomains: ['static.staging.example.com'],
        regexFilter: '^https://api\\.staging\\.example\\.com/v[12]/',
        resourceTypes: ['main_frame', 'fetch' as unknown as 'xmlhttprequest'],
      },
    });

    const result = compileProfilesToDnrRules([profile]);
    expect(result.diagnostics).toEqual([]);
    expect(result.stats.regexRules).toBe(1);
    expect(result.rules[0]!.condition).toEqual({
      requestDomains: ['api.staging.example.com'],
      excludedRequestDomains: ['static.staging.example.com'],
      regexFilter: '^https://api\\.staging\\.example\\.com/v[12]/',
      resourceTypes: ['main_frame', 'xmlhttprequest'],
    });
  });

  it('rejects invalid RFC-7230 header names and CRLF/NUL header injection', () => {
    const profile = makeProfile({
      id: 'prof_injection',
      requestHeaders: [
        { id: 'bad1', enabled: true, operation: 'set', name: 'Bad Header', value: 'ok' },
        { id: 'bad2', enabled: true, operation: 'set', name: 'X-Colon:Name', value: 'ok' },
        { id: 'bad3', enabled: true, operation: 'set', name: 'X-CRLF\r\nEvil', value: 'ok' },
        {
          id: 'bad4',
          enabled: true,
          operation: 'set',
          name: 'X-Safe-Name',
          value: 'good\r\nX-Injected: true',
        },
        {
          id: 'bad5',
          enabled: true,
          operation: 'set',
          name: 'X-Null',
          value: 'abc\0def',
        },
        { id: 'good1', enabled: true, operation: 'set', name: 'X-Valid_Header.1', value: 'clean' },
      ],
    });

    const result = compileProfilesToDnrRules([profile]);
    expect(result.diagnostics).toHaveLength(5);
    expect(result.diagnostics.filter((d) => d.code === 'INVALID_HEADER_NAME')).toHaveLength(3);
    expect(result.diagnostics.filter((d) => d.code === 'INVALID_HEADER_VALUE')).toHaveLength(2);
    // Valid header still compiles safely
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]!.action.requestHeaders).toEqual([
      { header: 'X-Valid_Header.1', operation: 'set', value: 'clean' },
    ]);
  });

  it('rejects mutually exclusive urlFilter + regexFilter and RE2-incompatible regexes', () => {
    const both = makeProfile({
      id: 'prof_both',
      requestHeaders: [{ id: 'r1', enabled: true, operation: 'set', name: 'X-A', value: '1' }],
      scope: {
        includeDomains: [],
        excludeDomains: [],
        urlFilter: '||example.com/',
        regexFilter: '^https://example\\.com/',
      },
    });
    const resBoth = compileProfilesToDnrRules([both]);
    expect(resBoth.rules).toHaveLength(0);
    expect(resBoth.diagnostics[0]?.code).toBe('MUTUALLY_EXCLUSIVE_FILTERS');

    const lookahead = makeProfile({
      id: 'prof_re2_bad',
      requestHeaders: [{ id: 'r1', enabled: true, operation: 'set', name: 'X-A', value: '1' }],
      scope: {
        includeDomains: [],
        excludeDomains: [],
        regexFilter: '^https://(?!blocked\\.example\\.com).*',
      },
    });
    const resRe2 = compileProfilesToDnrRules([lookahead]);
    expect(resRe2.rules).toHaveLength(0);
    expect(resRe2.diagnostics[0]?.code).toBe('INVALID_REGEX');
  });

  it('produces deterministic stable numeric IDs and strict priority ordering', () => {
    const low = makeProfile({
      id: 'prof_low',
      priority: 5,
      requestHeaders: [{ id: 'r1', enabled: true, operation: 'set', name: 'X-Tier', value: 'low' }],
    });
    const high = makeProfile({
      id: 'prof_high',
      priority: 50,
      requestHeaders: [{ id: 'r2', enabled: true, operation: 'set', name: 'X-Tier', value: 'high' }],
    });

    const run1 = compileProfilesToDnrRules([low, high]);
    const run2 = compileProfilesToDnrRules([high, low]);

    expect(run1.rules).toEqual(run2.rules);
    expect(run1.rules[0]!.id).toBe(hashRuleSeed('prof_high:headers'));
    expect(run1.rules[1]!.id).toBe(hashRuleSeed('prof_low:headers'));
    expect(run1.rules[0]!.priority).toBeGreaterThan(run1.rules[1]!.priority);
  });

  it('enforces Chrome/Edge dynamic rule and regex rule quotas keeping highest-priority rules', () => {
    const profiles = [1, 2, 3, 4].map((n) =>
      makeProfile({
        id: `prof_${n}`,
        name: `Profile ${n}`,
        priority: n * 10,
        requestHeaders: [{ id: `r${n}`, enabled: true, operation: 'set', name: 'X-N', value: String(n) }],
        scope: {
          includeDomains: [],
          excludeDomains: [],
          regexFilter: `^https://svc${n}\\.example\\.com/`,
        },
      })
    );

    const quotaRes = compileProfilesToDnrRules(profiles, {
      maxDynamicRules: 2,
      maxRegexRules: 10,
    });
    expect(quotaRes.rules).toHaveLength(2);
    expect(quotaRes.stats.quotaExceeded).toBe(true);
    expect(quotaRes.origins.map((o) => o.profileId)).toEqual(['prof_4', 'prof_3']);
    expect(quotaRes.diagnostics.filter((d) => d.code === 'QUOTA_EXCEEDED')).toHaveLength(2);

    const regexQuotaRes = compileProfilesToDnrRules(profiles, {
      maxDynamicRules: 10,
      maxRegexRules: 1,
    });
    expect(regexQuotaRes.rules).toHaveLength(1);
    expect(regexQuotaRes.stats.regexQuotaExceeded).toBe(true);
    expect(regexQuotaRes.origins[0]?.profileId).toBe('prof_4');
  });

  it('silently ignores untouched blank draft header and query rows without premature errors', () => {
    const draft = makeProfile({
      id: 'prof_draft',
      requestHeaders: [
        { id: 'h_blank', enabled: true, operation: 'set', name: '', value: '' },
        { id: 'h_real', enabled: true, operation: 'set', name: 'X-Env', value: 'staging' },
      ],
      queryParams: [{ id: 'q_blank', enabled: true, operation: 'set', key: '', value: '' }],
    });
    const res = compileProfilesToDnrRules([draft]);
    expect(res.diagnostics).toHaveLength(0);
    expect(res.rules).toHaveLength(1);
    expect(res.rules[0]!.action.requestHeaders).toEqual([
      { header: 'X-Env', operation: 'set', value: 'staging' },
    ]);
  });
});
