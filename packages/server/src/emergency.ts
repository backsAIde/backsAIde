import { createHash, randomInt } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Emergency codes (7.0): for an owner who lost every key and the reserve key. A code is made on the server itself with
 * the `emergency-code` command, so only somebody with access to the server's console (and its data folder) gets one;
 * nobody outside, not even the authors of backsAIde, can make or check one. Until 6.9 the codes were signed by the
 * rights holder; such codes are refused since 7.0.
 *
 * Codes live in `emergency-codes.json` in the data folder (hashes only, valid 24 hours, at most 3 open), so the server
 * and the command (a separate process) see the same list. A redeemed code makes a reserve key of the owner that works
 * only after a waiting time, which the owner can cancel (see KeyService.redeemEmergency); its id is also kept in the
 * encrypted device registry, so a copy of this file from a backup cannot bring a used code back.
 */

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
/** 20 characters of 31: about 99 bits, far out of reach for guessing with the per-address and server-wide limits. */
const LENGTH = 20;
export const EMERGENCY_CODE_TTL_MS = 24 * 60 * 60_000;
const MAX_OPEN = 3;

interface Rec {
  h: string;
  exp: number;
}

const hash = (code: string): string => createHash('sha256').update(`bsa-emergency:${code}`).digest('hex');

/** "abcde fghij …" and "ABCDE-FGHIJ-…" are the same code. Returns null when it cannot be a code. */
export function normalizeEmergencyCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === LENGTH && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null;
}

/** A code signed by the rights holder (6.9 and older, "BSA-…"): no longer accepted. */
export function isVendorCode(input: string): boolean {
  return /^\s*BSA-/i.test(input);
}

/** The id under which a used code is remembered in the device registry (not the code, not its file hash). */
export function emergencyCodeId(code: string): string {
  return `e:${createHash('sha256').update(`bsa-emergency-id:${code}`).digest('hex').slice(0, 32)}`;
}

export class EmergencyCodes {
  private readonly file: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = join(dataDir, 'emergency-codes.json');
  }

  /** Creates a code. Throws when too many are open. */
  create(): Promise<{ code: string; expiresAt: number }> {
    return this.locked(async () => {
      const list = await this.load();
      if (list.length >= MAX_OPEN) throw new Error('too many open emergency codes');
      let code = '';
      for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
      const exp = this.now() + EMERGENCY_CODE_TTL_MS;
      list.push({ h: hash(code), exp });
      await this.save(list);
      return { code: (code.match(/.{5}/g) ?? []).join('-'), expiresAt: exp };
    });
  }

  /** Whether a normalized code is open (made here, not expired, not taken). */
  has(code: string): Promise<boolean> {
    return this.locked(async () => {
      const h = hash(code);
      return (await this.load()).some((r) => r.h === h);
    });
  }

  /** Takes a code off the list (after it was redeemed). */
  remove(code: string): Promise<void> {
    return this.locked(async () => {
      const h = hash(code);
      const list = await this.load();
      await this.save(list.filter((r) => r.h !== h));
    });
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Expired codes are dropped on every read. */
  private async load(): Promise<Rec[]> {
    let raw = '[]';
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = [];
    }
    const t = this.now();
    return (Array.isArray(parsed) ? parsed : []).filter((r): r is Rec => typeof r?.h === 'string' && typeof r?.exp === 'number' && r.exp > t);
  }

  private async save(list: Rec[]): Promise<void> {
    const tmp = `${this.file}.${process.pid}.tmp`; // own file per process: the server and the command can both write
    await writeFile(tmp, JSON.stringify(list), { mode: 0o600 });
    await rename(tmp, this.file);
    await chmod(this.file, 0o600).catch(() => undefined);
  }
}
