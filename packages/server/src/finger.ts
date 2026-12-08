import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import type { ClientKind } from './service.js';

/**
 * 8.6.0: the phone's screen lock instead of an authenticator code for starting Claude on the person's computer.
 *
 * The Android app keeps an EC P-256 key in the Android Keystore that signs only after the person unlocked it (finger,
 * face or the phone's PIN) for that very use. The server knows its public key, bound to one approved app device (see
 * `MfaStore.setFingerKey`). For each start the server hands out a challenge: random, single use, short lived and bound
 * to person, access key, device and purpose. The app signs `MESSAGE_PREFIX + challenge` (SHA-256 with ECDSA, DER), the
 * server checks it with the stored key. Nothing biometric ever leaves the phone; the server sees only a signature.
 */

/** What a signature is for. Only the cockpit start on the person's computer for now (security review 8.2, D3). */
export type FingerPurpose = 'rechner';

/** Domain separation: the key signs nothing but backsAIde challenges in this form. */
export const MESSAGE_PREFIX = 'backsAIde-finger-v1\n';
/** A challenge waits this long for the person's finger (the system prompt itself times out after about 30 s). */
export const CHALLENGE_TTL_MS = 120_000;
const PER_USER = 5;
const MAX_TOTAL = 2000;
/** `v1.<purpose>.<43 base64url characters, 32 random bytes>` */
export const CHALLENGE_RX = /^v1\.(rechner)\.([A-Za-z0-9_-]{43})$/;

/** A base64 SPKI DER public key that is an EC P-256 key, normalised; null otherwise. */
export function parseFingerKey(b64: unknown): string | null {
  if (typeof b64 !== 'string' || b64.length < 80 || b64.length > 400 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const k = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return (k.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
  } catch {
    return null;
  }
}

/** Checks the app's signature (base64 DER ECDSA) over a challenge. Never throws. */
export function verifyFinger(spki: string, challenge: string, signature: unknown): boolean {
  if (typeof signature !== 'string' || signature.length < 8 || signature.length > 200 || !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false;
  try {
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
    return verify('sha256', Buffer.from(MESSAGE_PREFIX + challenge, 'utf8'), { key, dsaEncoding: 'der' }, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

interface Pending {
  userId: string;
  keyId: string;
  device: string;
  purpose: FingerPurpose;
  expires: number;
}

/** Open challenges, in memory only (a restart simply asks the phone again). Stored under their SHA-256. */
export class FingerChallenges {
  private readonly open = new Map<string, Pending>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(userId: string, keyId: string, device: string, purpose: FingerPurpose): string {
    const t = this.now();
    for (const [h, p] of this.open) if (p.expires <= t) this.open.delete(h);
    // At most a few open challenges per person; the oldest go first.
    const mine = [...this.open].filter(([, p]) => p.userId === userId);
    for (const [h] of mine.slice(0, Math.max(0, mine.length - PER_USER + 1))) this.open.delete(h);
    if (this.open.size >= MAX_TOTAL) {
      const oldest = this.open.keys().next().value;
      if (oldest !== undefined) this.open.delete(oldest);
    }
    const challenge = `v1.${purpose}.${randomBytes(32).toString('base64url')}`;
    this.open.set(hash(challenge), { userId, keyId, device, purpose, expires: t + CHALLENGE_TTL_MS });
    return challenge;
  }

  /**
   * Takes a challenge out (single use, also when what follows fails). True only when it was issued to exactly this
   * person, access key, device and purpose and has not expired.
   */
  take(challenge: unknown, userId: string, keyId: string, device: string, purpose: FingerPurpose): boolean {
    if (typeof challenge !== 'string' || !CHALLENGE_RX.test(challenge)) return false;
    const h = hash(challenge);
    const p = this.open.get(h);
    if (!p) return false;
    this.open.delete(h);
    return p.expires > this.now() && p.userId === userId && p.keyId === keyId && p.device === device && p.purpose === purpose;
  }

  /** Drops every open challenge of a device (its key was removed). */
  dropDevice(device: string): void {
    for (const [h, p] of this.open) if (p.device === device) this.open.delete(h);
  }
}

const hash = (s: string): string => createHash('sha256').update(s).digest('hex');

/** The screen-lock proof that comes with a cockpit start, with what the server itself knows about the request. */
export interface FingerProof {
  challenge: string;
  signature: string;
  /** Kind of client, from the frozen request context (only 'app' can pass). */
  kind: ClientKind;
  /** The app's device id (proven by its device secret in the sign-in middleware). */
  device: string | undefined;
}
