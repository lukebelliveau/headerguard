import { describe, expect, it } from 'vitest';
import {
  detectImportFormat,
  importModHeaderJson,
  importProfilesFromJson,
} from '../src/core/importers';
import { compileProfilesToDnrRules } from '../src/core/ruleCompiler';

const legacyModHeaderExport = [
  {
    title: 'Staging Microservices',
    shortTitle: '1',
    version: 2,
    headers: [
      {
        enabled: true,
        name: 'Authorization',
        value: 'Bearer modheader-legacy-token',
        comment: 'Admin JWT',
      },
      {
        enabled: true,
        name: 'X-Forwarded-For',
        value: '10.0.0.42',
        appendMode: true,
      },
      {
        enabled: false,
        name: 'X-Disabled',
        value: 'off',
      },
    ],
    removeHeaders: [{ enabled: true, name: 'Origin' }],
    respHeaders: [
      {
        enabled: true,
        name: 'Access-Control-Allow-Origin',
        value: 'http://localhost:3000',
      },
    ],
    filters: [
      {
        enabled: true,
        type: 'tabDomain',
        urlPattern: 'staging.acme.internal',
      },
      {
        enabled: true,
        type: 'domain',
        urlPattern: 'cdn.staging.acme.internal',
        exclude: true,
      },
      {
        enabled: true,
        type: 'url',
        urlPattern: '^https://api\\.staging\\.acme\\.internal/v2/.*',
      },
      {
        enabled: true,
        type: 'requestMethod',
        value: 'POST',
      },
    ],
  },
  {
    title: 'QA Debug Flags',
    headers: [{ enabled: true, name: 'X-QA-Mode', value: 'verbose' }],
    urlParams: [{ enabled: true, name: 'debug', value: '1' }],
    urlFilters: [
      { enabled: true, urlRegex: '^https://qa1\\.acme\\.internal/.*' },
      { enabled: true, urlRegex: '^https://qa2\\.acme\\.internal/.*' },
    ],
  },
];

describe('importers (ModHeader migration & HeaderGuard JSON)', () => {
  it('detects and imports legacy ModHeader JSON into compilable MV3 profiles', () => {
    expect(detectImportFormat(legacyModHeaderExport)).toBe('modheader');

    const result = importModHeaderJson(JSON.stringify(legacyModHeaderExport));
    expect(result.sourceFormat).toBe('modheader');
    expect(result.stats.profileCount).toBe(2);
    expect(result.stats.requestHeaderCount).toBe(5);
    expect(result.stats.responseHeaderCount).toBe(1);
    expect(result.stats.queryParamCount).toBe(1);

    const staging = result.profiles[0]!;
    expect(staging.name).toBe('Staging Microservices');
    expect(staging.requestHeaders).toHaveLength(4);
    expect(staging.requestHeaders[0]).toMatchObject({
      enabled: true,
      operation: 'set',
      name: 'Authorization',
      value: 'Bearer modheader-legacy-token',
      comment: 'Admin JWT',
    });
    expect(staging.requestHeaders[1]).toMatchObject({
      operation: 'append',
      name: 'X-Forwarded-For',
    });
    expect(staging.requestHeaders[3]).toMatchObject({
      operation: 'remove',
      name: 'Origin',
    });
    expect(staging.responseHeaders[0]).toMatchObject({
      operation: 'set',
      name: 'Access-Control-Allow-Origin',
      value: 'http://localhost:3000',
    });
    expect(staging.scope.includeDomains).toEqual(['staging.acme.internal']);
    expect(staging.scope.excludeDomains).toEqual(['cdn.staging.acme.internal']);
    expect(staging.scope.regexFilter).toBe('^https://api\\.staging\\.acme\\.internal/v2/.*');

    // Second profile combined two regex filters cleanly
    const qa = result.profiles[1]!;
    expect(qa.scope.regexFilter).toBe(
      '(?:^https://qa1\\.acme\\.internal/.*)|(?:^https://qa2\\.acme\\.internal/.*)'
    );
    expect(qa.queryParams[0]).toMatchObject({ operation: 'set', key: 'debug', value: '1' });

    // Warnings surfaced for unsupported requestMethod and combined regex filters
    expect(result.warnings.some((w) => w.includes('requestMethod'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('combined 2'))).toBe(true);

    // Imported profiles compile directly to valid MV3 DNR rules without errors
    const enabledProfiles = result.profiles.map((p) => ({ ...p, enabled: true }));
    const compiled = compileProfilesToDnrRules(enabledProfiles);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.rules).toHaveLength(3); // 2 header rules + 1 query rule
  });

  it('rejects encrypted vault JSON in plaintext importer with actionable guidance', () => {
    const fakeVault = JSON.stringify({ format: 'headerguard-vault', version: 1 });
    expect(() => importProfilesFromJson(fakeVault)).toThrow(/Encrypted Vault/i);
  });

  it('imports HeaderGuard redacted JSON with a clear placeholder warning', () => {
    const redactedExport = {
      format: 'headerguard-redacted',
      version: 1,
      exportedAt: '2026-12-25T13:00:00.000Z',
      redacted: true,
      profiles: [
        {
          id: 'p_orig',
          name: 'Redacted Staging',
          color: '#10b981',
          enabled: true,
          priority: 20,
          requestHeaders: [
            { id: 'h1', enabled: true, operation: 'set', name: 'Authorization', value: '<REDACTED>' },
          ],
          responseHeaders: [],
          queryParams: [],
          authPresets: [],
          scope: { includeDomains: ['staging.example.com'], excludeDomains: [] },
          createdAt: '2026-12-25T13:00:00.000Z',
          updatedAt: '2026-12-25T13:00:00.000Z',
        },
      ],
    };

    const result = importProfilesFromJson(redactedExport);
    expect(result.sourceFormat).toBe('headerguard-redacted');
    expect(result.profiles).toHaveLength(1);
    expect(result.profiles[0]!.enabled).toBe(false);
    expect(result.warnings[0]).toContain('<REDACTED>');
  });
});
