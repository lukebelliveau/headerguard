import type { AuthPreset, HeaderRule } from '../types/models';

/**
 * UTF-8 safe Base64 encoder that works identically in Chrome/Edge MV3 service workers,
 * extension pages, and Node.js 22 without Node-specific imports.
 */
export function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export interface MaterializedAuthHeader {
  header: HeaderRule | null;
  error?: string;
}

/**
 * Converts an AuthPreset (Bearer, Basic, or API Key) into its materialized Request HeaderRule.
 */
export function materializeAuthPreset(preset: AuthPreset): MaterializedAuthHeader {
  if (!preset.enabled) {
    return { header: null };
  }

  switch (preset.type) {
    case 'bearer': {
      const token = preset.token ?? '';
      if (!token.trim()) {
        return { header: null, error: 'Bearer Token preset is missing a token value.' };
      }
      const prefix = preset.prefix !== undefined ? preset.prefix : 'Bearer ';
      return {
        header: {
          id: `auth:${preset.id}`,
          enabled: true,
          operation: 'set',
          name: 'Authorization',
          value: `${prefix}${token}`,
          comment: preset.label || 'Auth Preset: Bearer Token',
        },
      };
    }

    case 'basic': {
      const username = preset.username ?? '';
      const password = preset.password ?? '';
      if (!username && !password) {
        return { header: null, error: 'Basic Auth preset requires a username or password.' };
      }
      if (/[\r\n]/.test(username) || /[\r\n]/.test(password)) {
        return {
          header: null,
          error: 'Basic Auth credentials cannot contain CR/LF characters.',
        };
      }
      const encoded = encodeBase64Utf8(`${username}:${password}`);
      return {
        header: {
          id: `auth:${preset.id}`,
          enabled: true,
          operation: 'set',
          name: 'Authorization',
          value: `Basic ${encoded}`,
          comment: preset.label || `Auth Preset: Basic (${username})`,
        },
      };
    }

    case 'apiKey': {
      const headerName = (preset.headerName ?? 'X-API-Key').trim();
      const apiKey = preset.apiKey ?? '';
      if (!headerName) {
        return { header: null, error: 'API Key preset requires a header name.' };
      }
      if (!apiKey) {
        return { header: null, error: 'API Key preset requires an API key value.' };
      }
      const prefix = preset.prefix ?? '';
      return {
        header: {
          id: `auth:${preset.id}`,
          enabled: true,
          operation: 'set',
          name: headerName,
          value: `${prefix}${apiKey}`,
          comment: preset.label || `Auth Preset: ${headerName}`,
        },
      };
    }
  }
}
