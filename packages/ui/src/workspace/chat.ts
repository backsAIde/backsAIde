import { ApiError, api } from '../api.js';
import { inApp } from '../native.js';
import { splitWiki } from '../wikilink.js';
import { onVaultSignal } from './source.js';

/**
 * 7.5: the chat and the presence of a shared vault, as the page holds them. Everything comes from the server and stays
 * in memory (never in browser storage). In the browser the vault's event stream says when to ask again; the Android app
 * has no event stream and asks in short intervals. A slow round runs in the browser too, in case a signal was missed.
 */

export interface ChatMsg {
  id: string;
  seq: number;
  at: string;
  from: string;
  name: string;
  text: string;
  mine: boolean;
  sys?: { kind: 'retention'; days: number } | { kind: 'removed' };
}

export interface ChatPerson {
  userId: string;
  name: string;
  notes: string[];
  elsewhere: boolean;
}

interface ChatList {
  messages: ChatMsg[];
  lastSeq: number;
  unread: number;
  retentionDays: number;
  maySetRetention: boolean;
  /** 7.5.1: may remove other people's messages (moderation). */
  mayModerate?: boolean;
  maxChars: number;
}

/** A part of a message: text, or a `[[link]]` to a note the viewer can open (null: shown as plain text). */
export type ChatPart = { kind: 'text'; text: string } | { kind: 'link'; text: string; path: string };

/**
 * Splits a message into text and internal links. A `[[Note]]` becomes a link only when it resolves to a note the
 * viewer has (the page only ever holds notes the person may read); otherwise it stays plain text, so a message does not
 * tell whether a hidden note exists. Web addresses are never made into links.
 */
export function chatParts(text: string, resolve: (target: string) => string | null): ChatPart[] {
  const out: ChatPart[] = [];
  const push = (t: string): void => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.kind === 'text') last.text += t;
    else out.push({ kind: 'text', text: t });
  };
  const re = /\[\[([^\[\]\n]{1,300})\]\]/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    push(text.slice(at, i));
    const inner = m[1] ?? '';
    const { target, display } = splitWiki(inner);
    const path = target ? resolve(target) : null;
    if (path) out.push({ kind: 'link', text: (display ?? target).trim() || target, path });
    else push(m[0]);
    at = i + m[0].length;
  }
  push(text.slice(at));
  return out;
}

const POLL_APP_OPEN_MS = 4000;
const POLL_APP_MS = 20_000;
const POLL_WEB_MS = 60_000;

export class ChatModel {
  messages: ChatMsg[] = [];
  people: ChatPerson[] = [];
  unread = 0;
  lastSeq = 0;
  retentionDays = 30;
  maySetRetention = false;
  mayModerate = false;
  maxChars = 2000;
  loaded = false;
  /** The chat is gone for this person (lost the vault): the pane says so and stops asking. */
  gone = false;
  /** The chat tab is on screen: new messages count as read. */
  private shown = false;
  private readonly subs = new Set<() => void>();
  private stop: (() => void)[] = [];
  private busy = false;
  private again = false;
  private timer = 0;
  private readonly base: string;

  constructor(readonly vaultId: string) {
    this.base = `/v3/vaults/${vaultId}`;
  }

  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private emit(): void {
    for (const fn of this.subs) fn();
  }

  start(): void {
    this.stop.push(onVaultSignal(this.vaultId, (s) => void (s === 'chat' ? this.refresh() : this.refreshPresence()).catch(() => undefined)));
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void this.refresh().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVisible);
    this.stop.push(() => document.removeEventListener('visibilitychange', onVisible));
    this.schedule();
    void this.refresh().catch(() => undefined);
    void this.refreshPresence().catch(() => undefined);
  }

  close(): void {
    for (const f of this.stop) f();
    this.stop = [];
    window.clearTimeout(this.timer);
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (this.gone) return;
    const ms = inApp() ? (this.shown ? POLL_APP_OPEN_MS : POLL_APP_MS) : POLL_WEB_MS;
    this.timer = window.setTimeout(() => {
      if (document.visibilityState !== 'hidden') {
        void this.refresh().catch(() => undefined);
        void this.refreshPresence().catch(() => undefined);
      }
      this.schedule();
    }, ms);
  }

  /** The chat tab came on screen or went away. */
  setShown(on: boolean): void {
    if (this.shown === on) return;
    this.shown = on;
    this.schedule();
    if (on) void this.markRead();
  }

  async refresh(): Promise<void> {
    if (this.gone) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        let r: ChatList;
        try {
          r = await api<ChatList>('GET', `${this.base}/chat`);
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) this.lose();
          throw e;
        }
        this.messages = r.messages;
        this.lastSeq = r.lastSeq;
        this.unread = r.unread;
        this.retentionDays = r.retentionDays;
        this.maySetRetention = r.maySetRetention;
        this.mayModerate = r.mayModerate === true;
        this.maxChars = r.maxChars;
        this.loaded = true;
      } while (this.again);
    } finally {
      this.busy = false;
    }
    this.emit();
    if (this.shown && this.unread > 0 && document.visibilityState !== 'hidden') await this.markRead();
  }

  async refreshPresence(): Promise<void> {
    if (this.gone) return;
    const r = await api<{ people: ChatPerson[] }>('GET', `${this.base}/presence`);
    this.people = r.people;
    this.emit();
  }

  private lose(): void {
    this.gone = true;
    this.messages = [];
    this.people = [];
    this.unread = 0;
    window.clearTimeout(this.timer);
    this.emit();
  }

  private async markRead(): Promise<void> {
    if (this.lastSeq <= 0 || this.unread === 0) return;
    const r = await api<{ unread: number }>('POST', `${this.base}/chat/read`, { seq: this.lastSeq }).catch(() => null);
    if (r) {
      this.unread = r.unread;
      this.emit();
    }
  }

  async send(text: string): Promise<void> {
    await api('POST', `${this.base}/chat`, { text });
    await this.refresh();
  }

  async remove(id: string): Promise<void> {
    await api('DELETE', `${this.base}/chat/${id}`);
    await this.refresh();
  }

  async setRetention(days: number): Promise<void> {
    await api('PUT', `${this.base}/chat/settings`, { days });
    await this.refresh();
  }
}
