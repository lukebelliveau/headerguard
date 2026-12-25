import { describe, expect, it } from 'vitest';
import { detectProfileConflicts } from '../src/core/conflictDetector';
import type { Profile } from '../src/types/models';

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  const now = '2026-12-25T13:00:00.000Z';
  return {
    id: 'p1',
    name: 'Profile 1',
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

describe('conflictDetector', () => {
  it('detects case-insensitive request header and Auth Preset conflicts on overlapping domains', () => {
    const admin = makeProfile({
      id: 'p_admin',
      name: 'Staging Admin',
      priority: 30,
      authPresets: [{ id: 'a1', enabled: true, type: 'bearer', token: 'admin-tok' }],
      scope: { includeDomains: ['example.com'], excludeDomains: [] },
    });

    const qa = makeProfile({
      id: 'p_qa',
      name: 'QA Tenant B',
      priority: 10,
      requestHeaders: [
        { id: 'h1', enabled: true, operation: 'set', name: 'authorization', value: 'Bearer qa-tok' },
      ],
      scope: { includeDomains: ['api.example.com'], excludeDomains: [] },
    });

    const conflicts = detectProfileConflicts([qa, admin]);
    expect(conflicts).toHaveLength(1);
    const conflict = conflicts[0]!;
    expect(conflict.severity).toBe('error');
    expect(conflict.targetType).toBe('requestHeader');
    expect(conflict.winningProfile.profileId).toBe('p_admin');
    expect(conflict.winningProfile.source).toBe('authPreset');
    expect(conflict.shadowedProfile.profileId).toBe('p_qa');
    expect(conflict.overlapSummary).toContain('api.example.com');
  });

  it('detects response header and query parameter conflicts', () => {
    const p1 = makeProfile({
      id: 'p1',
      name: 'CORS Dev',
      priority: 20,
      responseHeaders: [
        { id: 'rh1', enabled: true, operation: 'set', name: 'Access-Control-Allow-Origin', value: '*' },
      ],
      queryParams: [{ id: 'q1', enabled: true, operation: 'set', key: 'debug', value: 'true' }],
    });
    const p2 = makeProfile({
      id: 'p2',
      name: 'Strict QA',
      priority: 10,
      responseHeaders: [
        { id: 'rh2', enabled: true, operation: 'remove', name: 'access-control-allow-origin', value: '' },
      ],
      queryParams: [{ id: 'q2', enabled: true, operation: 'remove', key: 'debug', value: '' }],
    });

    const conflicts = detectProfileConflicts([p1, p2]);
    expect(conflicts).toHaveLength(2);
    expect(conflicts.map((c) => c.targetType).sort()).toEqual(['queryParam', 'responseHeader']);
  });

  it('avoids false positives on disjoint domains, excluded subdomains, disjoint resource types, and disjoint URL prefixes', () => {
    const base = makeProfile({
      id: 'p1',
      name: 'Base',
      priority: 20,
      requestHeaders: [{ id: 'h1', enabled: true, operation: 'set', name: 'X-Tenant', value: 'a' }],
      scope: {
        includeDomains: ['example.com'],
        excludeDomains: ['admin.example.com'],
      },
    });

    const excludedSub = makeProfile({
      id: 'p2',
      name: 'Admin Only',
      priority: 10,
      requestHeaders: [{ id: 'h2', enabled: true, operation: 'set', name: 'X-Tenant', value: 'b' }],
      scope: {
        includeDomains: ['admin.example.com'],
        excludeDomains: [],
      },
    });
    expect(detectProfileConflicts([base, excludedSub])).toEqual([]);

    const mainFrameOnly = makeProfile({
      id: 'p3',
      name: 'Main Frame',
      requestHeaders: [{ id: 'h1', enabled: true, operation: 'set', name: 'X-Mode', value: 'page' }],
      scope: { includeDomains: [], excludeDomains: [], resourceTypes: ['main_frame'] },
    });
    const xhrOnly = makeProfile({
      id: 'p4',
      name: 'XHR Only',
      requestHeaders: [{ id: 'h2', enabled: true, operation: 'set', name: 'X-Mode', value: 'api' }],
      scope: { includeDomains: [], excludeDomains: [], resourceTypes: ['xmlhttprequest'] },
    });
    expect(detectProfileConflicts([mainFrameOnly, xhrOnly])).toEqual([]);

    const v1 = makeProfile({
      id: 'p5',
      name: 'V1 API',
      requestHeaders: [{ id: 'h1', enabled: true, operation: 'set', name: 'X-Ver', value: '1' }],
      scope: { includeDomains: [], excludeDomains: [], urlFilter: 'https://api.example.com/v1/' },
    });
    const v2 = makeProfile({
      id: 'p6',
      name: 'V2 API',
      requestHeaders: [{ id: 'h2', enabled: true, operation: 'set', name: 'X-Ver', value: '2' }],
      scope: { includeDomains: [], excludeDomains: [], urlFilter: 'https://api.example.com/v2/' },
    });
    expect(detectProfileConflicts([v1, v2])).toEqual([]);
  });

  it('downgrades simultaneous append operations to warning severity and ignores disabled profiles', () => {
    const p1 = makeProfile({
      id: 'p1',
      name: 'Append A',
      priority: 20,
      requestHeaders: [{ id: 'h1', enabled: true, operation: 'append', name: 'X-Tags', value: 'alpha' }],
    });
    const p2 = makeProfile({
      id: 'p2',
      name: 'Append B',
      priority: 10,
      requestHeaders: [{ id: 'h2', enabled: true, operation: 'append', name: 'X-Tags', value: 'beta' }],
    });
    const disabled = makeProfile({
      id: 'p3',
      name: 'Disabled',
      enabled: false,
      requestHeaders: [{ id: 'h3', enabled: true, operation: 'set', name: 'X-Tags', value: 'override' }],
    });

    const conflicts = detectProfileConflicts([p1, p2, disabled]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.severity).toBe('warning');
  });
});
