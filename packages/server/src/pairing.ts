import { createHash, randomInt } from 'node:crypto';
import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Pairing codes: a short one-time code that lets a new device get its own access key without typing the long key.
 * Codes live in `pairings.json` (hashes only, valid 10 minutes, single use, at most 5 open at a time), so the server
 * and the `pair` command on the Pi (a separate process) see the same list.
 */

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const LENGTH = 8;
export const PAIRING_TTL_MS = 10 * 60_000;
/**
 * 9.1.19 (owner): on a probe server a code holds 30 minutes (time to load the app or walk to the PC), still once only.
 * Normal servers keep 10 minutes.
 */
export const PROBE_PAIRING_TTL_MS = 30 * 60_000;
const MAX_OPEN = 5;

interface Rec {
  h: string;
  exp: number;
  /** 6.0: the user the new device will belong to (missing: the first admin, as for codes of the `pair` command). */
  u?: string;
  /** Made by somebody else for this user (an admin for a new user): the device gets no release past the second factor. */
  x?: 1;
}

const hash = (code: string): string => createHash('sha256').update(`bsa-pair:${code}`).digest('hex');

/** "abcd efgh" and "ABCD-EFGH" are the same code. Returns null when it cannot be a code. */
export function normalizeCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === LENGTH && [...c].every((ch) => ALPHABET.includes(ch)) ? c : null;
}

export class Pairings {
  private readonly file: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = PAIRING_TTL_MS,
  ) {
    this.file = join(dataDir, 'pairings.json');
  }

  /** Creates a code. Throws when too many are open. */
  create(user?: string, foreign = false): Promise<{ code: string; expiresAt: number }> {
    return this.locked(async () => {
      const list = await this.load();
      if (list.length >= MAX_OPEN) throw new Error('too many open pairing codes');
      let code = '';
      for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
      const exp = this.now() + this.ttlMs;
      list.push({ h: hash(code), exp, ...(user !== undefined ? { u: user } : {}), ...(foreign ? { x: 1 as const } : {}) });
      await this.save(list);
      return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: exp };
    });
  }

  /** True once for a valid open code; the code is used up. */
  async redeem(input: string): Promise<boolean> {
    return (await this.redeemUser(input)) !== null;
  }

  /** Like redeem, and says for which user the code was made (user null: the first admin). Null for a wrong code. */
  redeemUser(input: string): Promise<{ user: string | null; foreign: boolean } | null> {
    return this.locked(async () => {
      const code = normalizeCode(input);
      const list = await this.load();
      if (!code) return null;
      const h = hash(code);
      const i = list.findIndex((r) => r.h === h);
      if (i < 0) return null;
      const user = list[i]?.u ?? null;
      const foreign = list[i]?.x === 1;
      list.splice(i, 1);
      await this.save(list);
      return { user, foreign };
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
    return (Array.isArray(parsed) ? parsed : []).filter((r): r is Rec => typeof r?.h === 'string' && typeof r?.exp === 'number' && r.exp > t && (r.u === undefined || typeof r.u === 'string'));
  }

  private async save(list: Rec[]): Promise<void> {
    const tmp = `${this.file}.${process.pid}.tmp`; // own file per process: the server and the pair command can both write
    await writeFile(tmp, JSON.stringify(list), { mode: 0o600 });
    await rename(tmp, this.file);
    await chmod(this.file, 0o600).catch(() => undefined);
  }
}
