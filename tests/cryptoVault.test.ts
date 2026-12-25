import { describe, expect, it } from 'vitest';
import {
  decryptVault,
  encryptVault,
  exportRedactedBundle,
  IV_BYTES,
  PBKDF2_ITERATIONS,
  REDACTED_PLACEHOLDER,
  SALT_BYTES,
  VaultDecryptionError,
} from '../src/core/cryptoVault';
import type { Profile } from '../src/types/models';

const sampleProfile: Profile = {
  id: 'prof_vault_1',
  name: 'Staging Secrets',
  color: '#10b981',
  enabled: true,
  priority: 25,
  requestHeaders: [
    { id: 'h1', enabled: true, operation: 'set', name: 'Authorization', value: 'Bearer super-secret-jwt' },
    { id: 'h2', enabled: true, operation: 'set', name: 'Cookie', value: 'sid=abc123secret' },
    { id: 'h3', enabled: true, operation: 'set', name: 'X-API-Key', value: 'key_live_999' },
    { id: 'h4', enabled: true, operation: 'set', name: 'X-Custom-Token', value: 'tok_xyz' },
    { id: 'h5', enabled: true, operation: 'set', name: 'X-App-Secret', value: 'shhhh' },
    { id: 'h6', enabled: true, operation: 'set', name: 'X-Environment', value: 'staging' },
  ],
  responseHeaders: [
    { id: 'r1', enabled: true, operation: 'set', name: 'Set-Cookie', value: 'session=topsecret' },
    { id: 'r2', enabled: true, operation: 'set', name: 'Access-Control-Allow-Origin', value: '*' },
  ],
  queryParams: [
    { id: 'q1', enabled: true, operation: 'set', key: 'access_token', value: 'tok_query_123' },
    { id: 'q2', enabled: true, operation: 'set', key: 'debug', value: 'true' },
  ],
  authPresets: [
    { id: 'a1', enabled: true, type: 'bearer', token: 'bearer-preset-secret' },
    { id: 'a2', enabled: true, type: 'basic', username: 'qa-bot', password: 'basic-password-123' },
    { id: 'a3', enabled: true, type: 'apiKey', headerName: 'X-Gateway-Key', apiKey: 'gw-key-secret' },
  ],
  scope: {
    includeDomains: ['api.staging.internal'],
    excludeDomains: [],
  },
  createdAt: '2026-12-25T13:00:00.000Z',
  updatedAt: '2026-12-25T13:00:00.000Z',
};

describe('cryptoVault', () => {
  it('encrypts and decrypts profiles round-trip with PBKDF2-SHA256 250k + AES-GCM 256-bit', async () => {
    const passphrase = 'correct-horse-battery-staple!';
    const envelope1 = await encryptVault([sampleProfile], passphrase, {
      note: 'Staging Q1 bundle',
    });
    const envelope2 = await encryptVault([sampleProfile], passphrase);

    expect(envelope1.format).toBe('headerguard-vault');
    expect(envelope1.version).toBe(1);
    expect(envelope1.kdf.name).toBe('PBKDF2');
    expect(envelope1.kdf.hash).toBe('SHA-256');
    expect(envelope1.kdf.iterations).toBe(PBKDF2_ITERATIONS);
    expect(Buffer.from(envelope1.kdf.salt, 'base64').length).toBe(SALT_BYTES);
    expect(envelope1.cipher.name).toBe('AES-GCM');
    expect(envelope1.cipher.keyLength).toBe(256);
    expect(Buffer.from(envelope1.cipher.iv, 'base64').length).toBe(IV_BYTES);

    // Random IV and salt guarantee distinct ciphertexts for identical plaintext
    expect(envelope1.kdf.salt).not.toBe(envelope2.kdf.salt);
    expect(envelope1.cipher.iv).not.toBe(envelope2.cipher.iv);
    expect(envelope1.ciphertext).not.toBe(envelope2.ciphertext);

    // Raw secret must never appear in serialized ciphertext
    const serialized = JSON.stringify(envelope1);
    expect(serialized).not.toContain('super-secret-jwt');
    expect(serialized).not.toContain('basic-password-123');

    const decrypted = await decryptVault(serialized, passphrase);
    expect(decrypted.note).toBe('Staging Q1 bundle');
    expect(decrypted.profiles).toEqual([sampleProfile]);
  });

  it('rejects wrong passphrase and tampered ciphertext with VaultDecryptionError', async () => {
    const envelope = await encryptVault([sampleProfile], 'real-passphrase-123');

    await expect(decryptVault(envelope, 'wrong-passphrase-123')).rejects.toThrow(
      VaultDecryptionError
    );

    // Flip a byte inside the ciphertext
    const ctBytes = Buffer.from(envelope.ciphertext, 'base64');
    ctBytes[0] = ctBytes[0]! ^ 0xff;
    const tampered = {
      ...envelope,
      ciphertext: ctBytes.toString('base64'),
    };
    await expect(decryptVault(tampered, 'real-passphrase-123')).rejects.toThrow(
      VaultDecryptionError
    );
  });

  it('redacts sensitive headers, auth presets, and query params without mutating originals', () => {
    const originalSnapshot = structuredClone(sampleProfile);
    const bundle = exportRedactedBundle([sampleProfile]);

    expect(bundle.format).toBe('headerguard-redacted');
    expect(bundle.redacted).toBe(true);

    const p = bundle.profiles[0]!;
    const reqByName = Object.fromEntries(p.requestHeaders.map((h) => [h.name, h.value]));
    expect(reqByName['Authorization']).toBe(REDACTED_PLACEHOLDER);
    expect(reqByName['Cookie']).toBe(REDACTED_PLACEHOLDER);
    expect(reqByName['X-API-Key']).toBe(REDACTED_PLACEHOLDER);
    expect(reqByName['X-Custom-Token']).toBe(REDACTED_PLACEHOLDER);
    expect(reqByName['X-App-Secret']).toBe(REDACTED_PLACEHOLDER);
    expect(reqByName['X-Environment']).toBe('staging');

    const respByName = Object.fromEntries(p.responseHeaders.map((h) => [h.name, h.value]));
    expect(respByName['Set-Cookie']).toBe(REDACTED_PLACEHOLDER);
    expect(respByName['Access-Control-Allow-Origin']).toBe('*');

    const qpByKey = Object.fromEntries(p.queryParams.map((q) => [q.key, q.value]));
    expect(qpByKey['access_token']).toBe(REDACTED_PLACEHOLDER);
    expect(qpByKey['debug']).toBe('true');

    expect(p.authPresets[0]?.token).toBe(REDACTED_PLACEHOLDER);
    expect(p.authPresets[1]?.username).toBe('qa-bot');
    expect(p.authPresets[1]?.password).toBe(REDACTED_PLACEHOLDER);
    expect(p.authPresets[2]?.apiKey).toBe(REDACTED_PLACEHOLDER);

    // Original profile remained untouched
    expect(sampleProfile).toEqual(originalSnapshot);
  });
});
