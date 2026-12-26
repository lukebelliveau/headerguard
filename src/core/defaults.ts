import type { HeaderGuardState, Profile } from '../types/models';
import { t } from './i18n';

export const PROFILE_COLORS = [
  '#2563eb', // blue
  '#0d9488', // teal
  '#d97706', // amber
  '#7c3aed', // violet
  '#db2777', // rose
  '#0891b2', // cyan
  '#ea580c', // orange
  '#dc2626', // red
] as const;

export function createId(prefix = 'hg'): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyProfile(
  name = t('defaultNewProfileName'),
  priority = 10,
  colorIndex = 0,
  enabled = true
): Profile {
  const now = new Date().toISOString();
  return {
    id: createId('prof'),
    name,
    description: '',
    color: PROFILE_COLORS[colorIndex % PROFILE_COLORS.length]!,
    enabled,
    priority,
    requestHeaders: [
      {
        id: createId('hdr'),
        enabled: true,
        operation: 'set',
        name: '',
        value: '',
      },
    ],
    responseHeaders: [],
    queryParams: [],
    authPresets: [],
    scope: {
      includeDomains: [],
      excludeDomains: [],
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function createDefaultState(): HeaderGuardState {
  const defaultProfile = createEmptyProfile(t('defaultProfileName'), 10, 0, true);
  defaultProfile.id = 'prof_default';

  return {
    schemaVersion: 1,
    globalEnabled: true,
    selectedProfileId: defaultProfile.id,
    profiles: [defaultProfile],
  };
}
