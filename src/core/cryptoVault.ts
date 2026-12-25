import type { EncryptedVaultEnvelope, Profile, RedactedBundle } from '../types/models';

export const VAULT_FORMAT = 'headerguard-vault' as const;
export const VAULT_VERSION = 1 as const;
export const PBKDF2_ITERATIONS = 250_000;
export const SALT_BYTES = 16; // 128-bit salt
export const IV_BYTES = 12; // 96-bit AES-GCM IV
export const AES_KEY_BITS = 256;
export const REDACTED_PLACEHOLDER = '<REDACTED>';

const VAULT_AAD = new TextEncoder().encode(`${VAULT_FORMAT}:v${VAULT_VERSION}`);

export class VaultDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultDecryptionError';
  }
}

interface VaultPlaintextPayload {
  exportedAt: string;
  note?: string;
  profiles: Profile[];
}

export interface DecryptedVaultResult {
  profiles: Profile[];
  exportedAt: string;
  note?: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new VaultDecryptionError('Malformed base64 encoding inside vault envelope.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getWebCrypto(): Crypto {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this runtime.');
  }
  return globalThis.crypto;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const cryptoApi = getWebCrypto();
  const passphraseBytes = new TextEncoder().encode(passphrase);
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    passphraseBytes,
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: AES_KEY_BITS,
    },
    false,
    usages
  );
}

/**
 * Encrypts profiles into a `.headerguard.enc.json` vault envelope using
 * Web Crypto PBKDF2-SHA256 (250,000 iterations) + AES-GCM 256-bit with random
 * 128-bit salt and 96-bit IV.
 */
export async function encryptVault(
  profiles: readonly Profile[],
  passphrase: string,
  options?: { note?: string }
): Promise<EncryptedVaultEnvelope> {
  if (!passphrase || passphrase.length === 0) {
    throw new Error('Passphrase is required to encrypt a HeaderGuard vault.');
  }

  const cryptoApi = getWebCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = cryptoApi.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS, ['encrypt']);

  const now = new Date().toISOString();
  const payload: VaultPlaintextPayload = {
    exportedAt: now,
    ...(options?.note ? { note: options.note } : {}),
    profiles: structuredClone(profiles) as Profile[],
  };

  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: VAULT_AAD,
    },
    key,
    encoded
  );

  return {
    format: VAULT_FORMAT,
    version: VAULT_VERSION,
    createdAt: now,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: {
      name: 'AES-GCM',
      keyLength: AES_KEY_BITS,
      iv: bytesToBase64(iv),
    },
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
  };
}

/**
 * Decrypts and verifies a `.headerguard.enc.json` vault envelope.
 * Throws VaultDecryptionError on wrong passphrase, tampered ciphertext, or invalid envelope.
 */
export async function decryptVault(
  envelopeInput: EncryptedVaultEnvelope | string,
  passphrase: string
): Promise<DecryptedVaultResult> {
  if (!passphrase || passphrase.length === 0) {
    throw new VaultDecryptionError('Passphrase is required to decrypt the vault.');
  }

  let envelope: Partial<EncryptedVaultEnvelope>;
  if (typeof envelopeInput === 'string') {
    try {
      envelope = JSON.parse(envelopeInput) as Partial<EncryptedVaultEnvelope>;
    } catch {
      throw new VaultDecryptionError('Vault file is not valid JSON.');
    }
  } else {
    envelope = envelopeInput;
  }

  if (
    !envelope ||
    envelope.format !== VAULT_FORMAT ||
    envelope.version !== VAULT_VERSION ||
    envelope.kdf?.name !== 'PBKDF2' ||
    envelope.kdf?.hash !== 'SHA-256' ||
    envelope.cipher?.name !== 'AES-GCM' ||
    envelope.cipher?.keyLength !== AES_KEY_BITS ||
    typeof envelope.kdf.iterations !== 'number' ||
    envelope.kdf.iterations < 100_000 ||
    typeof envelope.kdf.salt !== 'string' ||
    typeof envelope.cipher.iv !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new VaultDecryptionError(
      'Invalid or unsupported HeaderGuard encrypted vault format.'
    );
  }

  const salt = base64ToBytes(envelope.kdf.salt);
  const iv = base64ToBytes(envelope.cipher.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || ciphertext.length < 16) {
    throw new VaultDecryptionError('Vault cryptographic parameters are invalid or truncated.');
  }

  const cryptoApi = getWebCrypto();
  const key = await deriveAesKey(passphrase, salt, envelope.kdf.iterations, ['decrypt']);

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: VAULT_AAD,
      },
      key,
      ciphertext as BufferSource
    );
  } catch {
    throw new VaultDecryptionError(
      'Decryption failed: invalid passphrase or corrupted/tampered vault file.'
    );
  }

  let payload: VaultPlaintextPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(decryptedBuf)) as VaultPlaintextPayload;
  } catch {
    throw new VaultDecryptionError('Decrypted vault payload is not valid JSON.');
  }

  if (!Array.isArray(payload.profiles)) {
    throw new VaultDecryptionError('Decrypted vault payload does not contain a profiles array.');
  }

  return {
    profiles: payload.profiles,
    exportedAt: payload.exportedAt || envelope.createdAt || new Date().toISOString(),
    ...(payload.note ? { note: payload.note } : {}),
  };
}

const EXACT_SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-access-token',
  'x-session-id',
  'x-session-token',
]);

const SENSITIVE_HEADER_SUBSTRINGS = [
  'token',
  'secret',
  'password',
  'passwd',
  'credential',
  'api-key',
  'apikey',
  'private-key',
  'auth',
  'cookie',
  'session',
  'signature',
  'jwt',
  'bearer',
];

const SENSITIVE_QUERY_SUBSTRINGS = [
  'token',
  'secret',
  'apikey',
  'api_key',
  'api-key',
  'key',
  'auth',
  'password',
  'passwd',
  'pwd',
  'jwt',
  'session',
  'sig',
  'signature',
  'credential',
];

export function isSensitiveHeaderName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return false;
  if (EXACT_SENSITIVE_HEADERS.has(lower)) return true;
  return SENSITIVE_HEADER_SUBSTRINGS.some((needle) => lower.includes(needle));
}

export function isSensitiveQueryKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  if (!lower) return false;
  return SENSITIVE_QUERY_SUBSTRINGS.some((needle) => lower.includes(needle));
}

/**
 * Pure deep-cloned profile with sensitive header values, auth credentials,
 * and secret query parameter values scrubbed to `<REDACTED>`.
 */
export function redactProfile(profile: Profile): Profile {
  const clone = structuredClone(profile);

  clone.requestHeaders = clone.requestHeaders.map((hdr) => {
    if (hdr.operation !== 'remove' && isSensitiveHeaderName(hdr.name)) {
      return { ...hdr, value: REDACTED_PLACEHOLDER };
    }
    return hdr;
  });

  clone.responseHeaders = clone.responseHeaders.map((hdr) => {
    if (hdr.operation !== 'remove' && isSensitiveHeaderName(hdr.name)) {
      return { ...hdr, value: REDACTED_PLACEHOLDER };
    }
    return hdr;
  });

  clone.queryParams = clone.queryParams.map((qp) => {
    if (qp.operation !== 'remove' && isSensitiveQueryKey(qp.key)) {
      return { ...qp, value: REDACTED_PLACEHOLDER };
    }
    return qp;
  });

  clone.authPresets = clone.authPresets.map((preset) => {
    if (preset.type === 'bearer') {
      return { ...preset, token: REDACTED_PLACEHOLDER };
    }
    if (preset.type === 'basic') {
      return { ...preset, password: REDACTED_PLACEHOLDER };
    }
    return { ...preset, apiKey: REDACTED_PLACEHOLDER };
  });

  return clone;
}

/**
 * Exports a redacted plaintext JSON bundle safe for bug reports, tickets, and docs.
 */
export function exportRedactedBundle(profiles: readonly Profile[]): RedactedBundle {
  return {
    format: 'headerguard-redacted',
    version: 1,
    exportedAt: new Date().toISOString(),
    redacted: true,
    profiles: profiles.map(redactProfile),
  };
}
