import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Envelope encryption: a random data key encrypts all content (AES-256-GCM).
 * The data key is itself sealed with a key derived from the access token (scrypt),
 * so changing the token only re-seals 32 bytes and never re-encrypts the notes.
 */

const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const SALT_LEN = 16;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

export class CryptoError extends Error {}

export function newDataKey(): Buffer {
  return randomBytes(KEY_LEN);
}

/** How many scrypt runs this process has started (tests check how many a wrong key costs). */
export const kdfStats = { runs: 0 };

export function deriveKey(secret: string, salt: Buffer): Promise<Buffer> {
  kdfStats.runs++;
  return new Promise((resolve, reject) => {
    scrypt(secret.normalize('NFKC'), salt, KEY_LEN, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Output layout: iv (12) | tag (16) | ciphertext. `aad` binds the data to its context (e.g. a path). */
export function encrypt(key: Buffer, plain: Buffer, aad: Buffer = Buffer.alloc(0)): Buffer {
  assertKey(key);
  const iv = randomBytes(IV_LEN);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

export function decrypt(key: Buffer, blob: Buffer, aad: Buffer = Buffer.alloc(0)): Buffer {
  assertKey(key);
  if (blob.length < IV_LEN + TAG_LEN) throw new CryptoError('blob too short');
  const iv = blob.subarray(0, IV_LEN);
  const tag = blob.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ct = blob.subarray(IV_LEN + TAG_LEN);
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(aad);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(ct), d.final()]);
  } catch {
    throw new CryptoError('authentication failed');
  }
}

export interface SealedKey {
  v: 1;
  salt: string;
  blob: string;
}

const SEAL_AAD = Buffer.from('backsaide:datakey:v1');

/** Seals the data key with a key derived from the secret. */
export async function sealDataKey(dataKey: Buffer, secret: string): Promise<SealedKey> {
  const salt = randomBytes(SALT_LEN);
  const kek = await deriveKey(secret, salt);
  return { v: 1, salt: salt.toString('base64'), blob: encrypt(kek, dataKey, SEAL_AAD).toString('base64') };
}

export async function openDataKey(sealed: SealedKey, secret: string): Promise<Buffer> {
  if (sealed.v !== 1) throw new CryptoError('unknown key format');
  const kek = await deriveKey(secret, Buffer.from(sealed.salt, 'base64'));
  return decrypt(kek, Buffer.from(sealed.blob, 'base64'), SEAL_AAD);
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Constant-time comparison that also hides the length of the secret: both sides are hashed first, so a wrong guess of
 * any length takes the same time. For a secret whose length is itself worth keeping (the proxy secret).
 */
export function safeEqualHidden(given: string, secret: string): boolean {
  return timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update(secret).digest());
}

function assertKey(key: Buffer): void {
  if (key.length !== KEY_LEN) throw new CryptoError('key must be 32 bytes');
}
