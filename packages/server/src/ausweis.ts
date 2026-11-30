import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decrypt, encrypt } from './crypto/envelope.js';
import { spkiPin, writeSafe } from './selftls.js';

/**
 * 8.5.0: the identity of this server ("Ausweis"). A long-lived ECDSA P-256 key that never leaves the server. Clients
 * (the app, the Rechner agent, Claude) keep its fingerprint from pairing and, before they send any secret, ask the
 * server to sign a random nonce. A server reached by a redirected name has a valid TLS certificate perhaps, but not
 * this key. P-256 rather than Ed25519: Android verifies Ed25519 only from API 33, the app supports API 26.
 *
 * Two copies: `ausweis.key` (plain PKCS8, mode 600, like the TLS key) lets a locked server answer after a restart;
 * `ausweis.bin` (sealed with the master key) is the truth and goes into the backup, so a server restored on another
 * computer keeps its identity. The fingerprint is the TLS pin's form (selftls.spkiPin).
 */

/**
 * Prefix of every signed message: the key signs nothing else (no signing oracle for other formats). v2 (security review
 * 8.5.0, finding 1): the message names the TLS key the client sees, so a relayed answer does not fit another connection.
 */
export const AUSWEIS_CONTEXT = 'backsAIde-Ausweis v2\n';
const AAD = Buffer.from('backsaide:ausweis:v1');
/** A client nonce: 16 to 64 characters of base64url (at least 96 bits when made with 16 random bytes). */
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

export const isNonce = (v: unknown): v is string => typeof v === 'string' && NONCE.test(v);

/**
 * 8.5.0: Claude in a chat cannot check a signature, and the fingerprint is public (a fake server can copy it). So the
 * person sets a Kontrollwort here and gives the same word to Claude in its own instructions; Claude asks the server for
 * it and compares, and never sends it. A server under the same name does not know it. Stored in the person's encrypted
 * settings under this key, never handed to the page.
 */
export const KONTROLLWORT_KEY = '_kontrollwort';
export const isKontrollwort = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length >= 6 && v.length <= 60 && !/[\u0000-\u001f\u007f]/.test(v);
export const ausweisMessage = (nonce: string, tls: string): Buffer => Buffer.from(`${AUSWEIS_CONTEXT}${nonce}\n${tls}`, 'utf8');
/** A TLS key fingerprint as clients send it (base64url SHA-256 over the SPKI). */
export const isTlsPin = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

export interface AusweisAnswer {
  alg: 'ES256';
  /** Public key, SPKI DER, base64. */
  key: string;
  /** base64url SHA-256 over the SPKI, the same form as the TLS pin (43 characters). */
  fingerprint: string;
  /** DER-encoded ECDSA signature over AUSWEIS_CONTEXT + nonce + "\n" + tls, base64. */
  sig: string;
  /** The TLS key the client named (and the server signed for). */
  tls: string;
  /**
   * True when the server knows its TLS keys and the one named is among them. False: it cannot tell (behind a proxy
   * without BSA_TLS_CERT_PUBLIC); a server relaying under the same name would then pass.
   */
  bound: boolean;
}

export type AusweisVerdict = 'ok' | 'other_server' | 'bad_answer';

/**
 * Client side (Rechner agent, CLI, tests): does the answer come from the server with this fingerprint?
 * `other_server` means a valid signature by another key: a different server answers under this name.
 */
export function verifyAusweis(answer: unknown, nonce: string, tls: string, expected: string): AusweisVerdict {
  if (typeof answer !== 'object' || answer === null) return 'bad_answer';
  const a = answer as Partial<AusweisAnswer>;
  if (a.alg !== 'ES256' || typeof a.key !== 'string' || typeof a.sig !== 'string' || a.tls !== tls) return 'bad_answer';
  try {
    const pub = createPublicKey({ key: Buffer.from(a.key, 'base64'), format: 'der', type: 'spki' });
    if (pub.asymmetricKeyType !== 'ec' || pub.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return 'bad_answer';
    if (!verify('sha256', ausweisMessage(nonce, tls), pub, Buffer.from(a.sig, 'base64'))) return 'bad_answer';
    return spkiPin(pub) === expected ? 'ok' : 'other_server';
  } catch {
    return 'bad_answer';
  }
}

export class AusweisStore {
  private key: KeyObject | null = null;
  /** Computed once per key (health and the signature route are asked often). */
  private spki = '';
  private fp: string | null = null;

  constructor(private readonly dir: string) {}

  private use(key: KeyObject | null): void {
    this.key = key;
    const pub = key ? createPublicKey(key) : null;
    this.spki = pub ? pub.export({ type: 'spki', format: 'der' }).toString('base64') : '';
    this.fp = pub ? spkiPin(pub) : null;
  }

  /** At start, before unlocking: the plain copy. Missing or broken means "no identity yet". */
  async loadLocal(): Promise<void> {
    try {
      this.use(toKey(await readFile(this.plainPath(), 'utf8')));
    } catch {
      this.use(null);
    }
  }

  /**
   * After unlocking: the sealed copy is the truth (it may come from a restored backup). Without one, the plain copy
   * is sealed; without either, a new key is made. The plain copy is rewritten when it differs.
   */
  async open(dataKey: Buffer): Promise<void> {
    let sealed: KeyObject | null = null;
    const bytes = await readFile(this.sealedPath()).catch(() => null);
    if (bytes) {
      try {
        sealed = toKey(decrypt(dataKey, bytes, AAD).toString('utf8'));
      } catch {
        // A damaged sealed copy must not keep the server locked. The plain copy (same key) takes over and the
        // sealed one is written anew from it; only with neither left does the server get a new identity, which every
        // paired client then reports loudly.
      }
    }
    const before = this.fp;
    const key = sealed ?? this.key ?? generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const pem = key.export({ type: 'pkcs8', format: 'pem' }).toString();
    if (!sealed) await writeSafe(this.sealedPath(), encrypt(dataKey, Buffer.from(pem, 'utf8'), AAD));
    this.use(key);
    if (before !== this.fp) await writeSafe(this.plainPath(), pem);
  }

  get ready(): boolean {
    return this.key !== null;
  }

  get fingerprint(): string | null {
    return this.fp;
  }

  /**
   * Signs the nonce together with the TLS key the client sees. `own` are this server's TLS keys: when it knows them, it
   * signs only for one of them ('not_mine' otherwise: the question was relayed); when it does not, it signs unbound.
   * Null while the server has no identity yet (before setup).
   */
  answer(nonce: string, tls: string, own: string[]): AusweisAnswer | 'not_mine' | null {
    if (!this.key || !this.fp || !isNonce(nonce) || !isTlsPin(tls)) return null;
    const bound = own.length > 0;
    if (bound && !own.includes(tls)) return 'not_mine';
    return { alg: 'ES256', key: this.spki, fingerprint: this.fp, sig: sign('sha256', ausweisMessage(nonce, tls), this.key).toString('base64'), tls, bound };
  }

  private plainPath(): string {
    return join(this.dir, 'ausweis.key');
  }

  private sealedPath(): string {
    return join(this.dir, 'ausweis.bin');
  }
}

function toKey(pem: string): KeyObject {
  const k = createPrivateKey(pem);
  if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('not a P-256 key');
  return k;
}
