import { PermissionSet, RPC_LIMITS, methodSpec, type Manifest } from '@backsaide/core';
import { api } from '../api.js';
import { BRAND_EXTENSION, parseAgentBrand, setAgentBrand } from '../app/agent-brand.js';
import { agentSpeak } from '../app/agent-voice.js';
import { t } from '../i18n.js';
import { ExtFrame } from './frame.js';
import { DECORATION_STYLES, type CompletionItem, type Decoration, type FromFrame, type RequestKind, type Role, type TextChange } from './protocol.js';
import { ACTIVITY_EVENT } from '../session-end.js';
import { sanitizeExtHtml } from './sanitize.js';
import { TermLink, type TermEnd } from './terminal.js';

/**
 * The extension host of the page (6.9), one per open vault. It loads the extensions that run for this person here
 * (`/ext/contributions`), starts one hidden background frame per extension and the visible frames of views and code
 * blocks, and answers their calls: page methods itself (status, notices, opening notes, the active note, terminal
 * sessions), all others through the server's `/rpc`, where the rights are decided again. Every call is first checked
 * against the rights the server gave (`perms`); unknown methods, calls of a frame that is gone, and calls over the
 * limits are refused here.
 */

export interface Contribution {
  manifest: Manifest;
  perms: string[];
}

export interface HostDeps {
  vaultId: string;
  say(text: string): void;
  openNote(path: string): void;
  /** The note the person works on, with its text, or null. */
  active(): { path: string; text: string; selection: { from: number; to: number } } | null;
  applyChanges(path: string, changes: TextChange[]): boolean;
  reveal(line: number): void;
  theme(): 'light' | 'dark';
  /** 7.1: asks the person before a terminal link to another host opens (the page's own dialog). */
  confirmLink?(url: string): void;
}

interface Running {
  c: Contribution;
  perms: PermissionSet;
  bg: ExtFrame | null;
  registered: { command: Set<string>; codeBlock: Set<string>; postProcess: boolean; decorate: boolean; complete: boolean; baseView: Set<string> };
  status: string;
  calls: { minute: number; n: number; open: number };
}

const TIMEOUT_MS = 10_000;

/** 7.1: a link from the terminal widget, or null: https only, no user name or password in it, at most 4096 characters. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.username === '' && u.password === '' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Review 7.1 (finding 2): a terminal link may show other text than where it leads (any program output or extension can
 * write one). Only Claude's and Anthropic's own sign-in hosts open at once; every other link is confirmed by the page
 * itself, outside the sandbox, with the real host name.
 */
export function linkNeedsConfirm(url: string): boolean {
  const host = new URL(url).hostname;
  return !['claude.ai', 'claude.com', 'anthropic.com'].some((d) => host === d || host.endsWith(`.${d}`));
}

export class ExtHost {
  private readonly running = new Map<string, Running>();
  private readonly frames = new Set<{ frame: ExtFrame; extId: string; role: Role; view?: string; block?: { lang: string; source: string; path: string }; data?: unknown }>();
  private readonly requests = new Map<number, { frame: ExtFrame; resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private readonly terms = new Map<string, { link: TermLink; extId: string; frame: ExtFrame }>();
  /** 7.2: the image a frame's runtime just handed over (dropped or pasted), until the worker names its session. */
  private readonly files = new WeakMap<ExtFrame, { file: Blob; name: string; at: number }>();
  private readonly listeners = new Set<() => void>();
  private nextReq = 1;
  private box: HTMLElement | null = null;
  private lastActive = '';
  version = 0;

  constructor(private readonly d: HostDeps) {}

  async load(): Promise<void> {
    let list: Contribution[] = [];
    try {
      list = (await api<{ extensions: Contribution[] }>('GET', `/v3/vaults/${this.d.vaultId}/ext/contributions`)).extensions;
      // 8.4.0: the cockpit is off here, so its agent mark next to the logo goes too.
      if (!list.some((c) => c.manifest.id === BRAND_EXTENSION)) setAgentBrand(null);
    } catch {
      list = [];
    }
    this.destroy();
    for (const c of list) {
      const r: Running = { c, perms: PermissionSet.parse(c.perms), bg: null, registered: { command: new Set(), codeBlock: new Set(), postProcess: false, decorate: false, complete: false, baseView: new Set() }, status: '', calls: { minute: 0, n: 0, open: 0 } };
      this.running.set(c.manifest.id, r);
      if (c.manifest.entries.ui) r.bg = this.frame(c.manifest.id, 'background');
    }
    this.changed();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private container(): HTMLElement {
    if (this.box && this.box.isConnected) return this.box;
    const b = document.createElement('div');
    b.className = 'ext-frames';
    b.setAttribute('aria-hidden', 'true');
    document.body.appendChild(b);
    this.box = b;
    return b;
  }

  /** Starts a frame; a background frame lives in a hidden box, others are put where the caller says. */
  frame(extId: string, role: Role, view?: string, block?: { lang: string; source: string; path: string }, parent?: HTMLElement, data?: unknown): ExtFrame | null {
    const r = this.running.get(extId);
    const ui = r?.c.manifest.entries.ui;
    if (!r || !ui) return null;
    const entry = { frame: null as unknown as ExtFrame, extId, role, ...(view !== undefined ? { view } : {}), ...(block ? { block } : {}), ...(data !== undefined ? { data } : {}) };
    const f = new ExtFrame({ extId, script: ui, ...(r.c.manifest.entries.style ? { style: r.c.manifest.entries.style } : {}), title: `${r.c.manifest.name}${view ? ` – ${view}` : ''}`, hidden: role === 'background', onMessage: (m) => this.onFrame(entry, m) }, this.d.theme());
    entry.frame = f;
    this.frames.add(entry);
    (parent ?? this.container()).appendChild(f.el);
    return f;
  }

  /** A link ended: tell its frame why (program ended, taken by another window, gone) and forget it. */
  private ended(link: TermLink, frame: ExtFrame, e: TermEnd): void {
    frame.send({ type: 'event', name: 'terminal.exit', payload: { id: link.id, code: e.kind === 'exit' ? e.code : null, reason: e.kind } });
    if (this.terms.get(link.id)?.link === link) this.terms.delete(link.id);
  }

  dropFrame(f: ExtFrame): void {
    for (const e of this.frames) if (e.frame === f) this.frames.delete(e);
    // 7.1: closing a view lets go of its terminal sessions; they keep running for the person (Agenten-Cockpit) and
    // end on the server after 30 minutes nobody came back. Ending one is the extension's "close".
    for (const [id, t] of this.terms) {
      if (t.frame === f) {
        t.link.detach();
        this.terms.delete(id);
      }
    }
    f.destroy();
  }

  destroy(): void {
    for (const t of this.terms.values()) t.link.detach();
    this.terms.clear();
    for (const e of this.frames) e.frame.destroy();
    this.frames.clear();
    this.running.clear();
    for (const r of this.requests.values()) clearTimeout(r.timer);
    this.requests.clear();
  }

  private onFrame(entry: { frame: ExtFrame; extId: string; role: Role; view?: string; block?: { lang: string; source: string; path: string }; data?: unknown }, m: FromFrame): void {
    const r = this.running.get(entry.extId);
    if (!r || !this.frames.has(entry)) return;
    if (m.type === 'ready') {
      entry.frame.send({ type: 'init', ext: { id: r.c.manifest.id, name: r.c.manifest.name, version: r.c.manifest.version }, perms: r.perms.strings(), role: entry.role, ...(entry.view ? { view: entry.view } : {}), ...(entry.block ? { block: entry.block } : {}), settings: {}, theme: this.d.theme() });
      const a = this.activeFor(r);
      entry.frame.send({ type: 'event', name: 'active', payload: a });
      if (entry.data !== undefined) entry.frame.send({ type: 'event', name: 'baseView', payload: entry.data });
      return;
    }
    if (m.type === 'register') {
      // Only the background frame registers, and only what the manifest declares.
      if (entry.role !== 'background' || typeof m.name !== 'string') return;
      const ct = r.c.manifest.contributes;
      if (m.what === 'command' && ct.commands.some((x) => x.id === m.name)) r.registered.command.add(m.name);
      if (m.what === 'codeBlock' && ct.codeBlocks.includes(m.name)) r.registered.codeBlock.add(m.name);
      if (m.what === 'postProcess' && ct.postProcess) r.registered.postProcess = true;
      if (m.what === 'decorate' && ct.decorations) r.registered.decorate = true;
      if (m.what === 'complete' && ct.completions) r.registered.complete = true;
      if (m.what === 'baseView' && ct.baseViews.some((x) => x.id === m.name)) r.registered.baseView.add(m.name);
      this.changed();
      return;
    }
    if (m.type === 'response') {
      const p = this.requests.get(m.id);
      // Only the frame that was asked may answer (review 6.9, R69-10: another extension answered by guessing ids).
      if (!p || p.frame !== entry.frame) return;
      this.requests.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error('extension error'));
      return;
    }
    if (m.type === 'height') {
      if (entry.role !== 'background' && typeof m.px === 'number') entry.frame.el.style.height = `${Math.max(40, Math.min(4000, m.px))}px`;
      return;
    }
    if (m.type === 'activity') {
      // 7.1: input in a visible frame counts for the idle sign-out (App listens for this event).
      if (entry.role !== 'background') window.dispatchEvent(new Event(ACTIVITY_EVENT));
      return;
    }
    if (m.type === 'file') {
      // 7.2: kept for a minute for the worker's `terminal.file` (only one at a time, only a visible frame with a terminal).
      if (entry.role !== 'background' && m.file instanceof Blob && m.file.size > 0 && m.file.size <= 10 * 1024 * 1024 && r.perms.has('process:terminal')) {
        this.files.set(entry.frame, { file: m.file, name: typeof m.name === 'string' ? m.name.slice(0, 200) : '', at: Date.now() });
      }
      return;
    }
    if (m.type === 'link') {
      // 7.1: only https, in a new tab without a way back to this page. The click in the frame is the user activation;
      // without one the browser blocks the window.
      const u = safeHttpsUrl(m.url);
      if (!u) return;
      if (!linkNeedsConfirm(u)) window.open(u, '_blank', 'noopener,noreferrer');
      else if (this.d.confirmLink) this.d.confirmLink(u);
      else this.d.say(t('Link nicht geöffnet (Ziel: {h}). Links zu anderen Seiten öffnen sich nur im Hauptfenster, nach einer Rückfrage.', { h: new URL(u).hostname }));
      return;
    }
    if (m.type === 'rpc') void this.rpc(r, entry.frame, m.id, m.method, m.args);
  }

  /** The active note as this extension may see it. */
  private activeFor(r: Running): { path: string | null; text?: string } {
    const a = this.d.active();
    if (!a || !r.perms.canRead(a.path)) return { path: null };
    return { path: a.path, text: a.text };
  }

  /** Tells the frames that the active note changed (debounced by the caller). */
  setActive(): void {
    const a = this.d.active();
    const key = a ? `${a.path}\u0000${a.text.length}\u0000${a.text.slice(0, 64)}` : '';
    if (key === this.lastActive) return;
    this.lastActive = key;
    for (const e of this.frames) {
      const r = this.running.get(e.extId);
      if (r) e.frame.send({ type: 'event', name: 'active', payload: this.activeFor(r) });
    }
  }

  private async rpc(r: Running, frame: ExtFrame, id: number, method: string, args: unknown): Promise<void> {
    const reply = (ok: boolean, value: unknown): void => frame.send({ type: 'reply', id, ok, value });
    const spec = methodSpec(method);
    if (!spec) return reply(false, 'unknown method');
    const minute = Math.floor(Date.now() / 60_000);
    if (r.calls.minute !== minute) r.calls = { minute, n: 0, open: r.calls.open };
    if (++r.calls.n > RPC_LIMITS.perMinute || r.calls.open >= RPC_LIMITS.concurrent) return reply(false, 'too many calls');
    const need = spec.need;
    const a = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
    const path = typeof a.path === 'string' ? a.path : '';
    const ok =
      need.right === 'none' || need.right === 'server' || need.right === 'net'
        ? true
        : need.right === 'notes:read'
        ? need.path ? r.perms.canRead(path) : r.perms.readsAny()
        : need.right === 'notes:write'
        ? need.path ? r.perms.canWrite(path) : false
        : r.perms.has(need.right);
    if (!ok) return reply(false, 'denied');
    r.calls.open++;
    try {
      if (spec.side === 'server') {
        const res = await api<{ result: unknown }>('POST', `/v3/vaults/${this.d.vaultId}/ext/${r.c.manifest.id}/rpc`, { method, args: args ?? null });
        reply(true, res.result);
        return;
      }
      reply(true, await this.pageMethod(r, frame, method, a));
    } catch (e) {
      const code = e instanceof Error ? e.message : 'error';
      reply(false, /^[a-z_]{1,40}$/.test(code) ? code : 'refused');
    } finally {
      r.calls.open--;
    }
  }

  private async pageMethod(r: Running, frame: ExtFrame, method: string, a: Record<string, unknown>): Promise<unknown> {
    const s = (k: string, max = 2000): string => {
      const v = a[k];
      if (typeof v !== 'string' || v.length > max) throw new Error('bad_request');
      return v;
    };
    switch (method) {
      case 'ui.status':
        if (!r.c.manifest.contributes.statusBar) throw new Error('denied');
        r.status = s('text', 120).replace(/[\u0000-\u001f]/g, ' ');
        this.changed();
        return true;
      case 'ui.notice':
        this.d.say(`${r.c.manifest.name}: ${s('text', 300)}`);
        return true;
      case 'ui.brand': {
        // 8.4.0: only the built-in Agenten-Cockpit, only the fixed values; the app draws the mark itself.
        if (r.c.manifest.id !== BRAND_EXTENSION) throw new Error('denied');
        const kind = parseAgentBrand(a.kind);
        if (kind === undefined) throw new Error('bad_request');
        setAgentBrand(kind);
        return true;
      }
      case 'ui.speak': {
        // 8.4.1: a J/A chat surface reads its answers aloud with the device's voice; only the built-in Agenten-Cockpit (J/A).
        if (r.c.manifest.id !== BRAND_EXTENSION) throw new Error('denied');
        const text = a.text ?? null;
        if (text !== null && (typeof text !== 'string' || text.length > 20_000)) throw new Error('bad_request');
        agentSpeak(text, this.d.say);
        return true;
      }
      case 'ui.window': {
        // 7.1: one of the extension's own views in its own browser window (second screen). Only declared views, only
        // the app's own address; the window signs in with the same browser session.
        const view = s('view', 40);
        if (!r.c.manifest.contributes.views.some((v) => v.id === view)) throw new Error('not_found');
        const url = `./?fenster=${encodeURIComponent(r.c.manifest.id)}/${encodeURIComponent(view)}&tresor=${encodeURIComponent(this.d.vaultId)}`;
        const w = window.open(url, `bsa-${r.c.manifest.id}-${view}`, 'popup,width=1100,height=780');
        if (!w) throw new Error('popup_blocked');
        return true;
      }
      case 'ui.openNote':
        this.d.openNote(s('path', 1000));
        return true;
      case 'editor.reveal': {
        const line = a.line;
        if (typeof line !== 'number' || !Number.isInteger(line) || line < 0) throw new Error('bad_request');
        this.d.reveal(line);
        return true;
      }
      case 'editor.active':
        return this.activeFor(r);
      case 'terminal.open': {
        if (this.terms.size >= 6) throw new Error('too_many_sessions');
        if (!r.perms.has('process:terminal')) throw new Error('denied');
        const program = typeof a.program === 'string' ? a.program : null;
        if (program !== null && !r.perms.run(program)) throw new Error('denied');
        const cols = typeof a.cols === 'number' ? a.cols : 80;
        const rows = typeof a.rows === 'number' ? a.rows : 24;
        // 7.1: a tab title and one of the person's own agents (Claude Code only; the server checks it exists).
        const title = typeof a.title === 'string' ? a.title.slice(0, 60) : null;
        const agent = typeof a.agent === 'string' && a.agent !== '' ? a.agent : null;
        if (agent !== null && (program !== 'claude' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(agent))) throw new Error('bad_request');
        // 7.6.0: Claude in one of the person's project folders (the server checks it again).
        const project = typeof a.project === 'string' && a.project !== '' ? a.project : null;
        if (project !== null && (program !== 'claude' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(project))) throw new Error('bad_project');
        // 7.7.0: Claude also in the Claude app (Remote Control); a flag only, the server makes the name from the title.
        const app = a.app === true && program === 'claude';
        // 8.4.0: Claude as a chat session (stream-json lines; not in the Claude app), optionally resuming a session.
        const chat = a.chat === true;
        if (chat && (program !== 'claude' || app)) throw new Error('bad_request');
        const resume = typeof a.resume === 'string' && a.resume !== '' ? a.resume : null;
        if (resume !== null && (!chat || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(resume))) throw new Error('bad_request');
        let link: TermLink | null = null;
        link = await TermLink.open(this.d.vaultId, r.c.manifest.id, { program, cols, rows, title, agent, project, app, chat, resume },(d) => frame.send({ type: 'event', name: 'terminal.data', payload: { id: link?.id ?? '', data: d } }), (e) => {
          if (link) this.ended(link, frame, e);
        });
        this.terms.set(link.id, { link, extId: r.c.manifest.id, frame });
        return link.id;
      }
      case 'terminal.projects': {
        if (!r.perms.has('process:terminal') || !r.perms.run('claude')) throw new Error('denied');
        return TermLink.projects(this.d.vaultId, r.c.manifest.id);
      }
      case 'terminal.list': {
        if (!r.perms.has('process:terminal')) throw new Error('denied');
        return (await TermLink.list(this.d.vaultId, r.c.manifest.id)).map((x) => ({ id: x.id, program: x.program, title: x.title, since: x.since, attached: x.attached, chat: x.chat === true, ...(typeof x.machine === 'string' ? { machine: x.machine, skipped: Array.isArray(x.skipped) ? x.skipped.filter((n) => typeof n === 'string') : [] } : {}) }));
      }
      case 'terminal.machine': {
        // 8.7.0: which of the person's computers new sessions try first (the server checks it is the person's own).
        if (!r.perms.has('process:terminal') || !r.perms.run('claude')) throw new Error('denied');
        const id = a.id === null ? null : s('id', 16);
        if (id !== null && !/^[0-9a-f]{16}$/.test(id)) throw new Error('bad_request');
        await TermLink.machine(this.d.vaultId, r.c.manifest.id, id);
        return true;
      }
      case 'terminal.attach': {
        // 7.1: a running session of this person and this extension again (after a reload, or from a second window).
        if (!r.perms.has('process:terminal')) throw new Error('denied');
        const id = s('id', 64);
        if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('bad_request');
        const mine = this.terms.get(id);
        if (mine && mine.frame === frame) return id;
        // Only sessions of this extension: the server lists those of this person, extension and vault.
        const info = (await TermLink.list(this.d.vaultId, r.c.manifest.id)).find((x) => x.id === id);
        if (!info) throw new Error('not_found');
        if (this.terms.size >= 6) throw new Error('too_many_sessions');
        if (mine) mine.link.detach();
        let link: TermLink | null = null;
        link = TermLink.attach(id, (d) => frame.send({ type: 'event', name: 'terminal.data', payload: { id, data: d } }), (e) => {
          if (link) this.ended(link, frame, e);
        }, info.program);
        this.terms.set(id, { link, extId: r.c.manifest.id, frame });
        return id;
      }
      case 'terminal.write':
      case 'terminal.resize':
      case 'terminal.close':
      case 'terminal.detach':
      case 'terminal.rename': {
        const t = this.terms.get(s('id', 64));
        // A frame reaches only the sessions it opened or attached itself.
        if (!t || t.frame !== frame || t.extId !== r.c.manifest.id) throw new Error('not_found');
        if (method === 'terminal.write') t.link.write(s('data', 64 * 1024));
        else if (method === 'terminal.resize') t.link.resize(Number(a.cols) || 80, Number(a.rows) || 24);
        else if (method === 'terminal.rename') await t.link.rename(s('title', 60));
        else {
          if (method === 'terminal.close') t.link.close();
          else t.link.detach();
          this.terms.delete(t.link.id);
        }
        return true;
      }
      case 'terminal.file': {
        // 7.2: the image the person just dropped or pasted into this frame goes to one of the frame's own sessions; the
        // server checks owner, kind and size again and answers the file's path.
        const t = this.terms.get(s('id', 64));
        if (!t || t.frame !== frame || t.extId !== r.c.manifest.id) throw new Error('not_found');
        const f = this.files.get(frame);
        this.files.delete(frame);
        if (!f || Date.now() - f.at > 60_000) throw new Error('no_file');
        return TermLink.putFile(this.d.vaultId, r.c.manifest.id, t.link.id, f.file, f.name);
      }
      default:
        throw new Error('denied');
    }
  }

  /** Asks an extension's background frame something (command, render, …). */
  request<T>(extId: string, kind: RequestKind, name: string, payload: unknown): Promise<T> {
    const r = this.running.get(extId);
    if (!r?.bg) return Promise.reject(new Error('not running'));
    const id = this.nextReq++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.requests.delete(id);
        reject(new Error('timeout'));
      }, TIMEOUT_MS);
      const bg = r.bg;
      if (!bg) return reject(new Error('not running'));
      this.requests.set(id, { frame: bg, resolve: (v) => resolve(v as T), reject, timer });
      bg.send({ type: 'request', id, kind, name, payload });
    });
  }

  // ---- what the page shows ----

  list(): { id: string; name: string; manifest: Manifest; perms: PermissionSet; status: string }[] {
    return [...this.running.values()].map((r) => ({ id: r.c.manifest.id, name: r.c.manifest.name, manifest: r.c.manifest, perms: r.perms, status: r.status }));
  }

  statuses(): { id: string; text: string }[] {
    return [...this.running.values()].filter((r) => r.status).map((r) => ({ id: r.c.manifest.id, text: r.status }));
  }

  views(location: 'tab' | 'sidebar'): { extId: string; id: string; title: string }[] {
    const out: { extId: string; id: string; title: string }[] = [];
    for (const r of this.running.values()) for (const v of r.c.manifest.contributes.views) if (v.location === location) out.push({ extId: r.c.manifest.id, id: v.id, title: v.title });
    return out;
  }

  /** Palette commands and menu entries (the command ids are `ext:<extension>:<command>`). */
  commands(menu?: 'file' | 'editor'): { id: string; name: string; run(path?: string): void }[] {
    const out: { id: string; name: string; run(path?: string): void }[] = [];
    for (const r of this.running.values()) {
      for (const c of r.c.manifest.contributes.commands) {
        if (!r.registered.command.has(c.id) || (menu && !c.menu.includes(menu))) continue;
        out.push({ id: `ext:${r.c.manifest.id}:${c.id}`, name: `${r.c.manifest.name}: ${c.title}`, run: (path) => void this.runCommand(r, c.id, c.editor, path) });
      }
    }
    return out;
  }

  private async runCommand(r: Running, id: string, editor: boolean, path?: string): Promise<void> {
    const a = this.d.active();
    // Only a path the extension may read (review 6.9, R69-11: a command learnt names outside its folders).
    const target = path ?? a?.path ?? null;
    const ctx: Record<string, unknown> = { path: target !== null && r.perms.canRead(target) ? target : null };
    if (editor) {
      if (!a || !r.perms.canRead(a.path)) {
        this.d.say(`${r.c.manifest.name}: ${t('Dieser Befehl braucht eine offene Notiz, die die Erweiterung lesen darf.')}`);
        return;
      }
      Object.assign(ctx, { path: a.path, text: a.text, selection: a.selection });
    }
    try {
      const res = await this.request<{ changes?: TextChange[]; notice?: string } | null>(r.c.manifest.id, 'command', id, ctx);
      if (res?.notice && typeof res.notice === 'string') this.d.say(`${r.c.manifest.name}: ${res.notice.slice(0, 300)}`);
      if (editor && a && Array.isArray(res?.changes) && res.changes.length > 0) {
        if (!r.perms.canWrite(a.path)) {
          this.d.say(`${r.c.manifest.name}: ${t('darf diese Notiz nicht ändern.')}`);
          return;
        }
        const changes = res.changes.filter((c): c is TextChange => !!c && Number.isInteger(c.from) && Number.isInteger(c.to) && c.from >= 0 && c.to >= c.from && c.to <= a.text.length && typeof c.insert === 'string').slice(0, 500);
        if (!this.d.applyChanges(a.path, changes)) this.d.say(`${r.c.manifest.name}: ${t('Die Notiz hat sich inzwischen geändert.')}`);
      }
    } catch {
      this.d.say(`${r.c.manifest.name}: ${t('Befehl fehlgeschlagen.')}`);
    }
  }

  /** Code blocks of the reading view whose language an extension renders, then the additions of post-processors. */
  async processReading(el: HTMLElement, path: string): Promise<void> {
    for (const r of this.running.values()) {
      if (!r.perms.canRead(path)) continue;
      for (const lang of r.registered.codeBlock) {
        for (const code of [...el.querySelectorAll<HTMLElement>(`pre[data-lang="${CSS.escape(lang)}"] > code`)]) {
          const pre = code.parentElement;
          if (!pre) continue;
          try {
            const html = await this.request<string>(r.c.manifest.id, 'render', lang, { lang, source: code.textContent ?? '', path });
            const box = document.createElement('div');
            box.className = 'ext-block';
            box.dataset.ext = r.c.manifest.id;
            box.innerHTML = sanitizeExtHtml(typeof html === 'string' ? html : '');
            if (pre.isConnected) pre.replaceWith(box);
          } catch {
            /* the plain code block stays */
          }
        }
      }
      if (r.registered.postProcess) {
        try {
          const a = this.d.active();
          const res = await this.request<{ append?: string } | null>(r.c.manifest.id, 'postprocess', 'main', { path, text: a?.path === path ? a.text : null });
          if (res && typeof res.append === 'string' && el.isConnected) {
            el.querySelector(`.ext-append[data-ext="${CSS.escape(r.c.manifest.id)}"]`)?.remove();
            const box = document.createElement('section');
            box.className = 'ext-append';
            box.dataset.ext = r.c.manifest.id;
            box.innerHTML = sanitizeExtHtml(res.append);
            el.appendChild(box);
          }
        } catch {
          /* nothing added */
        }
      }
    }
  }

  /** Decorations of all extensions that may read the note, as range lists. */
  async decorate(path: string, text: string): Promise<Decoration[]> {
    const out: Decoration[] = [];
    for (const r of this.running.values()) {
      if (!r.registered.decorate || !r.perms.canRead(path)) continue;
      try {
        const list = await this.request<unknown>(r.c.manifest.id, 'decorate', 'main', { path, text });
        if (!Array.isArray(list)) continue;
        for (const d of list.slice(0, 2000)) {
          const x = d as Partial<Decoration>;
          if (typeof x.from === 'number' && typeof x.to === 'number' && x.from >= 0 && x.to > x.from && x.to <= text.length && (DECORATION_STYLES as readonly string[]).includes(x.style ?? '')) out.push({ from: x.from, to: x.to, style: x.style as Decoration['style'], ...(typeof x.title === 'string' ? { title: x.title.slice(0, 200) } : {}) });
        }
      } catch {
        /* no decorations from this one */
      }
    }
    return out.sort((a, b) => a.from - b.from || a.to - b.to);
  }

  /** Completions when the text before the cursor ends with a trigger of an extension. */
  async complete(path: string, before: string): Promise<{ from: number; items: CompletionItem[] } | null> {
    for (const r of this.running.values()) {
      const trig = r.c.manifest.contributes.completions?.triggers.find((t) => before.endsWith(t));
      if (!r.registered.complete || !trig || !r.perms.canRead(path)) continue;
      try {
        const items = await this.request<unknown>(r.c.manifest.id, 'complete', 'main', { path, before: before.slice(-200), trigger: trig });
        if (!Array.isArray(items)) continue;
        const clean = items.slice(0, 50).flatMap((i) => {
          const x = i as Partial<CompletionItem>;
          return typeof x.label === 'string' && typeof x.insert === 'string' && x.label.length <= 100 && x.insert.length <= 500 ? [{ label: x.label, insert: x.insert, ...(typeof x.detail === 'string' ? { detail: x.detail.slice(0, 100) } : {}) }] : [];
        });
        if (clean.length) return { from: before.length, items: clean };
      } catch {
        /* none */
      }
    }
    return null;
  }

  has(extId: string): boolean {
    return this.running.has(extId);
  }

  /**
   * A view type for Ansichten (`type: ext:<extension>:<view>`): rows cut to the notes the extension may read, as plain
   * text cells. Cells go to the extension only when the server computed the rows for it (`scopedFor`, the reader is
   * the person AND the extension's folders, review 6.9c R69C-5): rows of the person's own view could name notes outside
   * the folders in links, backlinks or formulas, so without that only the paths are given. Null when the extension does
   * not run here or does not declare the type.
   */
  baseViewData(extId: string, viewId: string, columns: { id: string; label: string }[], rows: { path: string; cells: { text: string }[] }[], scopedFor?: string): unknown {
    const r = this.running.get(extId);
    if (!r || !r.c.manifest.contributes.baseViews.some((v) => v.id === viewId)) return null;
    const scoped = scopedFor === extId;
    const visible = rows.filter((x) => r.perms.canRead(x.path)).slice(0, 2000);
    return { view: viewId, columns: columns.map((c) => ({ id: c.id, label: c.label })), rows: visible.map((x) => ({ path: x.path, cells: scoped ? x.cells.map((c) => c.text) : x.cells.map(() => '') })) };
  }
}
