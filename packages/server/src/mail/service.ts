import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { lookup } from 'node:dns/promises';
import { MAIL_PART_BYTES, type MailAccount, type MailServer } from '@backsaide/core';
import type { ImapFlow } from 'imapflow';
import type { Service } from '../service.js';
import { cleanMailHtml } from './html.js';

/**
 * 8.1.0: the module E-Mail on the server. Every request opens its own connection to the person's provider and closes it
 * again: nothing of the mailbox is kept on disk, only the last few opened messages for two minutes in memory (the page
 * reads the text and then the HTML of the same message). The provider's address is resolved here and must be public
 * (no connections into the server's own network through a mailbox entry); the connection then goes to that very address,
 * with the certificate checked against the name.
 */

export class MailError extends Error {
  constructor(
    readonly code: 'auth' | 'unreachable' | 'tls' | 'not_found' | 'too_big' | 'blocked_host' | 'limit' | 'provider',
    message: string,
  ) {
    super(message);
  }
}

export interface MailFolder {
  path: string;
  name: string;
  /** \Inbox, \Sent, \Drafts, \Trash, \Junk, \Archive or ''. */
  special: string;
}

export interface MailListItem {
  uid: number;
  from: string;
  subject: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  size: number;
}

export interface MailAddr {
  name: string;
  address: string;
}

export interface MailMessage {
  uid: number;
  folder: string;
  from: MailAddr[];
  to: MailAddr[];
  cc: MailAddr[];
  replyTo: MailAddr[];
  subject: string;
  date: string;
  text: string;
  hasHtml: boolean;
  /** Pictures from the internet in the HTML (shown only after a click). */
  remoteImages: boolean;
  messageId: string;
  references: string[];
  attachments: { n: number; filename: string; contentType: string; size: number }[];
}

interface Parsed {
  message: MailMessage;
  html: string;
  files: { filename: string; contentType: string; content: Buffer }[];
}

export interface Outgoing {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  /** 8.5.0: files to attach (resolved by the caller from vault attachments or the original mail). */
  attachments?: MailFile[];
}

/** 8.5.0: one attachment of an outgoing mail. Built only here from checked values (never path, href or raw). */
export interface MailFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** 8.5.0: attachments per mail (core, shared with the page). */
export { MAIL_PART_BYTES };
/** 8.5.0: at most this many mails for one message with many attachments. */
export const MAIL_MAX_PARTS = 10;

/** A file name a mail may carry: no control characters, no path, at most 150 characters. */
export function cleanAttachmentName(name: string): string {
  const n = name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim().slice(0, 150);
  return n === '' || n === '.' || n === '..' ? 'Anhang' : n;
}

/** A media type of the form type/subtype; anything else is sent as application/octet-stream. */
export function cleanContentType(t: string): string {
  return /^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,80}$/i.test(t) ? t.toLowerCase() : 'application/octet-stream';
}

/**
 * 8.5.0: an attachment known by its size; its bytes are read only when its mail goes out (a Pi has little memory, and a
 * file that goes as a link is never read at all).
 */
export interface LazyFile {
  filename: string;
  contentType: string;
  size: number;
  load(): Promise<Buffer>;
}

/** The bytes of the attachments, one after the other. */
export async function loadAll(files: LazyFile[]): Promise<MailFile[]> {
  // Second security review 8.5.0 (finding 6): the sizes are known before loading; more than one mail holds is refused.
  if (files.reduce((n, f) => n + f.size, 0) > MAIL_PART_BYTES) throw new MailError('too_big', 'Die Anhänge sind für eine Mail zu groß.');
  const out: MailFile[] = [];
  for (const f of files) out.push({ filename: f.filename, contentType: f.contentType, content: await f.load() });
  return out;
}

/** The sends of a person in the last hour (for the hourly limits). */
const recentOf = (map: Map<string, number[]>, userId: string, now: number): number[] => (map.get(userId) ?? []).filter((t) => now - t < 3_600_000);

const attachBytes = (m: Outgoing): number => (m.attachments ?? []).reduce((n, f) => n + f.content.length, 0);

/**
 * 8.5.0: spreads the attachments over as few mails as possible, each at most `limit` bytes of files (largest first).
 * A single file above the limit cannot go by mail: it is answered in `tooBig` (the caller offers a download link).
 */
export function splitAttachments<T extends { size: number }>(files: T[], limit = MAIL_PART_BYTES): { parts: T[][]; tooBig: T[] } {
  const tooBig = files.filter((f) => f.size > limit);
  const parts: { files: T[]; bytes: number }[] = [];
  for (const f of files.filter((x) => x.size <= limit).sort((x, y) => y.size - x.size)) {
    const fit = parts.find((p) => p.bytes + f.size <= limit);
    if (fit) {
      fit.files.push(f);
      fit.bytes += f.size;
    } else parts.push({ files: [f], bytes: f.size });
  }
  return { parts: parts.map((p) => p.files), tooBig };
}

const PAGE = 50;
/** Larger messages are not opened (a Pi has little memory). */
const MAX_MESSAGE = 25 * 1024 * 1024;
const SEND_PER_HOUR = 30;
/** 8.2.0: mails Claude sends without the person's confirmation, per person and hour. */
const CLAUDE_SEND_PER_HOUR = 10;
/** 8.2.0: mails changed in one call (mark, move, trash). */
export const MAIL_BATCH = 100;
const CACHE_MS = 2 * 60 * 1000;
/** Review M3: the opened mails kept in memory, together at most this many bytes. */
const CACHE_BYTES = 60 * 1024 * 1024;
/** Review M3: inline pictures of one mail embedded into its HTML, together at most this many bytes. */
const INLINE_BYTES = 8 * 1024 * 1024;
/** Review M3: mails opened at the same time per person. */
const OPEN_PER_USER = 2;
/** Gegenkontrolle: connections to mail servers at the same time per person (all kinds). */
const IMAP_PER_USER = 4;
/** Review L1: test sign-ins (adding or changing a mailbox) per person and hour. */
const TESTS_PER_HOUR = 10;
const MAIL_PORTS: ReadonlySet<number> = new Set([993, 143, 465, 587, 25, 2525]);
const TIMEOUT = 20_000;

const SPECIAL_NAMES: Record<string, string> = { '\\Inbox': 'Posteingang', '\\Sent': 'Gesendet', '\\Drafts': 'Entwürfe', '\\Trash': 'Papierkorb', '\\Junk': 'Spam', '\\Archive': 'Archiv' };

/** Addresses a mailbox entry must not lead to: the server's own and private networks. */
const PRIVATE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['192.88.99.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 96], ['64:ff9b:1::', 48], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');

/** Review L2: the server's own addresses (also public ones, e.g. the IPv6 address of a Pi at home). */
function ownAddress(ip: string, list: () => ReturnType<typeof networkInterfaces> = networkInterfaces): boolean {
  const x = ip.toLowerCase();
  let nets: ReturnType<typeof networkInterfaces>;
  try {
    nets = list();
  } catch {
    // 8.1.1: a hardened service may not list interfaces (systemd RestrictAddressFamilies without AF_NETLINK: error 97).
    // The private ranges are still blocked; only this extra check is skipped.
    return false;
  }
  return Object.values(nets).some((l) => (l ?? []).some((n) => n.address.toLowerCase() === x));
}
export { ownAddress as ownAddressForTest };

/** 9.1.1: the eight 16-bit groups of a valid IPv6 address (a dotted IPv4 tail counts as two groups, a zone id is ignored). */
function ipv6Groups(ip: string): number[] {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
    s = `${s.slice(0, dotted.index)}:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? null : tail ? tail.split(':') : [];
  const all = t === null ? h : [...h, ...new Array<string>(8 - h.length - t.length).fill('0'), ...t];
  return all.map((g) => Number.parseInt(g, 16));
}

export function privateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 0) return true;
  if (v === 6) {
    // An IPv4 address inside IPv6 is checked as that IPv4 address: ::ffff:0:0/96 (mapped), ::ffff:0:0:0/96 (translated)
    // and the NAT64 prefix 64:ff9b::/96. 9.1.1: read from the address bits, so the hex form a DNS64 server answers
    // (64:ff9b::5db8:d822 = 93.184.216.34) works too, not only the dotted one.
    const g = ipv6Groups(ip);
    const zero = (from: number, to: number): boolean => g.slice(from, to).every((x) => x === 0);
    const embedded = (zero(0, 5) && g[5] === 0xffff) || (zero(0, 4) && g[4] === 0xffff && g[5] === 0) || (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6));
    if (embedded) return privateAddress(`${(g[6] ?? 0) >> 8}.${(g[6] ?? 0) & 255}.${(g[7] ?? 0) >> 8}.${(g[7] ?? 0) & 255}`);
    // Anything else below ::ffff or in 64:ff9b::/32 is no address of a mail provider: refused, as before.
    const first = g.findIndex((x) => x !== 0);
    if ((first >= 0 && g[first] === 0xffff) || (g[0] === 0x64 && g[1] === 0xff9b)) return true;
  }
  return PRIVATE.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

/** Tests may let the service reach a provider on this machine. */
export interface MailOptions {
  allowLocal?: boolean;
  /** Tests: the test servers listen on random ports. */
  anyPort?: boolean;
  /** Tests: accept the test server's own certificate. */
  trustSelfSigned?: boolean;
  /** Tests: name resolution of their own (the test servers have made-up names). */
  resolve?: (host: string) => Promise<string>;
}

export class MailService {
  private readonly cache = new Map<string, { at: number; parsed: Parsed }>();
  private readonly sent = new Map<string, number[]>();
  private readonly sentByClaude = new Map<string, number[]>();
  private readonly tests = new Map<string, number[]>();
  private readonly opening = new Map<string, number>();
  private readonly connected = new Map<string, number>();

  constructor(
    private readonly service: Service,
    private readonly opts: MailOptions = {},
  ) {}

  private account(userId: string, accountId: string): MailAccount {
    const a = this.service.users.mailAccount(userId, accountId);
    if (!a) throw new MailError('not_found', 'Dieses Postfach gibt es nicht (mehr).');
    if (!a.password) throw new MailError('auth', 'Für dieses Postfach ist kein Passwort hinterlegt.');
    return a;
  }

  /** The provider's public address for a host name (see the class comment). */
  private async resolve(host: string): Promise<string> {
    if (this.opts.resolve) return this.opts.resolve(host);
    let addrs: { address: string }[];
    try {
      addrs = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new MailError('unreachable', `Den Server „${host}“ gibt es nicht. Bitte die Adresse prüfen.`);
    }
    if (!addrs.length) throw new MailError('unreachable', `Den Server „${host}“ gibt es nicht.`);
    if (!this.opts.allowLocal && addrs.some((a) => privateAddress(a.address) || ownAddress(a.address))) throw new MailError('blocked_host', `„${host}“ zeigt ins eigene Netz; das ist für Postfächer gesperrt.`);
    return addrs[0]!.address;
  }

  /** Review L2: only the usual mail ports (no scanning of other services through a mailbox entry). */
  private port(p: number): void {
    if (!this.opts.anyPort && !MAIL_PORTS.has(p)) throw new MailError('blocked_host', `Port ${p} ist für Postfächer nicht vorgesehen (erlaubt: 993 und 143 für den Posteingang, 465, 587, 25 und 2525 für den Postausgang).`);
  }

  private tls(host: string): Record<string, unknown> {
    return { servername: host, minVersion: 'TLSv1.2', rejectUnauthorized: !this.opts.trustSelfSigned };
  }

  private async imap(a: MailAccount): Promise<ImapFlow> {
    const { ImapFlow } = await import('imapflow');
    this.port(a.imap.port);
    const ip = await this.resolve(a.imap.host);
    const client = new ImapFlow({
      host: ip,
      port: a.imap.port,
      secure: a.imap.security === 'tls',
      doSTARTTLS: a.imap.security === 'starttls' ? true : undefined,
      servername: a.imap.host,
      auth: { user: a.user, pass: a.password ?? '' },
      tls: this.tls(a.imap.host),
      // Review M3: a server that announces more than this for one block is cut off (default would be 1 GB).
      maxLiteralSize: MAX_MESSAGE + 1024 * 1024,
      // Gegenkontrolle: also one line and one whole answer are bounded (defaults 1 GB and 2 GB).
      maxLineLength: 1024 * 1024,
      maxResponseSize: MAX_MESSAGE + 2 * 1024 * 1024,
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: TIMEOUT,
      greetingTimeout: TIMEOUT,
      socketTimeout: 60_000,
    } as ConstructorParameters<typeof ImapFlow>[0]);
    client.on('error', () => undefined);
    try {
      await client.connect();
    } catch (e) {
      client.close();
      throw mailError(e);
    }
    return client;
  }

  /** Runs fn on an open connection and always closes it. */
  private async withImap<T>(a: MailAccount, userId: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const busy = this.connected.get(userId) ?? 0;
    if (busy >= IMAP_PER_USER) throw new MailError('limit', 'Es laufen gerade schon mehrere Abrufe. Bitte einen Moment warten.');
    this.connected.set(userId, busy + 1);
    try {
      const c = await this.imap(a);
      try {
        return await fn(c);
      } catch (e) {
        throw mailError(e);
      } finally {
        await c.logout().catch(() => c.close());
      }
    } finally {
      const left = (this.connected.get(userId) ?? 1) - 1;
      if (left > 0) this.connected.set(userId, left);
      else this.connected.delete(userId);
    }
  }

  private async smtp(a: MailAccount): Promise<import('nodemailer').Transporter> {
    const nodemailer = (await import('nodemailer')).default;
    this.port(a.smtp.port);
    const ip = await this.resolve(a.smtp.host);
    return nodemailer.createTransport({
      host: ip,
      port: a.smtp.port,
      secure: a.smtp.security === 'tls',
      requireTLS: a.smtp.security === 'starttls',
      auth: { user: a.user, pass: a.password ?? '' },
      tls: this.tls(a.smtp.host),
      name: 'backsaide',
      // 8.5.0: no file or URL access, also not through a message option.
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: TIMEOUT,
      greetingTimeout: TIMEOUT,
      socketTimeout: 60_000,
    } as import('nodemailer').TransportOptions);
  }

  /** Before saving a mailbox: can we sign in to both servers? At most TESTS_PER_HOUR per person (review L1). */
  async test(userId: string, a: MailAccount): Promise<void> {
    const now = Date.now();
    const recent = (this.tests.get(userId) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= TESTS_PER_HOUR) throw new MailError('limit', `Höchstens ${TESTS_PER_HOUR} Anmeldeproben je Stunde. Bitte etwas später noch einmal.`);
    recent.push(now);
    this.tests.set(userId, recent);
    await this.withImap(a, userId, async (c) => {
      await c.list();
    });
    const t = await this.smtp(a);
    try {
      await t.verify();
    } catch (e) {
      throw mailError(e, 'smtp');
    } finally {
      t.close();
    }
  }

  async folders(userId: string, accountId: string): Promise<MailFolder[]> {
    return this.withImap(this.account(userId, accountId), userId, async (c) => {
      const list = await c.list();
      return list
        .filter((f) => !(f.flags instanceof Set && f.flags.has('\\Noselect')))
        .map((f) => ({ path: f.path, name: (f.specialUse && SPECIAL_NAMES[f.specialUse]) || f.name, special: f.specialUse ?? (f.path.toUpperCase() === 'INBOX' ? '\\Inbox' : '') }))
        .sort((x, y) => rank(x.special) - rank(y.special) || x.name.localeCompare(y.name, 'de'));
    });
  }

  /** Newest first, PAGE per page; with a query only the matches (subject, sender or text). */
  async list(userId: string, accountId: string, folder: string, page = 0, query = ''): Promise<{ items: MailListItem[]; total: number }> {
    return this.withImap(this.account(userId, accountId), userId, async (c) => {
      const lock = await c.getMailboxLock(folder, { readOnly: true });
      try {
        let uids: number[];
        if (query) {
          const found = await c.search({ or: [{ subject: query }, { from: query }, { body: query }] }, { uid: true });
          uids = (found || []).sort((x, y) => y - x);
        } else {
          const all = await c.search({ all: true }, { uid: true });
          uids = (all || []).sort((x, y) => y - x);
        }
        const slice = uids.slice(page * PAGE, page * PAGE + PAGE);
        const items: MailListItem[] = [];
        if (slice.length) {
          for await (const m of c.fetch(slice.join(','), { uid: true, envelope: true, flags: true, size: true, internalDate: true }, { uid: true })) {
            const f = m.envelope?.from?.[0];
            items.push({
              uid: m.uid,
              from: f ? (f.name || f.address || '') : '',
              subject: m.envelope?.subject ?? '',
              date: dateOf(m.envelope?.date ?? m.internalDate),
              seen: m.flags?.has('\\Seen') ?? false,
              flagged: m.flags?.has('\\Flagged') ?? false,
              size: m.size ?? 0,
            });
          }
        }
        items.sort((x, y) => y.uid - x.uid);
        return { items, total: uids.length };
      } finally {
        lock.release();
      }
    });
  }

  private async parsed(userId: string, accountId: string, folder: string, uid: number): Promise<Parsed> {
    // Review L3: the mailbox must still exist before anything comes from memory.
    const a = this.account(userId, accountId);
    const key = `${userId}\u0000${accountId}\u0000${folder}\u0000${uid}`;
    const now = Date.now();
    for (const [k, v] of this.cache) if (now - v.at > CACHE_MS) this.cache.delete(k);
    const hit = this.cache.get(key);
    if (hit) return hit.parsed;
    const busy = this.opening.get(userId) ?? 0;
    if (busy >= OPEN_PER_USER) throw new MailError('limit', 'Es werden gerade schon Mails geöffnet. Bitte einen Moment warten.');
    this.opening.set(userId, busy + 1);
    try {
      return await this.fetchParsed(userId, a, key, now, folder, uid);
    } finally {
      const left = (this.opening.get(userId) ?? 1) - 1;
      if (left > 0) this.opening.set(userId, left);
      else this.opening.delete(userId);
    }
  }

  private async fetchParsed(userId: string, a: MailAccount, key: string, now: number, folder: string, uid: number): Promise<Parsed> {
    const source = await this.withImap(a, userId, async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        const head = await c.fetchOne(String(uid), { uid: true, size: true }, { uid: true });
        if (!head) throw new MailError('not_found', 'Diese Mail gibt es nicht mehr.');
        if ((head.size ?? 0) > MAX_MESSAGE) throw new MailError('too_big', 'Diese Mail ist größer als 25 MB und wird hier nicht geöffnet.');
        const m = await c.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
        if (!m || !m.source) throw new MailError('not_found', 'Diese Mail gibt es nicht mehr.');
        if (m.source.length > MAX_MESSAGE) throw new MailError('too_big', 'Diese Mail ist größer als 25 MB und wird hier nicht geöffnet.');
        await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch(() => undefined);
        return m.source;
      } finally {
        lock.release();
      }
    });
    const p = await parseMail(source, folder, uid);
    this.cache.set(key, { at: now, parsed: p });
    const bytes = (x: Parsed): number => x.html.length + x.message.text.length + x.files.reduce((n, f) => n + f.content.length, 0);
    let total = 0;
    for (const v of this.cache.values()) total += bytes(v.parsed);
    while (this.cache.size > 1 && (this.cache.size > 5 || total > CACHE_BYTES)) {
      const first = this.cache.keys().next().value as string;
      total -= bytes(this.cache.get(first)!.parsed);
      this.cache.delete(first);
    }
    return p;
  }

  /** Opens a message (and marks it read). */
  async read(userId: string, accountId: string, folder: string, uid: number): Promise<MailMessage> {
    return (await this.parsed(userId, accountId, folder, uid)).message;
  }

  /** The cleaned HTML of a message (empty: it has none). */
  async html(userId: string, accountId: string, folder: string, uid: number): Promise<string> {
    return (await this.parsed(userId, accountId, folder, uid)).html;
  }

  async attachment(userId: string, accountId: string, folder: string, uid: number, n: number): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const f = (await this.parsed(userId, accountId, folder, uid)).files[n];
    if (!f) throw new MailError('not_found', 'Diesen Anhang gibt es nicht.');
    return f;
  }

  async setSeen(userId: string, accountId: string, folder: string, uid: number, seen: boolean): Promise<void> {
    await this.setFlags(userId, accountId, folder, [uid], { seen });
  }

  /** 8.2.0: read/unread and flagged for one or more mails of a folder. */
  async setFlags(userId: string, accountId: string, folder: string, uids: number[], f: { seen?: boolean; flagged?: boolean }): Promise<void> {
    const set = uidSet(uids);
    await this.withImap(this.account(userId, accountId), userId, async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        for (const [flag, on] of [['\\Seen', f.seen], ['\\Flagged', f.flagged]] as const) {
          if (on === true) await c.messageFlagsAdd(set, [flag], { uid: true });
          else if (on === false) await c.messageFlagsRemove(set, [flag], { uid: true });
        }
      } finally {
        lock.release();
      }
    });
  }

  /**
   * Into the trash folder; already in the trash (or there is none): deleted for good (the person's click).
   */
  async trash(userId: string, accountId: string, folder: string, uid: number): Promise<void> {
    await this.toTrash(userId, accountId, folder, [uid], false);
  }

  /** 8.2.0 (Claude, review M2): only ever moves into the trash folder, several at once; never deletes for good. */
  async moveToTrash(userId: string, accountId: string, folder: string, uids: number[]): Promise<void> {
    await this.toTrash(userId, accountId, folder, uids, true);
  }

  private async toTrash(userId: string, accountId: string, folder: string, uids: number[], onlyMove: boolean): Promise<void> {
    const set = uidSet(uids);
    await this.withImap(this.account(userId, accountId), userId, async (c) => {
      const trash = (await c.list()).find((f) => f.specialUse === '\\Trash')?.path;
      if (onlyMove && !trash) throw new MailError('not_found', 'Dieses Postfach hat keinen Papierkorb; endgültig löschen kann nur die Person selbst.');
      if (onlyMove && trash === folder) throw new MailError('not_found', 'Die Mails liegen schon im Papierkorb; endgültig löschen kann nur die Person selbst.');
      if (onlyMove) needsRealMove(c);
      const lock = await c.getMailboxLock(folder);
      try {
        if (trash && trash !== folder) await c.messageMove(set, trash, { uid: true });
        else await c.messageDelete(set, { uid: true });
      } finally {
        lock.release();
      }
    });
    this.forget(userId, accountId);
  }

  /** 8.2.0: moves mails into another existing folder of the same mailbox. */
  async move(userId: string, accountId: string, folder: string, uids: number[], to: string): Promise<void> {
    const set = uidSet(uids);
    await this.withImap(this.account(userId, accountId), userId, async (c) => {
      const target = (await c.list()).find((f) => f.path === to && !(f.flags instanceof Set && f.flags.has('\\Noselect')));
      if (!target) throw new MailError('not_found', `Den Zielordner „${to}“ gibt es nicht.`);
      if (target.path === folder) return;
      needsRealMove(c);
      const lock = await c.getMailboxLock(folder);
      try {
        await c.messageMove(set, target.path, { uid: true });
      } finally {
        lock.release();
      }
    });
    this.forget(userId, accountId);
  }

  /** Drops what is kept in memory for a mailbox (also when it is changed or removed, review L3). */
  forget(userId: string, accountId: string): void {
    for (const k of this.cache.keys()) if (k.startsWith(`${userId}\u0000${accountId}\u0000`)) this.cache.delete(k);
  }

  private async compose(a: MailAccount, m: Outgoing): Promise<Buffer> {
    const MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
    return new MailComposer({
      from: a.sender ? { name: a.sender, address: a.address } : a.address,
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      subject: m.subject,
      text: m.text,
      ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}),
      ...(m.references?.length ? { references: m.references } : {}),
      // 8.5.0: only bytes from here; nodemailer must never read a file or fetch an address on the server's behalf.
      ...(m.attachments?.length ? { attachments: m.attachments.map((f) => ({ filename: cleanAttachmentName(f.filename), content: f.content, contentType: cleanContentType(f.contentType) })) } : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
    }).compile().build();
  }

  /** Keeps a draft in the provider's drafts folder. */
  async saveDraft(userId: string, accountId: string, m: Outgoing): Promise<string> {
    const a = this.account(userId, accountId);
    if (attachBytes(m) > MAIL_PART_BYTES) throw new MailError('too_big', `Ein Entwurf kann höchstens ${MAIL_PART_BYTES / 1024 / 1024} MB Anhänge haben. Größeres beim Senden aufteilen lassen.`);
    const raw = await this.compose(a, m);
    return this.withImap(a, userId, async (c) => {
      const drafts = (await c.list()).find((f) => f.specialUse === '\\Drafts')?.path ?? 'Drafts';
      await c.append(drafts, raw, ['\\Draft', '\\Seen']);
      return drafts;
    });
  }

  /**
   * 8.5.0: sends a message whose attachments may be too large for one mail: spread over several mails ("Teil 1 von 3"),
   * every file whole. The hourly limits must hold for all parts before the first one goes. A single file above
   * MAIL_PART_BYTES is refused here (the caller turns it into a download link first). Answers how many mails went.
   */
  async sendParts(userId: string, accountId: string, m: Outgoing, files: LazyFile[], byClaude = false): Promise<number> {
    const { parts, tooBig } = splitAttachments(files);
    if (tooBig.length) throw new MailError('too_big', `Zu groß für eine Mail: ${tooBig.map((f) => cleanAttachmentName(f.filename)).join(', ')}.`);
    if (parts.length <= 1) {
      await this.send(userId, accountId, { ...m, attachments: await loadAll(parts[0] ?? []) }, byClaude);
      return 1;
    }
    if (parts.length > MAIL_MAX_PARTS) throw new MailError('too_big', `Das wären ${parts.length} Mails; höchstens ${MAIL_MAX_PARTS}. Bitte weniger Anhänge auf einmal senden.`);
    const now = Date.now();
    const used = recentOf(this.sent, userId, now).length;
    if (used + parts.length > SEND_PER_HOUR) throw new MailError('limit', `Das wären ${parts.length} Mails; in dieser Stunde sind nur noch ${Math.max(0, SEND_PER_HOUR - used)} möglich. Bitte später noch einmal.`);
    const usedByClaude = recentOf(this.sentByClaude, userId, now).length;
    if (byClaude && usedByClaude + parts.length > CLAUDE_SEND_PER_HOUR) throw new MailError('limit', `Das wären ${parts.length} Mails; Claude darf in dieser Stunde ohne Bestätigung nur noch ${Math.max(0, CLAUDE_SEND_PER_HOUR - usedByClaude)} senden.`);
    const n = parts.length;
    for (let i = 0; i < n; i++) {
      const part = parts[i] ?? [];
      const names = part.map((f) => cleanAttachmentName(f.filename)).join(', ');
      const text = i === 0 ? `${m.text}\n\n(Die Anhänge kommen wegen ihrer Größe in ${n} Mails. Diese ist Teil 1 von ${n}: ${names}.)` : `Teil ${i + 1} von ${n} zur Mail „${m.subject}“.\nAnhänge in dieser Mail: ${names}.`;
      // Only this part's bytes are in memory; they go with the part.
      await this.send(userId, accountId, { ...m, subject: `${m.subject} (Teil ${i + 1} von ${n})`.trim(), text, attachments: await loadAll(part) }, byClaude);
    }
    return n;
  }

  /**
   * Sends and files it under "Gesendet". On the person's click in the interface, or (8.2.0) by Claude where the person
   * switched on sending without confirmation for this mailbox (`byClaude`: an own, lower limit).
   */
  async send(userId: string, accountId: string, m: Outgoing, byClaude = false): Promise<void> {
    const a = this.account(userId, accountId);
    if (attachBytes(m) > MAIL_PART_BYTES) throw new MailError('too_big', 'Die Anhänge sind für eine Mail zu groß.');
    const now = Date.now();
    const recent = recentOf(this.sent, userId, now);
    if (recent.length >= SEND_PER_HOUR) throw new MailError('limit', `Höchstens ${SEND_PER_HOUR} Mails je Stunde. Bitte etwas später noch einmal.`);
    const mine = recentOf(this.sentByClaude, userId, now);
    if (byClaude && mine.length >= CLAUDE_SEND_PER_HOUR) throw new MailError('limit', `Claude sendet höchstens ${CLAUDE_SEND_PER_HOUR} Mails je Stunde ohne Bestätigung. Weitere bitte mit mail_senden zur Freigabe vorbereiten lassen.`);
    // Review M2: the place is taken before anything is awaited, so parallel requests cannot pass the limit together.
    recent.push(now);
    this.sent.set(userId, recent);
    if (byClaude) {
      mine.push(now);
      this.sentByClaude.set(userId, mine);
    }
    let raw: Buffer;
    try {
      raw = await this.compose(a, m);
      const t = await this.smtp(a);
      try {
        await t.sendMail({ envelope: { from: a.address, to: [...m.to, ...m.cc, ...m.bcc] }, raw });
      } catch (e) {
        throw mailError(e, 'smtp');
      } finally {
        t.close();
      }
    } catch (e) {
      const i = recent.indexOf(now);
      if (i >= 0) recent.splice(i, 1);
      const j = byClaude ? mine.indexOf(now) : -1;
      if (j >= 0) mine.splice(j, 1);
      throw e;
    }
    // Gmail files sent mail itself; elsewhere a copy goes to the sent folder (a failure there does not undo the send).
    if (a.imap.host !== 'imap.gmail.com') {
      await this.withImap(a, userId, async (c) => {
        const sent = (await c.list()).find((f) => f.specialUse === '\\Sent')?.path;
        if (sent) await c.append(sent, raw, ['\\Seen']);
      }).catch(() => undefined);
    }
  }
}

/**
 * 8.2.0 counter-check L1: without MOVE or UIDPLUS, imapflow moves by COPY + \Deleted + a plain EXPUNGE, which would
 * also delete for good what another mail program only marked as deleted. Claude's moves need a real move.
 */
function needsRealMove(c: ImapFlow): void {
  if (!c.capabilities.has('MOVE') && !c.capabilities.has('UIDPLUS')) throw new MailError('provider', 'Dieser Mail-Server kann Mails nicht sicher verschieben (kein MOVE/UIDPLUS); bitte in backsAIde selbst verschieben.');
}

/** 8.2.0: a checked uid set for IMAP ("4,7,9"), 1 to MAIL_BATCH mails. */
function uidSet(uids: number[]): string {
  if (!uids.length || uids.length > MAIL_BATCH || !uids.every((u) => Number.isInteger(u) && u >= 1 && u <= 4294967295)) throw new MailError('not_found', `Bitte 1 bis ${MAIL_BATCH} gültige Mail-Nummern (uid) angeben.`);
  return [...new Set(uids)].join(',');
}

function rank(special: string): number {
  return ['\\Inbox', '\\Drafts', '\\Sent', '\\Archive', '\\Junk', '\\Trash'].indexOf(special) + 1 || 9;
}

function dateOf(d: Date | string | undefined): string {
  if (!d) return '';
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? '' : x.toISOString();
}

type AddrObj = { value?: { name?: string; address?: string }[] } | { value?: { name?: string; address?: string }[] }[] | undefined;

function addrs(a: AddrObj): MailAddr[] {
  const list = Array.isArray(a) ? a.flatMap((x) => x.value ?? []) : (a?.value ?? []);
  return list.filter((x) => x.address).map((x) => ({ name: x.name ?? '', address: x.address ?? '' }));
}

export async function parseMail(source: Buffer, folder: string, uid: number): Promise<Parsed> {
  const { simpleParser } = await import('mailparser');
  const m = await simpleParser(source, { skipImageLinks: true, skipTextLinks: true });
  const inline = new Map<string, string>();
  const files: Parsed['files'] = [];
  let inlineBytes = 0;
  for (const att of m.attachments) {
    if (att.contentId && att.contentType.startsWith('image/') && att.size <= 2 * 1024 * 1024 && (inlineBytes += att.size) <= INLINE_BYTES) inline.set(att.contentId.replace(/^<|>$/g, ''), `data:${att.contentType};base64,${att.content.toString('base64')}`);
    if (att.contentDisposition === 'inline' && att.contentId && att.contentType.startsWith('image/')) continue;
    files.push({ filename: att.filename || `anhang-${files.length + 1}`, contentType: att.contentType || 'application/octet-stream', content: att.content });
  }
  const cleaned = typeof m.html === 'string' && m.html ? cleanMailHtml(m.html, inline) : { html: '', remoteImages: false };
  const refs = Array.isArray(m.references) ? m.references : m.references ? [m.references] : [];
  return {
    html: cleaned.html,
    files,
    message: {
      uid,
      folder,
      from: addrs(m.from as AddrObj),
      to: addrs(m.to as AddrObj),
      cc: addrs(m.cc as AddrObj),
      replyTo: addrs(m.replyTo as AddrObj),
      subject: m.subject ?? '',
      date: dateOf(m.date),
      text: m.text ?? '',
      hasHtml: cleaned.html !== '',
      remoteImages: cleaned.remoteImages,
      messageId: m.messageId ?? '',
      references: refs,
      attachments: files.map((f, n) => ({ n, filename: f.filename, contentType: f.contentType, size: f.content.length })),
    },
  };
}

/** The provider's error in plain German (the page shows it as it is). */
export function mailError(e: unknown, side: 'imap' | 'smtp' = 'imap'): MailError {
  if (e instanceof MailError) return e;
  const x = e as { authenticationFailed?: boolean; code?: string; responseCode?: number; message?: string; serverResponseCode?: string };
  const msg = String(x?.message ?? '');
  const where = side === 'smtp' ? 'Postausgang (SMTP)' : 'Posteingang (IMAP)';
  if (x?.authenticationFailed || x?.code === 'EAUTH' || x?.serverResponseCode === 'AUTHENTICATIONFAILED' || /auth|login|credential|password/i.test(msg) && /fail|invalid|denied|incorrect/i.test(msg)) {
    return new MailError('auth', `${where}: Anmeldung abgelehnt. Bitte Benutzername und Passwort prüfen (AOL: App-Passwort; GMX und WEB.DE: IMAP-Zugriff in den Einstellungen erlauben).`);
  }
  if (/certificate|self.signed|tls|ssl|handshake/i.test(msg) || /(^ERR_TLS)|CERT/.test(x?.code ?? '')) return new MailError('tls', `${where}: Die verschlüsselte Verbindung kam nicht zustande (Port und Verschlüsselung prüfen).`);
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'ECONNECTION', 'ESOCKET', 'NoConnection'].includes(x?.code ?? '') || /timeout|timed out/i.test(msg)) {
    return new MailError('unreachable', `${where}: Der Server antwortet nicht (Adresse und Port prüfen).`);
  }
  if (/mailbox.*(doesn't|does not|not) exist|nonexistent|unknown mailbox/i.test(msg)) return new MailError('not_found', 'Diesen Ordner gibt es nicht (mehr).');
  return new MailError('provider', `${where}: Der Anbieter meldet einen Fehler${msg ? `: ${msg.slice(0, 200)}` : ''}.`);
}

/** One service per server (created on first use, so the mail libraries load only then). */
const services = new WeakMap<Service, MailService>();
export function mailService(service: Service, opts?: MailOptions): MailService {
  let s = services.get(service);
  if (!s) {
    s = new MailService(service, opts);
    services.set(service, s);
  }
  return s;
}

export type { MailServer };
