// lib/security/crypto.ts
// AES-256-GCM encryption for stored provider credentials (refresh tokens,
// API keys). Format: 0x01 | key-id length | key id | 12-byte IV | 16-byte tag
// | ciphertext. The associated data binds a ciphertext to its record (e.g. the
// connection id), so it cannot be copied to another row and decrypted there.
//
// INTEGRATION_ENCRYPTION_KEY      base64 of 32 random bytes (current key)
// INTEGRATION_ENCRYPTION_KEY_ID   its id (default "k1")
// INTEGRATION_ENCRYPTION_OLD_KEYS "id:base64,id:base64" for rotation (decrypt only)
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

type Env = Record<string, string | undefined>;

export class CryptoConfigError extends Error {}

function parseKey(b64: string, id: string): Buffer {
  const k = Buffer.from(b64.trim(), 'base64');
  if (k.length !== 32) throw new CryptoConfigError(`Encryption key ${id} must be 32 bytes (base64)`);
  return k;
}

export function encryptionKeys(env: Env = process.env): { current: { id: string; key: Buffer } | null; all: Map<string, Buffer> } {
  const all = new Map<string, Buffer>();
  for (const part of (env.INTEGRATION_ENCRYPTION_OLD_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf(':');
    if (i < 1) throw new CryptoConfigError('INTEGRATION_ENCRYPTION_OLD_KEYS must be "id:base64,…"');
    all.set(part.slice(0, i), parseKey(part.slice(i + 1), part.slice(0, i)));
  }
  const raw = (env.INTEGRATION_ENCRYPTION_KEY || '').trim();
  if (!raw) return { current: null, all };
  const id = (env.INTEGRATION_ENCRYPTION_KEY_ID || 'k1').trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new CryptoConfigError('INTEGRATION_ENCRYPTION_KEY_ID must be 1-32 letters, digits, - or _');
  const key = parseKey(raw, id);
  all.set(id, key);
  return { current: { id, key }, all };
}

export const encryptionConfigured = (env: Env = process.env) => { try { return !!encryptionKeys(env).current; } catch { return false; } };

export function encryptSecret(plaintext: string, aad: string, env: Env = process.env): Buffer {
  const { current } = encryptionKeys(env);
  if (!current) throw new CryptoConfigError('INTEGRATION_ENCRYPTION_KEY is not set');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', current.key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  const id = Buffer.from(current.id);
  return Buffer.concat([Buffer.from([1, id.length]), id, iv, c.getAuthTag(), body]);
}

export function decryptSecret(blob: Buffer, aad: string, env: Env = process.env): string {
  if (blob.length < 2 || blob[0] !== 1) throw new CryptoConfigError('Unknown ciphertext format');
  const idLen = blob[1];
  const id = blob.subarray(2, 2 + idLen).toString();
  const key = encryptionKeys(env).all.get(id);
  if (!key) throw new CryptoConfigError(`Encryption key ${id} is not configured`);
  const at = 2 + idLen;
  const d = createDecipheriv('aes-256-gcm', key, blob.subarray(at, at + 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(at + 12, at + 28));
  return Buffer.concat([d.update(blob.subarray(at + 28)), d.final()]).toString('utf8');
}

/** The key id a ciphertext was made with (for re-encryption after rotation). */
export const keyIdOf = (blob: Buffer) => blob.subarray(2, 2 + blob[1]).toString();
