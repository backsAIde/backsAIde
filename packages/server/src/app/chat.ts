import type { Service } from '../service.js';
import type { ChatMessage, ChatSystem } from '../storage/chat.js';
import { CHAT_DAYS_MAX, CHAT_DAYS_MIN, chatDaysOf, type Principal } from './vaults.js';

/**
 * Vault chat and presence (7.5, "Tresor-Chat"). One chat per shared vault; personal vaults have none. Whoever sees the
 * vault (every member, readers too: the chat changes no note) reads and writes in it; whoever loses the vault loses
 * the chat at the same moment, open event streams included. No private chats, no Claude: Claude keys and reserve keys
 * never get here (routes `noClaude`, reserve keys reach no vault route), and the check below refuses a Claude principal
 * once more.
 *
 * Presence: who is in the vault right now and which notes they have open. It is not sent by the page: the server knows
 * it from the connections it already has, the vault's event stream (in the vault) and the live connections of open
 * notes (6.2). A note's path is shown only to a viewer who may read that note, otherwise just "a note". A person who
 * switched their presence off (6.3) does not appear. Presence lives in memory only.
 *
 * Realtime: the event stream of the vault (`GET /v3/vaults/<v>/events`) carries two more named events, `chat` and
 * `presence`, that only say "something changed"; the page then asks the REST routes, which check the rights. The
 * Android app has no event stream and asks the same routes in short intervals.
 */

export const CHAT_MAX_CHARS = 2000;
/** Messages per person and second (refill) and in a burst, over all vaults. */
export const CHAT_RATE = { perSecond: 1 / 3, burst: 10 };
/** Most messages one answer carries (the newest). */
export const CHAT_PAGE = 300;

export class ChatError extends Error {
  constructor(readonly code: 'not_found' | 'forbidden' | 'empty' | 'too_long' | 'rate' | 'invalid' | 'unavailable') {
    super(code);
  }
}

export interface ChatView {
  id: string;
  seq: number;
  at: string;
  from: string;
  name: string;
  text: string;
  mine: boolean;
  sys?: ChatSystem;
}

export interface PresenceView {
  userId: string;
  name: string;
  /** Paths of the open notes the viewer may read. */
  notes: string[];
  /** The person has at least one note open the viewer may not read ("a note"). */
  elsewhere: boolean;
}

/** An open event stream of a vault (browser): carries the signals and counts as presence. */
export interface LiveStream {
  readonly principal: Principal;
  readonly vaultId: string;
  send(event: 'chat' | 'presence', data: string): void;
  end(): void;
}

/** Text as a message keeps it: line breaks as \n, no control or direction characters, at most three empty lines. */
export function cleanChatText(raw: unknown): string {
  if (typeof raw !== 'string') throw new ChatError('invalid');
  // Counted before cleaning too, so a huge text costs nothing more.
  if (raw.length > CHAT_MAX_CHARS * 4) throw new ChatError('too_long');
  const s = raw
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')
    // Control characters and the bidirectional overrides (a sender could turn text around, "Trojan Source").
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  if (s === '') throw new ChatError('empty');
  if ([...s].length > CHAT_MAX_CHARS) throw new ChatError('too_long');
  return s;
}

const DAY = 86_400_000;

export class ChatService {
  /** Clock (tests move it). */
  now: () => number = Date.now;
  private readonly streams = new Map<string, Set<LiveStream>>();
  private readonly rate = new Map<string, { tokens: number; at: number }>();
  private readonly pendingPresence = new Map<string, NodeJS.Timeout>();
  private readonly offDirectory: () => void;

  constructor(private readonly service: Service) {
    // Members, rights, users and the presence switch change: streams that lost the vault end at once, and the others
    // ask again (what they may see may have changed).
    this.offDirectory = service.vaults.directory.onChange(() => {
      for (const v of [...this.streams.keys()]) {
        this.check(v);
        this.presenceChanged(v);
      }
    });
  }

  /** May the caller use the chat of this vault? Shared vault, seen by the person, never Claude. */
  allowed(p: Principal, vaultId: string): boolean {
    const v = this.service.vaults;
    const rec = v.vault(vaultId);
    return rec !== null && rec.kind === 'shared' && !p.claude && this.service.users.user(p.userId) !== null && v.sees(p, vaultId);
  }

  private logOf(p: Principal, vaultId: string) {
    if (!this.allowed(p, vaultId)) throw new ChatError('not_found');
    const log = this.service.vaults.chat(vaultId);
    // 7.5.1: a shared vault without its chat: the file is of a newer version (rollback), see VaultService.openChat.
    if (!log) throw new ChatError(this.service.vaults.vault(vaultId)?.kind === 'shared' ? 'unavailable' : 'not_found');
    return log;
  }

  private days(vaultId: string): number {
    const rec = this.service.vaults.vault(vaultId);
    return rec ? chatDaysOf(rec) : CHAT_DAYS_MIN;
  }

  /** Messages still within the retention (the hourly round deletes the others; until then they are not shown). */
  private live(vaultId: string, all: readonly ChatMessage[]): ChatMessage[] {
    const limit = this.now() - this.days(vaultId) * DAY;
    return all.filter((m) => m.at >= limit);
  }

  private view(p: Principal, m: ChatMessage): ChatView {
    return {
      id: m.id,
      seq: m.seq,
      at: new Date(m.at).toISOString(),
      from: m.from,
      name: (this.service.users.user(m.from)?.name ?? m.name).slice(0, 80),
      text: m.text,
      mine: m.from === p.userId,
      ...(m.sys ? { sys: m.sys } : {}),
    };
  }

  /** May the person set the retention: an owner of the vault, or a server admin who is a member of it. */
  maySetRetention(p: Principal, vaultId: string): boolean {
    if (!this.allowed(p, vaultId)) return false;
    return this.service.vaults.can(p, vaultId, '', 'admin') || this.service.users.user(p.userId)?.role === 'admin';
  }

  /** 7.5.1: may the person remove other people's messages (moderation): the same people who set the retention. */
  mayModerate(p: Principal, vaultId: string): boolean {
    return this.maySetRetention(p, vaultId);
  }

  list(p: Principal, vaultId: string, after = 0): { messages: ChatView[]; lastSeq: number; unread: number; retentionDays: number; maySetRetention: boolean; mayModerate: boolean; maxChars: number } {
    const log = this.logOf(p, vaultId);
    const live = this.live(vaultId, log.all);
    const newer = live.filter((m) => m.seq > after);
    return {
      messages: newer.slice(-CHAT_PAGE).map((m) => this.view(p, m)),
      lastSeq: log.lastSeq,
      unread: this.unreadIn(p, vaultId, live),
      retentionDays: this.days(vaultId),
      maySetRetention: this.maySetRetention(p, vaultId),
      mayModerate: this.mayModerate(p, vaultId),
      maxChars: CHAT_MAX_CHARS,
    };
  }

  private unreadIn(p: Principal, vaultId: string, live: readonly ChatMessage[]): number {
    const seen = this.service.vaults.chat(vaultId)?.readOf(p.userId) ?? 0;
    return live.filter((m) => m.seq > seen && m.from !== p.userId).length;
  }

  private take(userId: string): boolean {
    const now = this.now();
    const b = this.rate.get(userId) ?? { tokens: CHAT_RATE.burst, at: now };
    b.tokens = Math.min(CHAT_RATE.burst, b.tokens + ((now - b.at) / 1000) * CHAT_RATE.perSecond);
    b.at = now;
    if (this.rate.size > 1000) for (const [k, v] of this.rate) if (now - v.at > 3_600_000) this.rate.delete(k);
    this.rate.set(userId, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  async post(p: Principal, vaultId: string, raw: unknown): Promise<ChatView> {
    const log = this.logOf(p, vaultId);
    const text = cleanChatText(raw);
    if (!this.take(p.userId)) throw new ChatError('rate');
    const name = this.service.users.user(p.userId)?.name ?? '?';
    const m = await log.add({ at: this.now(), from: p.userId, name, text });
    // The sender has read what they wrote.
    await log.markRead(p.userId, m.seq);
    this.signal(vaultId, 'chat', m.seq);
    return this.view(p, m);
  }

  /**
   * The sender deletes their own message. 7.5.1: an owner of the vault (or a server admin who is a member) may remove
   * anybody's message (moderation): it becomes the notice "Nachricht entfernt" without content. Notices stay.
   */
  async remove(p: Principal, vaultId: string, id: string): Promise<void> {
    const log = this.logOf(p, vaultId);
    const m = log.all.find((x) => x.id === id);
    if (!m) throw new ChatError('not_found');
    if (m.sys) throw new ChatError('forbidden');
    if (m.from === p.userId) await log.remove(id);
    else if (this.mayModerate(p, vaultId)) await log.redact(id, { from: p.userId, name: this.service.users.user(p.userId)?.name ?? '?' });
    else throw new ChatError('forbidden');
    this.signal(vaultId, 'chat', log.lastSeq);
  }

  async markRead(p: Principal, vaultId: string, seq: unknown): Promise<number> {
    const log = this.logOf(p, vaultId);
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) throw new ChatError('invalid');
    await log.markRead(p.userId, seq);
    return this.unreadIn(p, vaultId, this.live(vaultId, log.all));
  }

  async setRetention(p: Principal, vaultId: string, days: unknown): Promise<number> {
    const log = this.logOf(p, vaultId);
    if (!this.maySetRetention(p, vaultId)) throw new ChatError('forbidden');
    if (typeof days !== 'number' || !Number.isInteger(days) || days < CHAT_DAYS_MIN || days > CHAT_DAYS_MAX) throw new ChatError('invalid');
    if (days !== this.days(vaultId)) {
      await this.service.vaults.setChatDays(vaultId, days);
      await log.add({ at: this.now(), from: p.userId, name: this.service.users.user(p.userId)?.name ?? '?', text: '', sys: { kind: 'retention', days } });
      await log.purge(this.now(), days);
      this.signal(vaultId, 'chat', log.lastSeq);
    }
    return days;
  }

  /** Deletes expired messages in every shared vault (at the start and every hour). */
  async purgeAll(): Promise<number> {
    let gone = 0;
    for (const rec of this.service.vaults.dir.vaults) {
      if (rec.kind !== 'shared') continue;
      let log;
      try {
        log = this.service.vaults.chat(rec.id);
      } catch {
        continue;
      }
      const n = (await log?.purge(this.now(), chatDaysOf(rec)).catch(() => 0)) ?? 0;
      if (n > 0) this.signal(rec.id, 'chat', log?.lastSeq ?? 0);
      gone += n;
    }
    return gone;
  }

  // ---- presence ----

  presence(p: Principal, vaultId: string): PresenceView[] {
    if (!this.allowed(p, vaultId)) throw new ChatError('not_found');
    const s = this.service;
    const people = new Map<string, Set<string>>();
    const add = (userId: string, noteId: string | null): void => {
      if (userId === p.userId) return;
      const u = s.users.user(userId);
      // Presence switched off (6.3), or the person no longer sees the vault: not shown.
      if (!u || u.presence === false || !s.vaults.sees({ userId, keyId: '', claude: false }, vaultId)) return;
      const set = people.get(userId) ?? new Set<string>();
      if (noteId) set.add(noteId);
      people.set(userId, set);
    };
    for (const st of this.streams.get(vaultId) ?? []) add(st.principal.userId, null);
    for (const c of s.collabIfRunning?.peopleIn(vaultId) ?? []) add(c.userId, c.noteId);
    const store = s.vaults.store(vaultId);
    const out: PresenceView[] = [];
    for (const [userId, ids] of people) {
      const notes: string[] = [];
      let elsewhere = false;
      for (const id of ids) {
        const n = store.getById(id);
        if (n && !n.deleted && s.vaults.can(p, vaultId, n.path, 'read', n.id)) notes.push(n.path);
        else elsewhere = true;
      }
      out.push({ userId, name: (s.users.user(userId)?.name ?? '?').slice(0, 80), notes: notes.sort(), elsewhere });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Registers an event stream of a vault; returns the function that removes it. */
  attach(st: LiveStream): () => void {
    const set = this.streams.get(st.vaultId) ?? new Set<LiveStream>();
    set.add(st);
    this.streams.set(st.vaultId, set);
    this.presenceChanged(st.vaultId);
    return () => {
      if (!set.delete(st)) return;
      if (set.size === 0) this.streams.delete(st.vaultId);
      this.presenceChanged(st.vaultId);
    };
  }

  /** Open streams of a vault (tests). */
  streamsOf(vaultId: string): number {
    return this.streams.get(vaultId)?.size ?? 0;
  }

  /** Someone came, went or opened another note: the streams of the vault are told (folded within 100 ms). */
  presenceChanged(vaultId: string): void {
    if (this.pendingPresence.has(vaultId) || !this.streams.has(vaultId)) return;
    const t = setTimeout(() => {
      this.pendingPresence.delete(vaultId);
      this.signal(vaultId, 'presence', 0);
    }, 100);
    t.unref();
    this.pendingPresence.set(vaultId, t);
  }

  /** Ends the streams of a vault whose person no longer may use its chat. */
  private check(vaultId: string): void {
    const set = this.streams.get(vaultId);
    if (!set) return;
    for (const st of [...set]) {
      let ok = false;
      try {
        ok = this.allowed(st.principal, vaultId);
      } catch {
        ok = false;
      }
      if (!ok) {
        set.delete(st);
        st.end();
      }
    }
    if (set.size === 0) this.streams.delete(vaultId);
  }

  private signal(vaultId: string, event: 'chat' | 'presence', seq: number): void {
    this.check(vaultId);
    for (const st of this.streams.get(vaultId) ?? []) st.send(event, JSON.stringify(event === 'chat' ? { seq } : {}));
  }

  close(): void {
    this.offDirectory();
    for (const t of this.pendingPresence.values()) clearTimeout(t);
    this.pendingPresence.clear();
    for (const set of this.streams.values()) for (const st of set) st.end();
    this.streams.clear();
  }
}
