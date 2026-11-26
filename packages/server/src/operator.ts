import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decrypt, encrypt } from './crypto/envelope.js';

/**
 * The operator of this server (the person or organisation that runs it). Set once in the first-run setup, then fixed:
 * a change needs a reinstall (new server id) or, later, a signed change code. The authoritative copy is encrypted
 * with the data key. A plain copy of the public fields (the imprint data) lets the login and download pages show
 * the operator while the server is still locked after a restart.
 */

/** Version of the legal texts the operator accepted. Raise it when the texts change in substance. */
/**
 * Version of the terms the operator confirmed. 6.1 (2026-11-18): operator's duty and liability for further
 * users (legal check 6.0). A server whose operator confirmed an older version asks the
 * owner once to confirm the new one (`needsReconfirm`).
 */
export const LEGAL_TEXT_VERSION = '2026-11-25-entwurf';

export interface OperatorPublic {
  kind: 'person' | 'company';
  name: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  email: string;
  phone?: string;
  vatId?: string;
  register?: string;
  representative?: string;
}

/**
 * What the public sees of a private person who did not choose to publish: no name, address or e-mail.
 * A purely private server is no "geschäftsmäßiger" digital service (§ 5 DDG), so it needs no imprint.
 */
export interface OperatorHidden {
  kind: 'person';
  hidden: true;
  name: string;
}
export type OperatorView = OperatorPublic | OperatorHidden;
export const HIDDEN_NAME = 'Privater Server';
const HIDDEN: OperatorHidden = { kind: 'person', hidden: true, name: HIDDEN_NAME };

export const isHidden = (o: OperatorView | null): o is OperatorHidden => o !== null && 'hidden' in o && o.hidden === true;

interface OperatorStored extends OperatorPublic {
  /** Imprint shown publicly. Always for a company; for a private person only when chosen (since 5.3.0, before: always). */
  publish: boolean;
  acceptedAt: string;
  textVersion: string;
}

const AAD = Buffer.from('backsaide:operator:v1');

export type OperatorCheck = { ok: true; value: OperatorPublic; publish: boolean } | { ok: false; field: string };

const text = (x: unknown, min: number, max: number): string | null => {
  if (typeof x !== 'string') return null;
  const t = x.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length >= min && t.length <= max ? t : null;
};

/** Validates the setup form. Name, address and e-mail are always required (imprint data of the operator). */
export function checkOperator(input: unknown): OperatorCheck {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, field: 'body' };
  const b = input as Record<string, unknown>;
  const kind = b.kind === 'company' ? 'company' : b.kind === 'person' ? 'person' : null;
  if (!kind) return { ok: false, field: 'kind' };
  const name = text(b.name, 2, 120);
  const street = text(b.street, 3, 120);
  const zip = text(b.zip, 3, 12);
  const city = text(b.city, 2, 80);
  const country = text(b.country ?? 'Deutschland', 2, 60);
  const email = text(b.email, 5, 120);
  if (!name) return { ok: false, field: 'name' };
  if (!street) return { ok: false, field: 'street' };
  if (!zip) return { ok: false, field: 'zip' };
  if (!city) return { ok: false, field: 'city' };
  if (!country) return { ok: false, field: 'country' };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, field: 'email' };
  const opt = (k: string, max: number): string | undefined | null => {
    const v = b[k];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return undefined;
    return text(v, 1, max);
  };
  const phone = opt('phone', 40);
  const vatId = opt('vatId', 40);
  const register = opt('register', 120);
  const representative = opt('representative', 120);
  if (phone === null) return { ok: false, field: 'phone' };
  if (vatId === null) return { ok: false, field: 'vatId' };
  if (register === null) return { ok: false, field: 'register' };
  if (representative === null) return { ok: false, field: 'representative' };
  // A legal entity must name who represents it (§ 5 Abs. 1 Nr. 1 DDG).
  if (kind === 'company' && !representative) return { ok: false, field: 'representative' };
  const value: OperatorPublic = { kind, name, street, zip, city, country, email };
  if (phone) value.phone = phone;
  if (vatId) value.vatId = vatId;
  if (register) value.register = register;
  if (representative) value.representative = representative;
  // A company always has an imprint; a private person publishes only when ticked.
  return { ok: true, value, publish: kind === 'company' || b.publish === true };
}

export class OperatorStore {
  private stored: OperatorStored | null = null;
  private cache: OperatorView | null = null;
  private saving = false;
  /** Writes of operator.bin and the plain copy run one after the other, never interleaved. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {}

  /** Reads the plain public copy (works while locked). Missing or broken means "not shown". */
  async loadPublic(): Promise<void> {
    try {
      const p = JSON.parse(await readFile(this.publicPath(), 'utf8')) as unknown;
      if (typeof p === 'object' && p !== null && (p as { hidden?: unknown }).hidden === true) {
        this.cache = HIDDEN;
        return;
      }
      const c = checkOperator(p);
      this.cache = c.ok ? c.value : null;
    } catch {
      this.cache = null;
    }
  }

  /** After unlocking: the encrypted copy is the truth; the plain copy is rewritten from it. */
  async open(dataKey: Buffer): Promise<void> {
    try {
      const raw: unknown = JSON.parse(decrypt(dataKey, await readFile(this.path()), AAD).toString('utf8'));
      const c = checkOperator(raw);
      const r = raw as Partial<OperatorStored>;
      if (c.ok && typeof r.acceptedAt === 'string' && typeof r.textVersion === 'string') {
        // Set up before 5.3.0: the owner agreed to a public imprint then, so it stays public until switched off.
        const publish = c.value.kind === 'company' || r.publish === undefined || r.publish === true;
        this.stored = { ...c.value, publish, acceptedAt: r.acceptedAt, textVersion: r.textVersion };
        this.cache = this.view();
        // Also removes the address from the plain copy of a server that is private now.
        await this.writePublic(this.cache);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      // Not set up yet. Any plain copy without an encrypted original is not trusted.
      this.stored = null;
      this.cache = null;
    }
  }

  get configured(): boolean {
    return this.stored !== null || this.cache !== null;
  }

  /** What everybody may see: the imprint, or only "Privater Server". Null before the setup (or locked without a copy). */
  publicData(): OperatorView | null {
    if (!this.stored) return this.cache;
    return this.view();
  }

  /** Whether the imprint is public (null before the setup). */
  get publishing(): boolean | null {
    return this.stored ? this.stored.publish : isHidden(this.cache) ? false : this.cache ? true : null;
  }

  /** The full imprint data; only for the signed-in owner. */
  ownData(): OperatorPublic | null {
    const s = this.stored;
    if (!s) return null;
    // Only the imprint fields; the acceptance record stays private.
    const pub: OperatorPublic = { kind: s.kind, name: s.name, street: s.street, zip: s.zip, city: s.city, country: s.country, email: s.email };
    if (s.phone) pub.phone = s.phone;
    if (s.vatId) pub.vatId = s.vatId;
    if (s.register) pub.register = s.register;
    if (s.representative) pub.representative = s.representative;
    return pub;
  }

  private view(): OperatorView | null {
    if (!this.stored) return this.cache;
    return this.stored.publish ? this.ownData() : HIDDEN;
  }

  /** A private person switches the public imprint on or off. A company cannot switch it off. */
  setPublish(dataKey: Buffer, publish: boolean): Promise<'ok' | 'company' | 'not_set'> {
    return this.serial(async () => {
      const s = this.stored;
      if (!s) return 'not_set';
      if (s.kind === 'company' && !publish) return 'company';
      const next: OperatorStored = { ...s, publish };
      await this.writeSealed(dataKey, next);
      this.stored = next;
      this.cache = this.view();
      await this.writePublic(this.cache);
      return 'ok';
    });
  }

  private async writeSealed(dataKey: Buffer, v: OperatorStored): Promise<void> {
    const tmp = `${this.path()}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, encrypt(dataKey, Buffer.from(JSON.stringify(v)), AAD), { mode: 0o600 });
    await rename(tmp, this.path());
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  info(): { acceptedAt: string; textVersion: string } | null {
    return this.stored ? { acceptedAt: this.stored.acceptedAt, textVersion: this.stored.textVersion } : null;
  }

  /** The operator confirmed an older version of the terms (or the server is locked: unknown, then false). */
  get needsReconfirm(): boolean {
    return this.stored !== null && this.stored.textVersion !== LEGAL_TEXT_VERSION;
  }

  /** The operator confirms the current version of the terms (the imprint data stay as they are). */
  async reconfirm(dataKey: Buffer): Promise<boolean> {
    return this.serial(async () => {
      if (!this.stored) return false;
      const next: OperatorStored = { ...this.stored, acceptedAt: new Date().toISOString(), textVersion: LEGAL_TEXT_VERSION };
      await this.writeSealed(dataKey, next);
      this.stored = next;
      return true;
    });
  }

  /** Sets the operator once. Returns false when it is already set. */
  async setOnce(dataKey: Buffer, value: OperatorPublic, publish = true): Promise<boolean> {
    if (this.stored || this.saving) return false;
    this.saving = true;
    try {
      return await this.serial(async () => {
        if (this.stored) return false;
        await mkdir(this.dir, { recursive: true });
        const stored: OperatorStored = { ...value, publish: value.kind === 'company' || publish, acceptedAt: new Date().toISOString(), textVersion: LEGAL_TEXT_VERSION };
        await this.writeSealed(dataKey, stored);
        this.stored = stored;
        this.cache = this.view();
        await this.writePublic(this.cache);
        return true;
      });
    } finally {
      this.saving = false;
    }
  }

  private async writePublic(v: OperatorView | null): Promise<void> {
    if (!v) return;
    const tmp = `${this.publicPath()}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      // Atomic like every other file, so a backup never meets it half written.
      await writeFile(tmp, JSON.stringify(v), { mode: 0o644 });
      await rename(tmp, this.publicPath());
    } catch {
      // The plain copy is only a convenience for the locked state. But an older copy must never outlive a switch
      // to private: then it goes, and the locked server shows nothing until it is opened.
      await unlink(tmp).catch(() => undefined);
      if (isHidden(v)) await unlink(this.publicPath()).catch(() => undefined);
    }
  }

  private path(): string {
    return join(this.dir, 'operator.bin');
  }

  private publicPath(): string {
    return join(this.dir, 'operator.public.json');
  }
}
