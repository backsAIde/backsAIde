import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { VORGANG_LIMITS, VORGANG_QUELLEN, VORGANG_WER, type Vorgang, type VorgangEintrag, type VorgangHerkunft, type VorgangKurz, type VorgangQuelle, type VorgangWer } from '@backsaide/core';
import { decrypt, encrypt } from '../crypto/envelope.js';
import { VaultError } from '../vault/vault.js';

/**
 * Vorgänge (7.2): the shared work state of one person, so the person in the browser, Claude Code in the agent cockpit
 * and Claude Code on a PC (MCP connector) all see the same thing. Kept on the server only, per person, encrypted with
 * the master key like the work area: `vorgaenge/<user>/index.bin` (the short list) and `vorgaenge/<user>/v-<id>.bin`
 * (the history of one Vorgang). At most 50 per person and 256 KiB per Vorgang; the oldest go first. Nobody but the
 * person reaches them: every call names the person from the sign-in, never from the request.
 */

export const VORGANG_ID = /^[A-Za-z0-9-]{1,64}$/;
const USER_ID = /^[0-9a-f]{16}$/;

/** The short entry as stored: with the time of the last change (order, eviction) and whether the cockpit keeps it. */
interface IndexRec extends VorgangKurz {
  geaendert: number;
  /** Filled by the cockpit from Claude's session log; others may not write into it. */
  sync?: boolean;
}

/** What a report brings (REST body, MCP tool, cockpit). `herkunft` is set by the server, never taken from the caller. */
export interface VorgangMeldung {
  id?: string;
  quelle: VorgangQuelle;
  titel: string;
  befehle?: string[];
  eintraege?: VorgangEintrag[];
  herkunft?: VorgangHerkunft;
}

/** Printable text: no control characters except line breaks and tabs. */
export function cleanText(s: string, max: number): string {
  return s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max);
}

export const GESCHWAERZT = '[geschwärzt]';

/**
 * Secrets that turn up in a history (a pasted key, a curl line with a token, a private key) are not kept: they are
 * replaced before anything is written (review 7.2, finding 5). Deliberately broad; a false hit only hides a word.
 * Every repetition is bounded (review 7.2, N1: an unbounded one before an alternative grew with the square of the text).
 */
const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----(?:[\s\S]{0,16384}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|[\s\S]{0,16384})/g, GESCHWAERZT],
  [/\b(authorization|proxy-authorization)([ \t]{0,8}[:=][ \t]{0,8})[^\n]{1,4096}/gi, `$1$2${GESCHWAERZT}`],
  [/\b(bearer)([ \t]{1,8})[A-Za-z0-9._~+/=-]{8,4096}/gi, `$1$2${GESCHWAERZT}`],
  [/\bsk-ant-[A-Za-z0-9_-]{8,512}/g, GESCHWAERZT],
  [/\bsk-[A-Za-z0-9_-]{16,512}/g, GESCHWAERZT],
  [/\bgh[pousr]_[A-Za-z0-9]{16,512}/g, GESCHWAERZT],
  [/\bgithub_pat_[A-Za-z0-9_]{16,512}/g, GESCHWAERZT],
  [/\bxox[abposr]-[A-Za-z0-9-]{8,512}/g, GESCHWAERZT],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, GESCHWAERZT],
  [/\bbsa-agent-[A-Za-z0-9_-]{16,512}/g, GESCHWAERZT],
  // backsAIde's own keys: 16 hex digits, a dot, 43 base64url characters.
  [/\b[0-9a-f]{16}\.[A-Za-z0-9_-]{43}\b/g, GESCHWAERZT],
  [/\b((?:[A-Za-z0-9_-]{0,40}[_-])?(?:password|passwort|passwd|pwd|kennwort|token|secret|geheimnis|api[_-]?key|access[_-]?key|client[_-]?secret))([ \t]{0,8}[=:][ \t]{0,8})("[^"\n]{0,1024}"|'[^'\n]{0,1024}'|[^\s&;,]{1,1024})/gi, `$1$2${GESCHWAERZT}`],
];

/** A text with every secret it seems to hold replaced by "[geschwärzt]". */
export function schwaerzen(s: string): string {
  let out = s;
  for (const [rx, to] of SECRET_PATTERNS) out = out.replace(rx, to);
  return out;
}

/** One entry cut to its limit, then blacked out. */
const redacted = (e: VorgangEintrag): VorgangEintrag => ({ zeit: e.zeit, wer: e.wer, text: schwaerzen(cleanText(e.text, VORGANG_LIMITS.maxEintragChars)) });

const oneLine = (s: string, max: number): string => cleanText(s, max * 4).replace(/\s+/g, ' ').trim().slice(0, max);

function isoOr(v: unknown, fallback: string): string {
  if (typeof v !== 'string' || v.length > 40) return fallback;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}

/** The last (at most 5) commands, each one line of at most 200 characters, empty ones left out. */
export function cleanBefehle(list: readonly string[]): string[] {
  return list.map((b) => oneLine(b, VORGANG_LIMITS.maxBefehlChars)).filter((b) => b !== '').slice(-VORGANG_LIMITS.maxBefehle);
}

/**
 * Checks a report from outside (REST body or MCP arguments) strictly: unknown types are refused with the field, texts
 * are cut to their limits. Throws VaultError (400 / tool error).
 */
export function parseMeldung(b: Record<string, unknown>): VorgangMeldung {
  const bad = (field: string): never => {
    throw new VaultError(`Ungültiges Feld "${field}"`);
  };
  const out: VorgangMeldung = { quelle: 'andere', titel: '' };
  if (b.id !== undefined) {
    if (typeof b.id !== 'string' || !VORGANG_ID.test(b.id)) bad('id');
    out.id = b.id as string;
  }
  if (typeof b.quelle !== 'string' || !(VORGANG_QUELLEN as readonly string[]).includes(b.quelle)) bad('quelle');
  out.quelle = b.quelle as VorgangQuelle;
  if (typeof b.titel !== 'string' || b.titel.length > 2000) bad('titel');
  out.titel = oneLine(b.titel as string, VORGANG_LIMITS.maxTitelChars);
  if (out.titel === '') bad('titel');
  if (b.befehle !== undefined) {
    if (!Array.isArray(b.befehle) || b.befehle.length > 100 || b.befehle.some((x) => typeof x !== 'string' || x.length > 20_000)) bad('befehle');
    out.befehle = cleanBefehle(b.befehle as string[]);
  }
  if (b.eintraege !== undefined) {
    if (!Array.isArray(b.eintraege) || b.eintraege.length > VORGANG_LIMITS.maxEintraege) bad('eintraege');
    const now = new Date().toISOString();
    out.eintraege = (b.eintraege as unknown[]).map((e) => {
      if (typeof e !== 'object' || e === null || Array.isArray(e)) return bad('eintraege');
      const r = e as Record<string, unknown>;
      if (typeof r.wer !== 'string' || !(VORGANG_WER as readonly string[]).includes(r.wer)) bad('eintraege.wer');
      if (typeof r.text !== 'string' || r.text.length > VORGANG_LIMITS.maxEintragChars * 4) bad('eintraege.text');
      if (r.zeit !== undefined && typeof r.zeit !== 'string') bad('eintraege.zeit');
      return { zeit: isoOr(r.zeit, now), wer: r.wer as VorgangWer, text: cleanText(r.text as string, VORGANG_LIMITS.maxEintragChars) };
    }).filter((e) => e.text.trim() !== '');
  }
  return out;
}

/**
 * A history written as Markdown (MCP `vorgang_melden`): a line starting with a speaker ("Du:", "**Claude:**",
 * "## Werkzeug:", "User:", "Assistant:", "Tool:") opens a new entry; text before the first speaker belongs to Claude.
 */
export function verlaufZuEintraegen(md: string, now = new Date().toISOString()): VorgangEintrag[] {
  const SPEAKER = /^\s*(?:#{1,6}\s*|>\s*|[-*]\s+)?(?:\*\*|__)?(du|ich|user|nutzer|mensch|claude|assistant|assistent|ki|werkzeug|tool)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s?(.*)$/i;
  const who = (w: string): VorgangWer => {
    const l = w.toLowerCase();
    if (l === 'werkzeug' || l === 'tool') return 'werkzeug';
    if (l === 'du' || l === 'ich' || l === 'user' || l === 'nutzer' || l === 'mensch') return 'du';
    return 'claude';
  };
  const out: VorgangEintrag[] = [];
  let cur: { wer: VorgangWer; lines: string[] } | null = null;
  const flush = (): void => {
    if (!cur) return;
    const text = cleanText(cur.lines.join('\n').trim(), VORGANG_LIMITS.maxEintragChars);
    if (text !== '') out.push({ zeit: now, wer: cur.wer, text });
  };
  for (const line of cleanText(md, VORGANG_LIMITS.maxBytes * 2).split('\n')) {
    const m = SPEAKER.exec(line);
    if (m) {
      flush();
      cur = { wer: who(m[1] ?? ''), lines: [m[2] ?? ''] };
    } else {
      cur ??= { wer: 'claude', lines: [] };
      cur.lines.push(line);
    }
  }
  flush();
  return out;
}

/** Drops the oldest entries until the whole Vorgang is at most `max` bytes as JSON. */
export function fitEntries(head: VorgangKurz, eintraege: VorgangEintrag[], max: number = VORGANG_LIMITS.maxBytes): VorgangEintrag[] {
  let list = eintraege.slice(-VORGANG_LIMITS.maxEintraege);
  const base = Buffer.byteLength(JSON.stringify({ ...head, eintraege: [] }));
  const sizes = list.map((e) => Buffer.byteLength(JSON.stringify(e)) + 1);
  let total = base + sizes.reduce((a, s) => a + s, 0);
  let drop = 0;
  while (total > max && drop < list.length) total -= sizes[drop++] ?? 0;
  list = list.slice(drop);
  return list;
}

async function retried<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 5 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw e;
      await wait(20 * 2 ** i);
    }
  }
}

export class VorgangStore {
  /** One change at a time per person (load, change and write must not interleave). */
  private readonly locks = new Map<string, Promise<unknown>>();

  /**
   * `exists`: is the person still on the server? Writing for one who is not (any more) is refused (review 7.2,
   * finding 4: a sync that finishes after the person was deleted must not bring their Vorgänge back).
   */
  constructor(
    private readonly dataDir: string,
    private readonly master: Buffer,
    private readonly now: () => number = Date.now,
    private readonly exists: (userId: string) => boolean = () => true,
    /** 8.2.4: the person's Vorgänge changed (the live channel tells the person's pages; no content). */
    private readonly changed: (userId: string) => void = () => undefined,
  ) {}

  private mustExist(userId: string): void {
    if (!this.exists(userId)) throw new VaultError('Diese Person gibt es nicht (mehr).');
  }

  private locked<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(userId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(userId, tail);
    void tail.then(() => {
      if (this.locks.get(userId) === tail) this.locks.delete(userId);
    });
    return run;
  }

  private dir(userId: string): string {
    if (!USER_ID.test(userId)) throw new VaultError('bad user');
    return join(this.dataDir, 'vorgaenge', userId);
  }

  private aad(userId: string, what: string): Buffer {
    return Buffer.from(`backsaide:vorgaenge:v1:${userId}:${what}`);
  }

  private async readJson(userId: string, name: string, what: string): Promise<unknown> {
    const file = join(this.dir(userId), name);
    let bytes: Buffer;
    try {
      bytes = await retried(() => readFile(file));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    try {
      return JSON.parse(decrypt(this.master, bytes, this.aad(userId, what)).toString('utf8')) as unknown;
    } catch {
      // A damaged file is put aside; the person loses this Vorgang (or the list), never more.
      await rename(file, `${file}.broken-${this.now()}`).catch(() => undefined);
      return null;
    }
  }

  private async writeJson(userId: string, name: string, what: string, value: unknown): Promise<void> {
    const dir = this.dir(userId);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, name);
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, encrypt(this.master, Buffer.from(JSON.stringify(value)), this.aad(userId, what)), { mode: 0o600 });
    await retried(() => rename(tmp, file)).catch(async (e: unknown) => {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    });
  }

  private async index(userId: string): Promise<IndexRec[]> {
    const raw = await this.readJson(userId, 'index.bin', 'index');
    if (!Array.isArray(raw)) return [];
    return (raw as IndexRec[]).filter((r) => r && typeof r.id === 'string' && VORGANG_ID.test(r.id));
  }

  private async entries(userId: string, id: string): Promise<VorgangEintrag[]> {
    const raw = await this.readJson(userId, `v-${id}.bin`, `v:${id}`);
    return Array.isArray(raw) ? (raw as VorgangEintrag[]) : [];
  }

  private static short(r: IndexRec): VorgangKurz {
    return { id: r.id, quelle: r.quelle, titel: r.titel, start: r.start, ende: r.ende, laeuft: r.laeuft, befehle: [...r.befehle], ...(r.herkunft ? { herkunft: r.herkunft } : {}) };
  }

  /** The person's Vorgänge, last changed first (at most 50). */
  list(userId: string): Promise<VorgangKurz[]> {
    return this.locked(userId, async () => (await this.index(userId)).sort((a, b) => b.geaendert - a.geaendert).slice(0, VORGANG_LIMITS.maxVorgaenge).map(VorgangStore.short));
  }

  /** All of the person's Vorgänge with their histories (information under GDPR Art. 15), last changed first. */
  all(userId: string): Promise<Vorgang[]> {
    return this.locked(userId, async () => {
      const out: Vorgang[] = [];
      for (const r of (await this.index(userId)).sort((a, b) => b.geaendert - a.geaendert)) out.push({ ...VorgangStore.short(r), eintraege: await this.entries(userId, r.id) });
      return out;
    });
  }

  /** One Vorgang of the person with its history, or null (also for an id of somebody else). */
  get(userId: string, id: string): Promise<Vorgang | null> {
    if (!VORGANG_ID.test(id)) return Promise.resolve(null);
    return this.locked(userId, async () => {
      const r = (await this.index(userId)).find((x) => x.id === id);
      if (!r) return null;
      return { ...VorgangStore.short(r), eintraege: await this.entries(userId, id) };
    });
  }

  /**
   * A report from the person's browser, key or Claude (REST, MCP): creates a Vorgang, or adds to one of the person's
   * own (new entries at the end, the title replaced, the commands added). It is marked as not running, with the time of
   * the report as its end. A Vorgang the cockpit keeps cannot be written from outside.
   */
  report(userId: string, m: VorgangMeldung): Promise<string> {
    return this.locked(userId, async () => {
      this.mustExist(userId);
      const list = await this.index(userId);
      const id = m.id ?? randomUUID();
      const at = new Date(this.now()).toISOString();
      const old = list.find((x) => x.id === id);
      if (old?.sync) throw new VaultError('Dieser Vorgang wird vom Agenten-Cockpit geführt und kann nicht von außen geändert werden.');
      const befehle = cleanBefehle([...(old?.befehle ?? []), ...(m.befehle ?? [])]);
      // Only the new entries are blacked out (the stored ones already are), each after it is cut to its limit.
      const eintraege = [...(old ? await this.entries(userId, id) : []), ...(m.eintraege ?? []).map(redacted)];
      // Once a Claude connection wrote into a Vorgang, it stays marked as such (its text is a report, not the person's).
      const herkunft: VorgangHerkunft = old?.herkunft === 'mcp' || m.herkunft === 'mcp' ? 'mcp' : (m.herkunft ?? 'browser');
      await this.store(userId, list, { id, quelle: m.quelle, titel: m.titel, start: old?.start ?? eintraege[0]?.zeit ?? at, ende: at, laeuft: false, befehle, herkunft, geaendert: this.now() }, eintraege);
      return id;
    });
  }

  /** The cockpit's view of a Claude session (replaces the history; `laeuft` while a Claude terminal of the person runs). */
  sync(userId: string, id: string, v: { titel: string; start: string; ende: string | null; laeuft: boolean; befehle: string[]; eintraege: VorgangEintrag[] }): Promise<void> {
    if (!VORGANG_ID.test(id)) return Promise.reject(new VaultError('bad id'));
    return this.locked(userId, async () => {
      this.mustExist(userId);
      const list = await this.index(userId);
      const at = new Date(this.now()).toISOString();
      const titel = oneLine(v.titel, VORGANG_LIMITS.maxTitelChars) || 'Cockpit-Sitzung';
      const rec: IndexRec = { id, quelle: 'cockpit', titel, start: isoOr(v.start, at), ende: v.laeuft ? null : isoOr(v.ende, at), laeuft: v.laeuft, befehle: cleanBefehle(v.befehle), herkunft: 'cockpit-protokoll', geaendert: this.now(), sync: true };
      // The whole history is new each time: cut to the size limit first, then blacked out.
      await this.store(userId, list, rec, fitEntries(VorgangStore.short(rec), v.eintraege).map(redacted));
    });
  }

  /** Deletes one Vorgang of the person (also one the cockpit keeps); false when there is none with this id. */
  remove(userId: string, id: string): Promise<boolean> {
    if (!VORGANG_ID.test(id)) return Promise.resolve(false);
    return this.locked(userId, async () => {
      const list = await this.index(userId);
      if (!list.some((x) => x.id === id)) return false;
      await this.writeJson(userId, 'index.bin', 'index', list.filter((x) => x.id !== id));
      await rm(join(this.dir(userId), `v-${id}.bin`), { force: true });
      this.changed(userId);
      return true;
    });
  }

  /** Deletes all Vorgänge of the person; answers their ids. */
  removeAll(userId: string): Promise<string[]> {
    if (!USER_ID.test(userId)) return Promise.resolve([]);
    return this.locked(userId, async () => {
      const ids = (await this.index(userId)).map((r) => r.id);
      await rm(this.dir(userId), { recursive: true, force: true });
      this.changed(userId);
      return ids;
    });
  }

  private async store(userId: string, list: IndexRec[], rec: IndexRec, eintraege: VorgangEintrag[]): Promise<void> {
    rec.titel = schwaerzen(rec.titel);
    rec.befehle = rec.befehle.map(schwaerzen);
    const fitted = fitEntries(VorgangStore.short(rec), eintraege.map((e) => ({ zeit: e.zeit, wer: e.wer, text: cleanText(e.text, VORGANG_LIMITS.maxEintragChars) })));
    await this.writeJson(userId, `v-${rec.id}.bin`, `v:${rec.id}`, fitted);
    let next = [rec, ...list.filter((x) => x.id !== rec.id)].sort((a, b) => b.geaendert - a.geaendert);
    const gone = next.slice(VORGANG_LIMITS.maxVorgaenge).filter((x) => x.id !== rec.id);
    next = next.filter((x) => !gone.includes(x));
    await this.writeJson(userId, 'index.bin', 'index', next);
    await Promise.all(gone.map((g) => rm(join(this.dir(userId), `v-${g.id}.bin`), { force: true })));
    this.changed(userId);
  }

  /** A user was deleted: their Vorgänge go. */
  async dropUser(userId: string): Promise<void> {
    if (!USER_ID.test(userId)) return;
    await this.locked(userId, () => rm(this.dir(userId), { recursive: true, force: true }));
  }
}
