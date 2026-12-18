import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decrypt, encrypt } from './crypto/envelope.js';

/**
 * Second factor: a one-time code from an authenticator app (TOTP, RFC 6238: HMAC-SHA-1, 6 digits, 30 seconds)
 * or one of ten backup codes. The state is encrypted with the data key. A key typed on a new device is only
 * accepted after such a code; devices that were approved once keep working like before.
 */

const AAD = Buffer.from('backsaide:mfa:v1');
const STEP_S = 30;
const BACKUP_COUNT = 10;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(buf: Buffer): string {
  let bits = 0;
  let v = 0;
  let out = '';
  for (const b of buf) {
    v = (v << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(v >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(v << (5 - bits)) & 31];
  return out;
}

export function unbase32(s: string): Buffer {
  let bits = 0;
  let v = 0;
  const out: number[] = [];
  for (const c of s.replace(/[\s=-]/g, '').toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error('bad base32');
    v = (v << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((v >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** HOTP (RFC 4226). `digits` is 6 in use; the RFC test vectors use 8. */
export function hotp(key: Buffer, counter: number, digits = 6): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', key).update(c).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 10 ** digits).padStart(digits, '0');
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

type BoundDevice = { d: string; h: string; fk?: string; fa?: number };

interface MfaState {
  v: 1;
  enabled: boolean;
  /** Base32 secret of the active factor. */
  secret?: string;
  /** Secret shown during setup, not active before the first code was confirmed. */
  pending?: string;
  /** Last accepted time step: a code is good once. */
  lastStep: number;
  /** SHA-256 of the unused backup codes. */
  backup: string[];
  /**
   * Device ids approved before 6.0, anchored only in the id the client sent. They no longer pass the factor on their
   * own (finding 9 of the 5.6.2 review): such a device needs one code, then it gets its device secret (`bound`).
   */
  approved: string[];
  /**
   * Approved devices (6.0): device id with the SHA-256 of a secret the server made and only that device holds.
   * 8.6.0: `fk`, the device's own screen-lock key (P-256 public key, base64 SPKI DER), set by `setFingerKey`. It lives
   * and dies with the approval: a new approval, forgetting the device or switching the factor off drops it.
   * `fa`: when it was set (ms); after `FINGER_MAX_AGE_MS` it no longer counts and the app sets it up again with a code.
   */
  bound?: BoundDevice[];
  /** A reserve key or emergency code switched the factor off; all devices show a notice until a normal key clears it. */
  resetAt?: string;
  /** Set when the server was set up: the factor is mandatory and cannot be switched off by the owner. */
  required?: boolean;
}

/** 8.6.0 (security review): a screen-lock key counts for 90 days, then it needs one fresh authenticator code again. */
export const FINGER_MAX_AGE_MS = 90 * 24 * 3600 * 1000;

const fresh = (): MfaState => ({ v: 1, enabled: false, lastStep: 0, backup: [], approved: [] });

export class MfaStore {
  private state: MfaState = fresh();
  private dataKey: Buffer | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
    /** The first admin keeps the 5.x file `mfa.bin`; every other user has `mfa/<user id>.bin`. */
    private readonly file = 'mfa.bin',
  ) {}

  private path(): string {
    return join(this.dir, this.file);
  }

  /** The owner's file keeps the 5.x binding; files of further users are bound to their own name, so they cannot be swapped. */
  private get aad(): Buffer {
    return this.file === 'mfa.bin' ? AAD : Buffer.from(`backsaide:mfa:v1:${this.file}`);
  }

  async open(dataKey: Buffer): Promise<void> {
    this.dataKey = dataKey;
    try {
      const raw = JSON.parse(decrypt(dataKey, await readFile(this.path()), this.aad).toString('utf8')) as Partial<MfaState>;
      this.state = { ...fresh(), ...raw, v: 1 };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      this.state = fresh();
    }
  }

  get enabled(): boolean {
    return this.state.enabled;
  }

  /** 9.1.13: a fingerprint of the active factor ('' when off); a new setup (new secret) gives a new one. */
  get factorId(): string {
    return this.state.enabled && this.state.secret ? sha(`bsa-factor:${this.state.secret}`).slice(0, 32) : '';
  }

  get required(): boolean {
    return this.state.required === true;
  }

  /** Makes the factor mandatory (first-run setup of a new server). */
  async markRequired(): Promise<void> {
    if (this.state.required) return;
    this.state.required = true;
    await this.save();
  }

  get resetAt(): string | null {
    return this.state.resetAt ?? null;
  }

  backupLeft(): number {
    return this.state.backup.length;
  }

  /** The device proves its approval with the secret the server gave it; its id alone is not enough. */
  isApproved(device: string, secret: string | undefined): boolean {
    if (!secret || secret.length > 200) return false;
    const h = sha(`bsa-device-secret:${device}:${secret}`);
    return (this.state.bound ?? []).some((b) => b.d === device && same(b.h, h));
  }

  /** A device approved before 6.0 (or known when the factor was switched on): one code gives it its device secret. */
  needsUpgrade(device: string): boolean {
    return this.state.approved.includes(device) && !this.bound(device);
  }

  /** The 6.0 binding (device secret) of a device, if any. */
  private boundOf(device: string): BoundDevice | undefined {
    return (this.state.bound ?? []).find((b) => b.d === device);
  }

  /** 8.6.0: is this device approved with a device secret (6.0 binding)? */
  bound(device: string): boolean {
    return this.boundOf(device) !== undefined;
  }

  /** 8.6.0: the screen-lock key of an approved device (base64 SPKI DER), or null (none, or older than 90 days). */
  fingerKey(device: string): string | null {
    const b = this.boundOf(device);
    return b?.fk !== undefined && this.fingerAt(b) !== null ? b.fk : null;
  }

  /** 8.6.0: when the device's screen-lock key was set (ms), null when there is none that still counts. */
  fingerSince(device: string): number | null {
    return this.fingerAt(this.boundOf(device));
  }

  private fingerAt(b: BoundDevice | undefined): number | null {
    if (b?.fk === undefined || typeof b.fa !== 'number' || this.now() - b.fa > FINGER_MAX_AGE_MS || b.fa > this.now() + 60_000) return null;
    return b.fa;
  }

  /** 8.6.0: binds a screen-lock key to an approved device (replacing an earlier one). False: the device is not approved. */
  async setFingerKey(device: string, spki: string): Promise<boolean> {
    const b = this.boundOf(device);
    if (!b) return false;
    b.fk = spki;
    b.fa = this.now();
    await this.save();
    return true;
  }

  /** 8.6.0: removes the screen-lock key of a device (the device stays approved). */
  async dropFingerKey(device: string): Promise<void> {
    const b = this.boundOf(device);
    if (!b || b.fk === undefined) return;
    delete b.fk;
    delete b.fa;
    await this.save();
  }

  /** Starts the setup: a new secret, not active yet. */
  async begin(account: string): Promise<{ secret: string; uri: string }> {
    const secret = base32(randomBytes(20));
    this.state.pending = secret;
    await this.save();
    return { secret, uri: `otpauth://totp/backsAIde:${encodeURIComponent(account)}?secret=${secret}&issuer=backsAIde&algorithm=SHA1&digits=6&period=${STEP_S}` };
  }

  /** The owner confirms the first code: the factor becomes active. `known` are the devices that keep working without a code. */
  async activate(code: string, known: string[]): Promise<string[] | null> {
    const secret = this.state.pending;
    if (!secret) return null;
    const step = this.matchStep(secret, code);
    if (step === null) return null;
    const backup = Array.from({ length: BACKUP_COUNT }, () => `${randomBytes(3).toString('hex')}-${randomBytes(3).toString('hex')}`.toUpperCase());
    this.state = { ...this.state, enabled: true, secret, lastStep: step, backup: backup.map(sha), approved: [...new Set([...this.state.approved, ...known])] };
    delete this.state.pending; // resetAt stays until a normal key reads and clears the notice
    await this.save();
    return backup;
  }

  /** A time based code (once only) or an unused backup code. */
  async check(code: string): Promise<boolean> {
    const s = this.state;
    if (!s.enabled || !s.secret) return false;
    const clean = code.replace(/\s/g, '');
    if (/^\d{6}$/.test(clean)) {
      const step = this.matchStep(s.secret, clean);
      if (step === null || step <= s.lastStep) return false;
      s.lastStep = step;
      await this.save();
      return true;
    }
    const h = sha(clean.toUpperCase());
    const i = s.backup.findIndex((b) => same(b, h));
    if (i < 0) return false;
    s.backup.splice(i, 1);
    await this.save();
    return true;
  }

  /**
   * Approves a device and returns its new device secret (handed to that device once; the server keeps a hash).
   * Approving the same device again gives a new secret and the old one stops working.
   */
  async approve(device: string): Promise<string> {
    const secret = randomBytes(32).toString('base64url');
    const h = sha(`bsa-device-secret:${device}:${secret}`);
    this.state.bound = [...(this.state.bound ?? []).filter((b) => b.d !== device), { d: device, h }].slice(-500);
    this.state.approved = this.state.approved.filter((d) => d !== device);
    await this.save();
    return secret;
  }

  /** Forgets a device (its key was revoked). */
  async forget(device: string): Promise<void> {
    const before = (this.state.bound ?? []).length + this.state.approved.length;
    this.state.bound = (this.state.bound ?? []).filter((b) => b.d !== device);
    this.state.approved = this.state.approved.filter((d) => d !== device);
    if (this.state.bound.length + this.state.approved.length !== before) await this.save();
  }

  /** The owner switches the factor off with a valid code. */
  async disable(): Promise<void> {
    this.state = { ...fresh(), ...(this.state.required ? { required: true } : {}) };
    await this.save();
  }

  /** A reserve key or an emergency code resets the factor. Leaves a notice. */
  async reset(): Promise<void> {
    if (!this.state.enabled) return;
    this.state = { ...fresh(), resetAt: new Date(this.now()).toISOString(), ...(this.state.required ? { required: true } : {}) };
    await this.save();
  }

  async dismissReset(): Promise<void> {
    if (this.state.resetAt === undefined) return;
    delete this.state.resetAt;
    await this.save();
  }

  /** The time step a code belongs to, looking one step back and forward for clock drift. */
  private matchStep(secret: string, code: string): number | null {
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) return null;
    const c = code.replace(/\s/g, '');
    const key = unbase32(secret);
    const now = Math.floor(this.now() / 1000 / STEP_S);
    for (const d of [0, -1, 1]) if (same(hotp(key, now + d), c)) return now + d;
    return null;
  }

  private save(): Promise<void> {
    const run = async (): Promise<void> => {
      if (!this.dataKey) return;
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.path()}.tmp`;
      await writeFile(tmp, encrypt(this.dataKey, Buffer.from(JSON.stringify(this.state)), this.aad), { mode: 0o600 });
      await rename(tmp, this.path());
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
