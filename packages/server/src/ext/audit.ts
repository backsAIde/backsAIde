import { appendFile, mkdir, open, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { decrypt, encrypt } from '../crypto/envelope.js';

/**
 * The admin's log of the extension system (6.9), in two parts (review 6.9c, R69C-1: refusals that anybody can cause
 * pushed security entries out of one shared ring):
 *
 * - **Security log** (`ext/security.log`): switching on and off, restricted mode, admin releases, rights confirmations,
 *   terminal sessions, program runs, secret changes, Claude's use of secrets. Append-only, one encrypted line per
 *   entry, never shortened by the server. When it grows past `SECURITY_ALERT_BYTES` the admin view says so (the admin
 *   decides; nothing is evicted).
 * - **Refusals and drops** (`ext/audit.bin`, a ring of `MAX_OTHER`): refused terminal opens and runs, dropped events,
 *   sandbox limits. Counted per person, extension, vault, kind and reason per minute (one entry with a counter), and at
 *   most `MAX_KEYS_PER_MINUTE` such entries per person and minute; beyond that one `audit.suppressed` counter.
 */

export interface AuditEntry {
  at: string;
  user: string;
  ext: string;
  vault: string;
  what: string;
  detail: string;
  /** Refusals and drops: how often in this minute. */
  count?: number;
}

const SECURITY = new Set(['enabled', 'disabled', 'restricted', 'approval', 'terminal.start', 'terminal.end', 'run.start', 'run.end', 'run.stopped', 'secret.set', 'secret.deleted', 'claude-secrets', 'terminal.reattach', 'agent.key', 'terminal.orphan', 'terminal.file', 'session.auto-signout', 'session.auto-signout.policy', 'session.auto-signout.refused']);

/** Is this kind of entry kept for good (security log)? */
export const isSecurityEntry = (what: string): boolean => SECURITY.has(what);

export const SECURITY_ALERT_BYTES = 64 * 1024 * 1024;
/** Security entries the server keeps in memory for the admin view (the file holds all). */
const SECURITY_TAIL = 5000;
/** Bytes read from the end of the security log at start (enough for the tail above). */
const READ_TAIL_BYTES = 4 * 1024 * 1024;
export const MAX_OTHER = 2000;
export const MAX_KEYS_PER_MINUTE = 20;

export class SecurityLog {
  private tail: AuditEntry[] = [];
  private bytes = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly file: string, private readonly master: Buffer) {}

  private aad(): Buffer {
    return Buffer.from('backsaide:ext:v1:security-log');
  }

  /** Reads the end of the file (the newest entries); lines that do not decrypt are skipped. */
  async load(): Promise<void> {
    let fh;
    try {
      fh = await open(this.file, 'r');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw e;
    }
    try {
      const size = (await fh.stat()).size;
      this.bytes = size;
      const from = Math.max(0, size - READ_TAIL_BYTES);
      const buf = Buffer.alloc(size - from);
      await fh.read(buf, 0, buf.length, from);
      const lines = buf.toString('utf8').split('\n');
      if (from > 0) lines.shift();
      for (const line of lines) {
        if (line === '') continue;
        try {
          this.tail.push(JSON.parse(decrypt(this.master, Buffer.from(line, 'base64'), this.aad()).toString('utf8')) as AuditEntry);
        } catch {
          /* a torn last line after a crash */
        }
      }
      this.tail = this.tail.slice(-SECURITY_TAIL);
    } finally {
      await fh.close();
    }
  }

  /** Appends one entry (memory at once, file in order). */
  append(e: AuditEntry): Promise<void> {
    this.tail.push(e);
    if (this.tail.length > SECURITY_TAIL) this.tail = this.tail.slice(-SECURITY_TAIL);
    const line = `${encrypt(this.master, Buffer.from(JSON.stringify(e)), this.aad()).toString('base64')}\n`;
    this.bytes += line.length;
    this.queue = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      await appendFile(this.file, line, { mode: 0o600 });
    }).catch(() => undefined);
    return this.queue;
  }

  entries(): readonly AuditEntry[] {
    return this.tail;
  }

  info(): { bytes: number; alert: boolean } {
    return { bytes: this.bytes, alert: this.bytes > SECURITY_ALERT_BYTES };
  }

  /** The real size on disk (tests). */
  async size(): Promise<number> {
    await this.queue;
    return (await stat(this.file).catch(() => ({ size: 0 }))).size;
  }
}

/** Refusals and drops: one counter per person, extension, vault, kind and reason per minute; a limit per person. */
export class RefusalLog {
  private entries_: AuditEntry[] = [];
  private readonly current = new Map<string, AuditEntry>();
  private readonly perUser = new Map<string, { minute: number; keys: number }>();

  constructor(initial: AuditEntry[]) {
    this.entries_ = initial.slice(-MAX_OTHER);
  }

  /** Counts the entry into the counter of its minute. */
  add(e: Omit<AuditEntry, 'at' | 'count'>, now = Date.now()): void {
    const minute = Math.floor(now / 60_000);
    if (this.bump(e, minute, false)) return;
    const u = this.perUser.get(e.user);
    const keys = u && u.minute === minute ? u.keys + 1 : 1;
    this.perUser.set(e.user, { minute, keys });
    // Too many different refusals from one person in one minute: one counter for the rest.
    if (keys > MAX_KEYS_PER_MINUTE) this.bump({ user: e.user, ext: '', vault: '', what: 'audit.suppressed', detail: 'too many refusals' }, minute, true);
    else this.bump(e, minute, true);
  }

  /** Raises the counter of this minute; with `create` it starts one. False when there was none and none was made. */
  private bump(e: Omit<AuditEntry, 'at' | 'count'>, minute: number, create: boolean): boolean {
    const at = new Date(minute * 60_000).toISOString();
    const key = `${minute}\u0000${e.user}\u0000${e.ext}\u0000${e.vault}\u0000${e.what}\u0000${e.detail}`;
    const hit = this.current.get(key);
    if (hit) {
      hit.count = (hit.count ?? 1) + 1;
      return true;
    }
    if (!create) return false;
    // Counters of earlier minutes are final.
    for (const [k, v] of this.current) if (v.at !== at) this.current.delete(k);
    const entry: AuditEntry = { at, ...e, count: 1 };
    this.current.set(key, entry);
    this.entries_.push(entry);
    if (this.entries_.length > MAX_OTHER) this.entries_ = this.entries_.slice(-MAX_OTHER);
    return true;
  }

  entries(): readonly AuditEntry[] {
    return this.entries_;
  }
}
