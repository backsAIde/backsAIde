import { h, render, type ComponentChild } from 'preact';
import { api, ApiError } from '../api.js';
import { Dialog, Prompt, withFreshCode, type AskPrompt } from '../common.js';
import { t } from '../i18n.js';
import { inApp, nativeFinger } from '../native.js';

/**
 * 8.2 (security review 8.2, D3): Claude Code on the person's own computer needs a fresh code of the authenticator app
 * for every session (when two-factor sign-in is on). Asked in the page's own dialog, never by the extension frame; the
 * same steps as every other fresh code (`withFreshCode`), with a hint that says why.
 */
const codeHint = (): string => t('Claude startet auf deinem eigenen Rechner und kann dort arbeiten. Deshalb fragt backsAIde vor jeder Sitzung dort nach einem frischen Code.');

/** Shows a dialog of the page until it calls `done`, then takes it away again. */
function showDialog<T>(build: (done: (v: T | null) => void) => ComponentChild): Promise<T | null> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return new Promise((resolve) => {
    const done = (v: T | null): void => {
      render(null, host);
      host.remove();
      resolve(v);
    };
    render(build(done), host);
  });
}

function askCode(o: AskPrompt): Promise<string | null> {
  return showDialog<string>((done) =>
    h(Prompt, {
      label: o.label,
      initial: '',
      hint: codeHint(),
      okText: t('Starten'),
      onOk: (v: string) => done(v),
      onClose: () => done(null),
    }),
  );
}

/** 8.6.0: the code dialog of the app, with the offer to confirm with the phone's screen lock from now on. */
function askCodeInApp(offerFinger: boolean): Promise<{ code: string; enrol: boolean } | null> {
  const label = t('Code aus der Authenticator-App');
  let code: HTMLInputElement | null = null;
  let enrol: HTMLInputElement | null = null;
  return showDialog<{ code: string; enrol: boolean }>((done) =>
    h(Dialog, { label, onClose: () => done(null), children:
      h('form', { onSubmit: (e: Event) => { e.preventDefault(); done({ code: (code?.value ?? '').trim(), enrol: enrol?.checked === true }); } },
        h('label', { for: 'finger-code' }, h('strong', null, label)),
        h('input', { id: 'finger-code', type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', ref: (el: HTMLInputElement | null) => { code = el; el?.focus(); } }),
        h('p', { class: 'tiny muted' }, codeHint()),
        offerFinger
          ? h('label', { class: 'row' },
              h('input', { type: 'checkbox', checked: true, ref: (el: HTMLInputElement | null) => { enrol = el; } }),
              h('span', null, t('Ab jetzt in dieser App mit Finger bestätigen (oder Gesicht, PIN der Displaysperre) statt mit Code. Dafür reicht dieser eine Code.')))
          : null,
        h('div', { class: 'row' }, h('button', { class: 'primary', type: 'submit' }, t('Starten')), h('button', { type: 'button', onClick: () => done(null) }, t('Abbrechen'))),
      ) }),
  );
}

type StartBody = Record<string, unknown>;

/**
 * 8.6.0: a session on the person's computer in the Android app. With the screen-lock key set up, the phone's prompt
 * (finger, face or PIN) signs a fresh challenge of the server instead of a code; cancelled or refused, the code dialog
 * follows as before. Without the key, the code dialog offers to set it up with the very code typed there (the code is
 * then spent on the set-up, and the start goes on with the finger). Null: the person cancelled.
 */
export async function startInApp(post: (extra: StartBody) => Promise<{ id: string }>): Promise<{ id: string } | null> {
  // The phone removed a key the screen lock can no longer unlock (FingerOps.proof answers 410 and forgets it).
  let invalidated = false;
  const withFinger = async (): Promise<{ id: string } | null> => {
    const p = await nativeFinger.proof('rechner');
    if (p.status === 410) invalidated = true;
    if (p.status !== 200) return null;
    try {
      return await post({ finger: { challenge: p.challenge, signature: p.signature } });
    } catch (x) {
      if (x instanceof ApiError && x.code === 'finger_invalid') return null;
      throw x;
    }
  };
  let info = await nativeFinger.info().catch(() => null);
  if (info?.ready) {
    const r = await withFinger();
    if (r) return r;
    // Not asked again: only a key the phone removed changes what to offer (set it up again with this one code).
    if (invalidated) info = { ...info, ready: false };
  }
  const offer = info !== null && info.supported && info.available && !info.ready;
  const ans = await askCodeInApp(offer);
  if (ans === null) return null;
  if (ans.enrol && offer) {
    const e = await nativeFinger.enrol(ans.code);
    if (e.status === 200) {
      const r = await withFinger();
      if (r) return r;
      // The code went into the set-up: the next try asks for a new one.
      const again = await askCode({ label: t('Code aus der Authenticator-App'), initial: '' });
      return again === null ? null : post({ code: again.trim() });
    }
    // The server refused the code (wrong, used, too many tries): the same answer as for a start with it.
    if (e.error === 'code_invalid' || e.error === 'code_required' || e.error === 'too_many_attempts') throw new ApiError(e.status, e.error, {});
    // Otherwise the phone could not make the key (no screen lock): the code was not used, it starts the session.
  }
  return post({ code: ans.code });
}

/**
 * The page's end of a terminal session (6.9). The extension frame never talks to the server: it asks the page, the
 * page opens the session (REST) and carries the bytes, in the browser over the WebSocket `/v3/ext/terminal` (cookie
 * and the page's own Origin), in the app over HTTP rounds through the native side (the key stays in Java).
 *
 * 7.1: a session outlives its connection. `detach()` lets go without ending it (view closed, page left); `attach()`
 * takes a running session of the same person again (the server checks the person and the browser session). A lost
 * connection is tried again a few times. When another window of the same browser takes the session over, the link
 * ends with `elsewhere` instead of an exit.
 */

export interface TermInfo {
  id: string;
  program: string | null;
  title: string | null;
  since: string;
  attached: boolean;
  /** 8.4.0: a chat session (whole stream-json lines) instead of a terminal. */
  chat?: boolean;
  /** 8.7.0: on a computer: its name, and the computers before it in the person's order that did not answer. */
  machine?: string;
  skipped?: string[];
}

/** Why a link ended: the program ended (with its code), another window took it, or the server refused/lost it. */
export type TermEnd = { kind: 'exit'; code: number | null } | { kind: 'elsewhere' } | { kind: 'gone' };

const RETRIES = 5;

export class TermLink {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private since = 0;
  private input = '';
  private size: { cols: number; rows: number } | null = null;
  private closed = false;
  private tries = 0;
  /** 7.2: the links of this page, for the idle sign-out (see `claudeConnected`). */
  private static readonly links = new Set<TermLink>();

  private constructor(readonly id: string, private readonly onData: (d: string) => void, private readonly onEnd: (e: TermEnd) => void, readonly program: string | null = null) {}

  /**
   * 7.2: does this page hold a connected Claude Code terminal? The idle sign-out then waits 30 minutes instead of 10 (the
   * server gives such a browser session a longer limit only when it sees the same connection itself).
   */
  static claudeConnected(): boolean {
    for (const l of TermLink.links) if (l.program === 'claude' && l.ws?.readyState === WebSocket.OPEN) return true;
    return false;
  }

  /** 7.2: does this page hold any terminal link (for the notice after an idle sign-out)? */
  static anyOpen(): boolean {
    return TermLink.links.size > 0;
  }

  /**
   * 7.2: uploads an image the person dropped or pasted for one of the page's sessions; answers the file's path on the
   * server. Browser only (the app's native requests carry text).
   */
  static async putFile(vaultId: string, extId: string, id: string, file: Blob, name: string): Promise<string> {
    if (inApp()) throw new Error('not_in_app');
    const res = await fetch(`/v3/vaults/${vaultId}/ext/${extId}/terminal/${id}/datei?name=${encodeURIComponent(name.slice(0, 200))}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    });
    let data: { path?: unknown; error?: unknown } = {};
    try {
      data = (await res.json()) as typeof data;
    } catch {
      /* empty body */
    }
    if (!res.ok || typeof data.path !== 'string') throw new Error(typeof data.error === 'string' && /^[a-z_]{1,40}$/.test(data.error) ? data.error : 'upload_failed');
    return data.path;
  }

  static async open(vaultId: string, extId: string, o: { program: string | null; cols: number; rows: number; title?: string | null; agent?: string | null; project?: string | null; app?: boolean; chat?: boolean; resume?: string | null }, onData: (d: string) => void, onEnd: (e: TermEnd) => void): Promise<TermLink> {
    const body = {
      ...(o.program ? { program: o.program } : {}),
      cols: o.cols,
      rows: o.rows,
      ...(o.title ? { title: o.title } : {}),
      ...(o.agent ? { agent: o.agent } : {}),
      ...(o.project ? { project: o.project } : {}),
      ...(o.app ? { app: true } : {}),
      // 8.4.0: Claude Code as a chat session (the server sends whole JSON lines), optionally resuming a session.
      ...(o.chat ? { chat: true } : {}),
      ...(o.chat && o.resume ? { resume: o.resume } : {}),
    };
    // 8.2: a session on the person's computer asks for a fresh authenticator code (see askCode); 8.6.0: in the app the
    // phone's screen lock may stand in for it (startInApp).
    const post = (extra: StartBody): Promise<{ id: string }> => api<{ id: string }>('POST', `/v3/vaults/${vaultId}/ext/${extId}/terminal`, { ...body, ...extra });
    const r = inApp()
      ? await post({}).catch((x: unknown) => {
          if (x instanceof ApiError && x.code === 'code_required') return startInApp(post);
          throw x;
        })
      : await withFreshCode(askCode, (code) => post(code === undefined ? {} : { code }));
    if (r === null) throw new ApiError(403, 'code_required', {});
    return TermLink.start(r.id, onData, onEnd, o.program);
  }

  /** 7.6.0: the person's project folders where Claude runs for them now. */
  static async projects(vaultId: string, extId: string): Promise<{ place: string; names: string[] }> {
    return api<{ place: string; names: string[] }>('GET', `/v3/vaults/${vaultId}/ext/${extId}/projects`);
  }

  /** 8.7.0: the computer new sessions of the person try first (null: the order of pairing). */
  static async machine(vaultId: string, extId: string, id: string | null): Promise<void> {
    await api('PUT', `/v3/vaults/${vaultId}/ext/${extId}/machine`, { id });
  }

  /** The person's running sessions of this extension (only those this browser may attach). */
  static async list(vaultId: string, extId: string): Promise<TermInfo[]> {
    return (await api<{ sessions: TermInfo[] }>('GET', `/v3/vaults/${vaultId}/ext/${extId}/terminal`)).sessions;
  }

  /** Takes a running session again; the server sends its output so far. */
  static attach(id: string, onData: (d: string) => void, onEnd: (e: TermEnd) => void, program: string | null = null): TermLink {
    return TermLink.start(id, onData, onEnd, program);
  }

  private static start(id: string, onData: (d: string) => void, onEnd: (e: TermEnd) => void, program: string | null = null): TermLink {
    const link = new TermLink(id, onData, onEnd, program);
    TermLink.links.add(link);
    if (inApp()) link.poll();
    else link.socket();
    return link;
  }

  private socket(): void {
    const url = new URL('/v3/ext/terminal', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url.href);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ session: this.id }));
      if (this.input) ws.send(JSON.stringify({ t: 'in', d: this.input }));
      this.input = '';
      if (this.size) ws.send(JSON.stringify({ t: 'resize', c: this.size.cols, r: this.size.rows }));
    };
    ws.onmessage = (e: MessageEvent) => {
      this.tries = 0;
      try {
        const m = JSON.parse(String(e.data)) as { t?: string; d?: string; code?: number | null };
        if (m.t === 'out' && typeof m.d === 'string') this.onData(m.d);
        if (m.t === 'exit') this.finish({ kind: 'exit', code: typeof m.code === 'number' ? m.code : null });
      } catch {
        /* ignore */
      }
    };
    ws.onclose = (e: CloseEvent) => {
      if (this.closed || this.ws !== ws) return;
      this.ws = null;
      if (e.code === 4409) return this.finish({ kind: 'elsewhere' });
      // Refused (no such session, rights gone) or ended on purpose: nothing to come back to.
      // 7.2: 4401, the browser session went idle (the session keeps running for a new sign-in).
      if (e.code === 4403 || e.code === 4400 || e.code === 4401 || e.code === 1000) return this.finish({ kind: 'gone' });
      // Network or server restart: the session keeps running on the server for a while, try again.
      if (this.tries >= RETRIES) return this.finish({ kind: 'gone' });
      this.tries++;
      this.timer = setTimeout(() => this.socket(), 1000 * this.tries);
    };
  }

  private poll(): void {
    if (this.closed) return;
    const body: Record<string, unknown> = { since: this.since };
    if (this.input) body.input = this.input;
    if (this.size) Object.assign(body, this.size);
    this.input = '';
    this.size = null;
    void api<{ out: string; seq: number; exited: boolean; code: number | null }>('POST', `/v3/ext/terminal/${this.id}/io`, body)
      .then((r) => {
        this.tries = 0;
        if (r.out) this.onData(r.out);
        this.since = r.seq;
        if (r.exited) this.finish({ kind: 'exit', code: r.code });
        else this.timer = setTimeout(() => this.poll(), this.input ? 30 : 200);
      })
      .catch(() => {
        if (this.tries >= RETRIES) return this.finish({ kind: 'gone' });
        this.tries++;
        this.timer = setTimeout(() => this.poll(), 1000 * this.tries);
      });
  }

  write(d: string): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'in', d }));
    else this.input = (this.input + d).slice(-64 * 1024);
  }

  resize(cols: number, rows: number): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'resize', c: cols, r: rows }));
    else this.size = { cols, rows };
  }

  private finish(e: TermEnd): void {
    if (this.closed) return;
    this.closed = true;
    TermLink.links.delete(this);
    if (this.timer) clearTimeout(this.timer);
    this.onEnd(e);
  }

  /** Lets go of the session; it keeps running on the server for its owner (7.1). */
  detach(): void {
    if (this.closed) return;
    this.closed = true;
    TermLink.links.delete(this);
    if (this.timer) clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  /** Ends the session on the server. */
  close(): void {
    if (this.closed) return;
    this.finish({ kind: 'exit', code: null });
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    void api('DELETE', `/v3/ext/terminal/${this.id}`).catch(() => undefined);
  }

  /** 7.1: a new name for the session (a renamed tab); the server keeps it for the list after a reload. */
  async rename(title: string): Promise<void> {
    await api('PATCH', `/v3/ext/terminal/${this.id}`, { title });
  }
}
