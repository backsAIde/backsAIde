import { randomInt } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { join } from 'node:path';

/**
 * 8.5.0 (owner, 30.11.2026): somebody who wants to redirect the server's name to another computer needs a valid
 * certificate for it, and every publicly trusted certificate is listed in the Certificate Transparency logs. This watch
 * asks crt.sh (no account, only the domain name leaves the server) for the certificates of the own domain and reports
 * one the server never showed itself.
 *
 * Which certificates are the server's own: those its domain self-check saw while this very process answered (also
 * behind nginx or another proxy), the one in its own certificate file, and everything listed at the very first look
 * (the history before cannot be judged). A certificate younger than JUDGE_AFTER is not judged yet: a renewal of the own
 * certificate shows up in the logs a moment before the self-check sees it in use.
 *
 * crt.sh is often overloaded (HTTP 502, about 5 requests per minute and address): one request every 12 hours at a
 * random minute, never in the first ten minutes of an hour, and a failed request is "unknown", never "all fine".
 */

export const CT_EVERY = 12 * 60 * 60_000;
const RETRY_AFTER = 60 * 60_000;
export const JUDGE_AFTER = 6 * 60 * 60_000;
const MAX_KNOWN = 500;
const MAX_BODY = 4 * 1024 * 1024;

export interface CtEntry {
  serial: string;
  notBefore: number;
}

export type CtFetch = (domain: string) => Promise<CtEntry[] | null>;

export type CtVerdict = { state: 'off' } | { state: 'green' } | { state: 'yellow'; why: 'ct_unknown' } | { state: 'red'; why: 'foreign_cert'; serial: string; since: number };

interface CtFile {
  v: 1;
  domain: string;
  known: string[];
  /** The first look took everything listed then as known. */
  baselined: boolean;
  nextAt: number;
  last: CtVerdict | null;
}

const hex = (s: string): string => s.toLowerCase().replace(/[^0-9a-f]/g, '').replace(/^0+(?=.)/, '');

/** crt.sh JSON: [{ serial_number, not_before, ... }]. Null on any problem. */
export function fetchCrtSh(domain: string, limitMs = 60_000): Promise<CtEntry[] | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: CtEntry[] | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.destroy();
      resolve(v);
    };
    const req = request({ host: 'crt.sh', path: `/?q=${encodeURIComponent(domain)}&output=json&exclude=expired`, method: 'GET', timeout: limitMs, headers: { 'user-agent': 'backsAIde-ct-check', accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) return finish(null);
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => {
        body += d;
        if (body.length > MAX_BODY) finish(null);
      });
      res.on('error', () => finish(null));
      res.on('end', () => {
        try {
          const list = JSON.parse(body) as unknown;
          if (!Array.isArray(list)) return finish(null);
          const out: CtEntry[] = [];
          for (const e of list) {
            if (typeof e !== 'object' || e === null) continue;
            const r = e as { serial_number?: unknown; not_before?: unknown };
            const t = typeof r.not_before === 'string' ? Date.parse(`${r.not_before}Z`) : NaN;
            if (typeof r.serial_number === 'string' && Number.isFinite(t)) out.push({ serial: hex(r.serial_number), notBefore: t });
          }
          finish(out);
        } catch {
          finish(null);
        }
      });
    });
    const timer = setTimeout(() => finish(null), limitMs);
    timer.unref?.();
    req.on('timeout', () => finish(null));
    req.on('error', () => finish(null));
    req.end();
  });
}

/** The next time to ask: in `ms`, moved out of the first ten minutes of an hour, at a random minute. */
export function nextAsk(now: number, ms: number): number {
  const t = new Date(now + ms + randomInt(0, 30 * 60_000));
  if (t.getUTCMinutes() < 10) t.setUTCMinutes(10 + randomInt(0, 40));
  return t.getTime();
}

export class CtWatch {
  private state: CtFile | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly fetcher: CtFetch = fetchCrtSh,
    private readonly now: () => number = Date.now,
  ) {}

  private path(): string {
    return join(this.dataDir, 'ct-bekannt.json');
  }

  private async load(domain: string): Promise<CtFile> {
    if (this.state?.domain === domain) return this.state;
    try {
      const j = JSON.parse(await readFile(this.path(), 'utf8')) as CtFile;
      if (j.v === 1 && j.domain === domain && Array.isArray(j.known)) return (this.state = { ...j, baselined: j.baselined === true });
    } catch {
      // first look, or another domain: start anew
    }
    return (this.state = { v: 1, domain, known: [], baselined: false, nextAt: 0, last: null });
  }

  private async save(): Promise<void> {
    if (!this.state) return;
    const tmp = `${this.path()}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), { mode: 0o644 });
    await rename(tmp, this.path());
  }

  /** A certificate the server itself showed (domain self-check) or holds (its own file). */
  async seen(domain: string, serial: string): Promise<void> {
    const s = await this.load(domain);
    const h = hex(serial);
    if (!h || s.known.includes(h)) return;
    s.known = [...s.known, h].slice(-MAX_KNOWN);
    await this.save();
  }

  /** One round: asks crt.sh only when due; otherwise answers the last verdict. */
  async check(domain: string | null): Promise<CtVerdict> {
    if (!domain) return { state: 'off' };
    const s = await this.load(domain);
    const now = this.now();
    if (s.last && now < s.nextAt) return s.last;
    const list = await this.fetcher(domain);
    if (list === null) {
      s.nextAt = nextAsk(now, RETRY_AFTER);
      // A failed look keeps a red verdict (it stays until a look shows the certificate is gone or known).
      s.last = s.last?.state === 'red' ? s.last : { state: 'yellow', why: 'ct_unknown' };
      await this.save();
      return s.last;
    }
    if (!s.baselined) {
      s.known = [...new Set([...s.known, ...list.map((e) => e.serial)])].slice(-MAX_KNOWN);
      s.baselined = true;
    }
    const foreign = list.filter((e) => !s.known.includes(e.serial) && now - e.notBefore >= JUDGE_AFTER).sort((a, b) => a.notBefore - b.notBefore)[0];
    s.last = foreign ? { state: 'red', why: 'foreign_cert', serial: foreign.serial, since: foreign.notBefore } : { state: 'green' };
    s.nextAt = nextAsk(now, CT_EVERY);
    await this.save();
    return s.last;
  }

  /** After the owner checked a reported certificate and it is theirs after all (Verwaltung › Zustand). */
  async accept(domain: string, serial: string): Promise<void> {
    await this.seen(domain, serial);
    const s = await this.load(domain);
    if (s.last?.state === 'red' && s.last.serial === hex(serial)) {
      s.last = null;
      s.nextAt = 0;
      await this.save();
    }
  }
}
