import { describe, expect, it } from 'vitest';
import {
  generateCurlCommand,
  generateFetchSnippet,
  shellQuote,
} from '../src/core/curlExport';
import type { Profile } from '../src/types/models';

const now = '2026-12-25T13:00:00.000Z';

const matchingProfile: Profile = {
  id: 'p_match',
  name: 'Staging Match',
  color: '#10b981',
  enabled: true,
  priority: 20,
  requestHeaders: [
    {
      id: 'h1',
      enabled: true,
      operation: 'set',
      name: 'X-Note',
      value: "O'Reilly $(whoami) $HOME `id`",
    },
    {
      id: 'h2',
      enabled: true,
      operation: 'remove',
      name: 'User-Agent',
      value: '',
    },
  ],
  responseHeaders: [],
  queryParams: [
    { id: 'q1', enabled: true, operation: 'set', key: 'debug', value: 'true' },
    { id: 'q2', enabled: true, operation: 'remove', key: 'utm_campaign', value: '' },
  ],
  authPresets: [{ id: 'a1', enabled: true, type: 'bearer', token: 'tok_abc_123' }],
  scope: {
    includeDomains: ['staging.example.com'],
    excludeDomains: ['static.staging.example.com'],
    urlFilter: '||api.staging.example.com/v1/*',
  },
  createdAt: now,
  updatedAt: now,
};

const nonMatchingProfile: Profile = {
  id: 'p_other',
  name: 'Prod Only',
  color: '#3b82f6',
  enabled: true,
  priority: 10,
  requestHeaders: [
    { id: 'h3', enabled: true, operation: 'set', name: 'X-Prod', value: '1' },
  ],
  responseHeaders: [],
  queryParams: [],
  authPresets: [],
  scope: {
    includeDomains: ['prod.example.com'],
    excludeDomains: [],
  },
  createdAt: now,
  updatedAt: now,
};

describe('curlExport', () => {
  it('safely shell-quotes POSIX metacharacters and single quotes', () => {
    expect(shellQuote("O'Reilly $(rm -rf /) $HOME `id`")).toBe(
      `'O'\\''Reilly $(rm -rf /) $HOME \`id\`'`
    );
    expect(shellQuote('')).toBe("''");
  });

  it('generates shell-escaped cURL with matching headers, removed headers, auth presets, and query transforms', () => {
    const { command, resolved } = generateCurlCommand(
      'https://api.staging.example.com/v1/orders?limit=10&utm_campaign=summer',
      [matchingProfile, nonMatchingProfile],
      { method: 'POST', multiline: false }
    );

    expect(resolved.matchedProfileIds).toEqual(['p_match']);
    expect(resolved.resolvedUrl).toBe(
      'https://api.staging.example.com/v1/orders?limit=10&debug=true'
    );
    expect(command).toContain("curl -X 'POST'");
    expect(command).toContain("-H 'Authorization: Bearer tok_abc_123'");
    expect(command).toContain("-H 'X-Note: O'\\''Reilly $(whoami) $HOME `id`'");
    expect(command).toContain("-H 'User-Agent:'");
    expect(command).not.toContain('X-Prod');
    expect(command).toContain("'https://api.staging.example.com/v1/orders?limit=10&debug=true'");
  });

  it('respects excludeDomains and generates fetch() snippet', () => {
    const { resolved } = generateCurlCommand(
      'https://static.staging.example.com/v1/logo.png',
      [matchingProfile]
    );
    expect(resolved.matchedProfileIds).toEqual([]);

    const fetchCode = generateFetchSnippet(
      'https://api.staging.example.com/v1/orders',
      [matchingProfile]
    );
    expect(fetchCode).toContain('await fetch("https://api.staging.example.com/v1/orders?debug=true"');
    expect(fetchCode).toContain('"Authorization": "Bearer tok_abc_123"');
  });

  it('preserves higher-priority append headers over lower-priority set rules', () => {
    const highAppend: Profile = {
      ...matchingProfile,
      id: 'p_high',
      priority: 50,
      authPresets: [],
      queryParams: [],
      scope: { includeDomains: [], excludeDomains: [] },
      requestHeaders: [
        { id: 'a1', enabled: true, operation: 'append', name: 'X-Trace', value: 'edge-1' },
      ],
    };
    const lowSet: Profile = {
      ...matchingProfile,
      id: 'p_low',
      priority: 10,
      authPresets: [],
      queryParams: [],
      scope: { includeDomains: [], excludeDomains: [] },
      requestHeaders: [
        { id: 's1', enabled: true, operation: 'set', name: 'X-Trace', value: 'origin-0' },
      ],
    };

    const { command } = generateCurlCommand(
      'https://api.example.com/health',
      [lowSet, highAppend],
      { multiline: false }
    );
    expect(command).toContain("-H 'X-Trace: origin-0, edge-1'");
  });
});
