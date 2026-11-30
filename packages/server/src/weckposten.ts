import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAC, sendWake } from './wake.js';

/**
 * 8.5.0 (owner, 30.11.2026: "beste machbare Lösung"): the "Weckposten". A backsAIde that always runs (a Raspberry Pi)
 * wakes other computers of the home network for the person's devices on the way: the app asks it when the own server
 * does not answer. Only addresses the admin entered here are woken, each at most every 20 seconds; the answer is the
 * same whether an address is listed or not, so nobody learns the list. Stored plain in `wecken.json` (MAC addresses
 * of the own network, no secret).
 */

export const WECKEN_MAX = 10;
/** A Weckposten address: https only, no path. */
export const POSTEN = /^https:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/;
const GAP_MS = 20_000;
/** aa-bb-… or AA:BB:… as aa:bb:… ('' for anything else than a string). */
const normMac = (m: unknown): string => (typeof m === 'string' ? m.trim().toLowerCase().replace(/-/g, ':') : '');

export class Weckposten {
  private macs: string[] = [];
  /** The Weckposten this server names to its own devices (another backsAIde that may wake it), or ''. */
  private posten = '';
  private readonly last = new Map<string, number>();
  private loaded = false;

  constructor(
    private readonly dir: string,
    private readonly send: (macs: string[]) => Promise<number> = sendWake,
    private readonly now: () => number = Date.now,
  ) {}

  private path(): string {
    return join(this.dir, 'wecken.json');
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const j = JSON.parse(await readFile(this.path(), 'utf8')) as { macs?: unknown; posten?: unknown };
      this.macs = Array.isArray(j.macs) ? j.macs.filter((m): m is string => typeof m === 'string' && MAC.test(m)).slice(0, WECKEN_MAX) : [];
      this.posten = typeof j.posten === 'string' && POSTEN.test(j.posten) ? j.posten : '';
    } catch {
      this.macs = [];
      this.posten = '';
    }
    this.loaded = true;
  }

  async list(): Promise<{ macs: string[]; posten: string }> {
    await this.load();
    return { macs: [...this.macs], posten: this.posten };
  }

  /** Admin: the addresses this server may wake, and the Weckposten that may wake this server ('' for none). */
  async set(macs: unknown, posten: unknown = ''): Promise<{ macs: string[]; posten: string }> {
    if (!Array.isArray(macs) || macs.length > WECKEN_MAX) throw new Error('bad_list');
    const p = typeof posten === 'string' ? posten.trim().replace(/\/+$/, '') : '';
    if (p && !POSTEN.test(p)) throw new Error('bad_posten');
    const clean = [...new Set(macs.map(normMac))];
    if (!clean.every((m) => MAC.test(m))) throw new Error('bad_mac');
    const tmp = `${this.path()}.tmp`;
    await writeFile(tmp, JSON.stringify({ macs: clean, posten: p }), { mode: 0o644 });
    await rename(tmp, this.path());
    this.macs = clean;
    this.posten = p;
    this.loaded = true;
    return { macs: [...clean], posten: p };
  }

  /** Wakes a listed address (not more often than every 20 s). Answers whether a packet went out; callers never tell. */
  async wake(mac: unknown): Promise<boolean> {
    await this.load();
    const m = normMac(mac);
    if (!MAC.test(m) || !this.macs.includes(m)) return false;
    const now = this.now();
    if (now - (this.last.get(m) ?? 0) < GAP_MS) return false;
    this.last.set(m, now);
    return (await this.send([m]).catch(() => 0)) > 0;
  }
}
