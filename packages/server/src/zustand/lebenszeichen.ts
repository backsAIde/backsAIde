import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { privateAddress } from '../mail/service.js';

/**
 * 8.3.0: "Lebenszeichen und Alarm". Off by default. When the owner has set it up (with a ticked consent), the server
 * sends a heartbeat every 5 minutes to an outside monitoring service (Healthchecks or an Uptime Kuma push monitor),
 * also while it is locked, and a short alert when something is wrong. An outage itself is noticed by the service: the
 * heartbeats stop.
 *
 * - Storage: `lebenszeichen.json` in the data folder (mode 0600), not encrypted, because the heartbeat runs while the
 *   server is locked (no key in memory), like `backup-targets.json`. Not in a backup (it belongs to this machine). The
 *   address works like a password of the monitor (whoever has it can send heartbeats): it is never logged and after
 *   saving shown to the page only masked (host and the last 4 characters).
 * - Addresses: https; plain http only to private or own-network addresses (an own Healthchecks or Uptime Kuma at
 *   home), pinned to the checked address at every send. No redirects are followed, the answer body is not read, 10 s
 *   timeout.
 * - Alerts carry no personal data (no IP address, no user name, no note content), at most one per kind and hour.
 */

export const LZ_FILE = 'lebenszeichen.json';
export const HEARTBEAT_EVERY = 5 * 60_000;
export const ALARM_GAP = 60 * 60_000;
const TIMEOUT = 10_000;
const MAX_URL = 500;
const TEST_GAP = 10_000;

export type LzKind = 'healthchecks' | 'kuma';
export type AlarmKind = 'signins' | 'critical' | 'update' | 'crash';

export interface LzConfig {
  kind: LzKind;
  url: string;
  consentAt: number;
}

export interface LzState {
  lastOk: number | null;
  lastError: { at: number; code: string } | null;
  lastAlarm: { at: number; kind: AlarmKind } | null;
  /** When an alert of each kind was last sent (one per hour). */
  alarms: Partial<Record<AlarmKind, number>>;
}

export class LzError extends Error {
  constructor(readonly code: 'invalid_url' | 'http_public' | 'consent_required' | 'invalid_kind' | 'not_set' | 'rate') {
    super(`lebenszeichen ${code}`);
  }
}

/** One request: method, address, text body (or none) and, for http, the checked address to connect to. Returns the HTTP status. */
export type LzSend = (r: { method: 'GET' | 'POST'; url: URL; body: string | null; pin: string | null }) => Promise<number>;
export type LzResolve = (host: string) => Promise<string[]>;

const realResolve: LzResolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Sends one request without following redirects and without reading the answer. */
export const realSend: LzSend = ({ method, url, body, pin }) =>
  new Promise((resolve, reject) => {
    const headers: Record<string, string | number> = { 'user-agent': 'backsAIde' };
    if (body !== null) Object.assign(headers, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    const opts = { method, headers, signal: AbortSignal.timeout(TIMEOUT) };
    const done = (res: IncomingMessage): void => {
      resolve(res.statusCode ?? 0);
      res.destroy();
    };
    // http goes to the address checked just before (no second name lookup that could lead elsewhere).
    const req = url.protocol === 'https:'
      ? httpsRequest(url, opts, done)
      : httpRequest({ ...opts, host: pin ?? url.hostname, port: Number(url.port) || 80, path: `${url.pathname}${url.search}`, headers: { ...headers, host: url.host } }, done);
    req.on('error', reject);
    req.end(body ?? undefined);
  });

/**
 * Checks an address for the monitor: https, or http to a private or own-network host only (all its addresses). Returns
 * the address without credentials and fragment and, for http, the address to connect to.
 */
export async function checkUrl(raw: unknown, resolve: LzResolve = realResolve): Promise<{ url: URL; pin: string | null }> {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL || /[\s\0]/.test(raw.trim())) throw new LzError('invalid_url');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new LzError('invalid_url');
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password) throw new LzError('invalid_url');
  url.hash = '';
  if (url.protocol === 'https:') return { url, pin: null };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (addrs.length === 0 || !addrs.every((a) => isIP(a) !== 0 && privateAddress(a))) throw new LzError('http_public');
  return { url, pin: addrs[0] ?? null };
}

/** Host and the last 4 characters of the path: enough to recognise the address, too little to use it. */
export function maskUrl(u: string): string {
  try {
    const url = new URL(u);
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}/…${path.slice(-4)}`;
  } catch {
    return '…';
  }
}

/** The request for a heartbeat (`alarm` null) or an alert. */
export function buildRequest(kind: LzKind, base: URL, alarm: string | null): { method: 'GET' | 'POST'; url: URL; body: string | null } {
  const url = new URL(base.href);
  if (kind === 'healthchecks') {
    url.search = '';
    if (alarm === null) return { method: 'GET', url, body: null };
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/fail`;
    return { method: 'POST', url, body: alarm };
  }
  // Uptime Kuma push: /api/push/<token>?status=up&msg=OK&ping=
  url.search = '';
  url.searchParams.set('status', alarm === null ? 'up' : 'down');
  url.searchParams.set('msg', alarm ?? 'OK');
  url.searchParams.set('ping', '');
  return { method: 'GET', url, body: null };
}

const errCode = (e: unknown): string => {
  if (e instanceof LzError) return e.code;
  const x = e as { name?: unknown; code?: unknown } | null;
  if (x?.name === 'TimeoutError' || x?.name === 'AbortError') return 'timeout';
  return typeof x?.code === 'string' && /^[A-Za-z_0-9]{2,30}$/.test(x.code) ? x.code : 'failed';
};

async function readConfig(dataDir: string): Promise<LzConfig | null> {
  try {
    const v = JSON.parse(await readFile(join(dataDir, LZ_FILE), 'utf8')) as Partial<LzConfig> | null;
    if (!v || (v.kind !== 'healthchecks' && v.kind !== 'kuma') || typeof v.url !== 'string' || typeof v.consentAt !== 'number') return null;
    return { kind: v.kind, url: v.url, consentAt: v.consentAt };
  } catch {
    return null;
  }
}

export interface LzOptions {
  dataDir: string;
  now: () => number;
  /** monitor.sqlite (key/value) for the last results and the alert times; null without it (then kept in memory). */
  kv: () => { get(k: string): string | null; set(k: string, v: string | null): void } | null;
  send?: LzSend;
  resolve?: LzResolve;
}

export class Lebenszeichen {
  private config: LzConfig | null = null;
  private loaded: Promise<void> | null = null;
  private state: LzState = { lastOk: null, lastError: null, lastAlarm: null, alarms: {} };
  private timer: NodeJS.Timeout | null = null;
  private lastTest = 0;
  /** Failed sign-ins (24-hour count of the throttle) at the last ticks, for "many in 10 minutes". */
  private fails: { at: number; n: number }[] = [];

  constructor(private readonly o: LzOptions) {}

  ready(): Promise<void> {
    this.loaded ??= (async () => {
      this.config = await readConfig(this.o.dataDir);
      try {
        const s = JSON.parse(this.o.kv()?.get('lebenszeichen') ?? 'null') as Partial<LzState> | null;
        if (s) this.state = { lastOk: s.lastOk ?? null, lastError: s.lastError ?? null, lastAlarm: s.lastAlarm ?? null, alarms: s.alarms ?? {} };
      } catch {
        /* start empty */
      }
    })();
    return this.loaded;
  }

  /** Heartbeat now (then `first`, once) and every 5 minutes after (does nothing while off). */
  start(first?: () => Promise<unknown>): void {
    this.stop();
    void this.heartbeat().then(() => first?.()).catch(() => undefined);
    this.timer = setInterval(() => void this.heartbeat().catch(() => undefined), HEARTBEAT_EVERY);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What the page sees: the kind, the masked address, the consent time and the last results. */
  async info(): Promise<Record<string, unknown>> {
    await this.ready();
    const c = this.config;
    return { enabled: !!c, kind: c?.kind ?? null, url: c ? maskUrl(c.url) : null, consentAt: c?.consentAt ?? null, lastOk: this.state.lastOk, lastError: this.state.lastError, lastAlarm: this.state.lastAlarm };
  }

  /** Saves the monitor (owner, browser). Without the consent nothing is saved and nothing is ever sent. */
  async configure(b: { kind?: unknown; url?: unknown; consent?: unknown }): Promise<void> {
    await this.ready();
    if (b.consent !== true) throw new LzError('consent_required');
    if (b.kind !== 'healthchecks' && b.kind !== 'kuma') throw new LzError('invalid_kind');
    const { url } = await checkUrl(b.url, this.o.resolve);
    const next: LzConfig = { kind: b.kind, url: url.href, consentAt: this.o.now() };
    const tmp = join(this.o.dataDir, `${LZ_FILE}.${randomBytes(4).toString('hex')}.tmp`);
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, join(this.o.dataDir, LZ_FILE));
    this.config = next;
    this.state = { lastOk: null, lastError: null, lastAlarm: null, alarms: {} };
    this.save();
  }

  /** Off: the address is deleted, nothing is sent any more. */
  async disable(): Promise<void> {
    await this.ready();
    await rm(join(this.o.dataDir, LZ_FILE), { force: true });
    this.config = null;
    this.state = { lastOk: null, lastError: null, lastAlarm: null, alarms: {} };
    this.save();
  }

  /** "Test senden": one heartbeat now (at most every 10 seconds). */
  async test(): Promise<{ ok: boolean; error: string | null }> {
    await this.ready();
    if (!this.config) throw new LzError('not_set');
    if (this.o.now() - this.lastTest < TEST_GAP) throw new LzError('rate');
    this.lastTest = this.o.now();
    const ok = await this.send(null);
    return { ok, error: ok ? null : (this.state.lastError?.code ?? 'failed') };
  }

  /** One heartbeat (also while the server is locked). */
  async heartbeat(): Promise<boolean> {
    await this.ready();
    return this.config ? this.send(null) : false;
  }

  /**
   * An alert of one kind, at most one per hour. The text must hold no personal data. Returns whether it was sent.
   */
  async alarm(kind: AlarmKind, text: string): Promise<boolean> {
    await this.ready();
    if (!this.config) return false;
    const now = this.o.now();
    const last = this.state.alarms[kind];
    if (last !== undefined && now - last < ALARM_GAP) return false;
    this.state.alarms[kind] = now;
    this.state.lastAlarm = { at: now, kind };
    return this.send(text.slice(0, 200));
  }

  /**
   * After a round of checks: an alert when the whole state is critical (the red checks by name) or when many sign-ins
   * failed (the throttle's 24-hour count rose by 10 or more within about 10 minutes, or the check is red).
   */
  async observe(checks: { name: string; state: string; value: number | null }[], failedSignIns: number): Promise<void> {
    await this.ready();
    const now = this.o.now();
    this.fails = [...this.fails.filter((f) => now - f.at <= 11 * 60_000), { at: now, n: failedSignIns }];
    if (!this.config) return;
    const oldest = Math.min(...this.fails.map((f) => f.n));
    const rise = failedSignIns - oldest;
    const signinsRed = checks.some((c) => c.name === 'signins' && c.state === 'red');
    if (rise >= 10) await this.alarm('signins', `backsAIde: ${rise} Fehlanmeldungen in 10 Minuten`);
    else if (signinsRed) await this.alarm('signins', `backsAIde: ${failedSignIns} Fehlanmeldungen in 24 Stunden`);
    const red = checks.filter((c) => c.state === 'red').map((c) => c.name);
    if (red.length) await this.alarm('critical', `backsAIde: Zustand kritisch (${red.join(', ')})`);
  }

  private async send(alarm: string | null): Promise<boolean> {
    const c = this.config;
    if (!c) return false;
    const hadError = this.state.lastError !== null;
    try {
      const { url, pin } = await checkUrl(c.url, this.o.resolve);
      const r = buildRequest(c.kind, url, alarm);
      const status = await (this.o.send ?? realSend)({ ...r, pin });
      if (status < 200 || status > 299) throw Object.assign(new Error('status'), { code: `http_${status}` });
      this.state.lastOk = this.o.now();
      this.state.lastError = null;
      return true;
    } catch (e) {
      // Only a short code, never the address (it is the monitor's secret) and never the host's answer.
      this.state.lastError = { at: this.o.now(), code: errCode(e) };
      return false;
    } finally {
      // The SD card is spared: an ordinary heartbeat is written at most once an hour; alerts and changes at once.
      if (alarm !== null || hadError || this.state.lastError !== null || this.o.now() - this.savedAt > 3600_000) this.save();
    }
  }

  private savedAt = 0;

  private save(): void {
    this.savedAt = this.o.now();
    try {
      this.o.kv()?.set('lebenszeichen', JSON.stringify(this.state));
    } catch {
      /* the results stay in memory */
    }
  }
}
