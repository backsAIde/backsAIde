import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';

/**
 * A stand-in for the Android app's native side (MainActivity, Bridge, BlockStore) in Playwright, speaking the same
 * message protocol (`native.ts`): the page gets `window.bsaBridge` and never sees key or device secret; this class
 * sends the requests with them, keeps the store in memory (across reloads, like the encrypted store across app
 * restarts) and can cut the server off (`offline`), as when the home server is out of reach on mobile data.
 * It mirrors the Java code; the Java side itself is tested on the JVM (packages/android/app/src/test).
 */
const ID = '[0-9a-f]{16}';
/** BridgeGate.entry and BridgeGate.list (Java). */
const ENTRY = new RegExp(`^(boot|legacy|(vault|cursor|ops):${ID}|(y|s1|ep|park):${ID}:${ID})$`);
const LIST = new RegExp(`^((out|in):${ID}:${ID}|chg:${ID})$`);
/** BlockSync.refusal (Java): answers that park an outbox. */
const REFUSAL = new Set([400, 402, 403, 404, 413]);

/** Net.allowed (Java, review 6.3b I1): the page never calls the routes that hand out a key or a device secret. */
export function pathAllowed(method: string, path: string): boolean {
  if (!/^\/v[23]\//.test(path)) return false;
  const p = (path.split('?')[0] ?? '').toLowerCase().replace(/\/$/, '');
  if (p === '/v2/pair' || p.startsWith('/v2/pairings') || p.startsWith('/v2/mfa/verify') || /^\/v3\/users\/[^/]+\/pairing/.test(p)) return false;
  return !(method === 'POST' && (p === '/v2/tokens' || p === '/v2/reserve' || p === '/v2/reserve/confirm'));
}

export class FakeNative {
  offline = false;
  server = '';
  token = '';
  secret = '';
  /** The person of the stored key (Java: LocalStore.user). */
  user = '';
  /** A step answer of the server forced for the next sync rounds of every note (tests of refusals), or null. */
  syncOverride: { status: number; body: string } | null = null;
  constructor(readonly dev = 'a0b1'.repeat(8)) {}
  readonly store = new Map<string, string>();
  readonly lists = new Map<string, string[]>();
  /** 6.6: a share waiting on the native side (ShareInbox), with the pictures' bytes that never reach the page. */
  share: { kind: 'share' | 'capture'; subject: string; text: string; images: { name: string; mime: string; bytes: Buffer }[]; v?: string } | null = null;
  /** The versions the page handed back with its last clearShare (review 6.6c, R66C-6). */
  clearedWith: string | undefined;
  /** Every path the page asked the native side to send (to check no request bypassed it). */
  readonly sent: string[] = [];
  /** 6.8: files the page handed to "save as" (MainActivity.saveFile). */
  readonly saved: { name: string; mime: string; bytes: Buffer }[] = [];

  async attach(page: Page): Promise<void> {
    // MainActivity.attachment (6.5): files of a vault the page loads by address go through the app with its key;
    // only pictures and PDF files (MainActivity.passThrough), everything else 415.
    await page.route(/\/v3\/vaults\/[0-9a-f]{16}\/files\/[0-9a-f]{64}$/, async (route) => {
      if (route.request().method() !== 'GET' || this.offline || !this.server) return route.fulfill({ status: 502, body: '' });
      const res = await fetch(this.server + new URL(route.request().url()).pathname, { headers: { authorization: `Bearer ${this.token}`, 'x-device': this.dev, ...(this.secret ? { 'x-device-secret': this.secret } : {}) } });
      const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
      const ok = res.status === 200 && (/^image\/(png|jpeg|gif|webp)$/.test(type) || type === 'application/pdf');
      await route.fulfill({ status: ok ? 200 : res.status === 200 ? 415 : res.status, contentType: ok ? type : 'text/plain', headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, body: ok ? Buffer.from(await res.arrayBuffer()) : '' });
    });
    await page.exposeFunction('__bsaFake', (m: string) => this.handle(m));
    await page.addInitScript(() => {
      // MainActivity puts the bridge only into frames of the app's own origin (addWebMessageListener with an origin
      // rule); an extension frame (opaque origin, 6.9) never gets it.
      if (window.location.origin === 'null' || window.top !== window) return;
      const w = window as unknown as { bsaBridge: { onmessage: ((e: { data: unknown }) => void) | null; postMessage(m: string): void }; __bsaFake(m: string): Promise<string> };
      w.bsaBridge = {
        onmessage: null,
        postMessage(m: string) {
          void w.__bsaFake(m).then((r) => w.bsaBridge.onmessage?.({ data: r }));
        },
      };
    });
  }

  private async http(method: string, path: string, body: string, token = this.token, server = this.server): Promise<{ status: number; body: string }> {
    if (this.offline || !server) return { status: 599, body: '{"error":"offline"}' };
    this.sent.push(`${method} ${path}`);
    const res = await fetch(server + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-device': this.dev, 'x-device-label': 'Android-App', ...(this.secret ? { 'x-device-secret': this.secret } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body } : {}),
    });
    const s = res.headers.get('x-device-secret');
    if (s) this.secret = s;
    let text = await res.text();
    // The device secret never reaches the page (only a top-level field of a JSON object, as Net.withoutSecret).
    if (text.includes('deviceSecret') && text.trim().startsWith('{')) {
      try {
        const o = JSON.parse(text) as Record<string, unknown>;
        if ('deviceSecret' in o) {
          delete o.deviceSecret;
          text = JSON.stringify(o);
        }
      } catch {
        text = '{}';
      }
    }
    return { status: res.status, body: text };
  }

  /** LocalStore.hasUnsent (Java). */
  hasUnsent(): boolean {
    for (const [k, v] of this.lists) if (k.startsWith('out:') && v.length > 0) return true;
    for (const [k, v] of this.store) if (k.startsWith('ops:') && v.trim() !== '[]' && v.trim() !== '') return true;
    return this.store.has('legacy');
  }

  /** BlockSync.prune (Java): never what is not sent yet. */
  prune(v: string, keep: string[] | null): void {
    if (keep === null) {
      this.store.delete(`vault:${v}`);
      this.store.delete(`cursor:${v}`);
      this.lists.delete(`chg:${v}`);
    }
    const notes = new Set<string>();
    for (const k of [...this.store.keys(), ...this.lists.keys()]) {
      const p = k.split(':');
      if (p.length === 3 && p[1] === v && /^(y|s1|ep|park|out|in)$/.test(p[0] ?? '')) notes.add(p[2] ?? '');
    }
    for (const n of notes) {
      if (keep !== null && keep.includes(n)) continue;
      const k = `${v}:${n}`;
      if ((this.lists.get(`out:${k}`)?.length ?? 0) > 0 && this.store.has(`y:${k}`)) {
        if (!this.store.has(`park:${k}`)) this.store.set(`park:${k}`, '404');
        this.store.delete(`s1:${k}`);
        this.lists.delete(`in:${k}`);
      } else {
        for (const e of ['y', 's1', 'ep', 'park']) this.store.delete(`${e}:${k}`);
        for (const l of ['out', 'in']) this.lists.delete(`${l}:${k}`);
      }
    }
  }

  private async handle(raw: string): Promise<string> {
    const m = JSON.parse(raw) as Record<string, unknown> & { id: number; op: string };
    const s = (k: string): string => (typeof m[k] === 'string' ? (m[k] as string) : '');
    const reply = (r: Record<string, unknown>): string => JSON.stringify({ ...r, id: m.id });
    switch (m.op) {
      case 'request': {
        const path = s('path');
        if (!pathAllowed(s('method'), path)) return reply({ status: 400, body: '{"error":"bad_path"}' });
        return reply(await this.http(s('method'), path, s('body')));
      }
      case 'login': {
        // As Bridge.login (6.4): the new key is checked first; the previous data goes only for another person or
        // server, and unsent changes only after a confirmation (470, then discard).
        const server = s('server').replace(/\/$/, '');
        const token = s('token');
        if (s('code')) {
          const v = await this.http('POST', '/v2/mfa/verify', JSON.stringify({ code: s('code') }), token, server);
          if (v.status !== 200) return reply({ status: v.status === 401 ? 461 : v.status });
        }
        const p = await this.http('GET', '/v2/changes?since=999999999999', '', token, server);
        const status = p.status === 401 && p.body.includes('totp_required') ? 460 : p.status;
        if (status !== 200 && status !== 402) return reply({ status });
        const me = await this.http('GET', '/v3/me', '', token, server);
        let person = '';
        try {
          person = String((JSON.parse(me.body) as { user?: { id?: unknown } }).user?.id ?? '');
        } catch {
          person = '';
        }
        const samePerson = this.server === server && (this.token === token || (person !== '' && person === this.user));
        if (!samePerson && this.token !== '') {
          if (m.discard !== true && this.hasUnsent()) return reply({ status: 470 });
          this.store.clear();
          this.lists.clear();
        }
        this.server = server;
        this.token = token;
        this.user = person;
        return reply({ status });
      }
      case 'logout':
        this.token = '';
        this.secret = '';
        this.user = '';
        this.store.clear();
        this.lists.clear();
        return reply({});
      case 'status':
        return reply({ value: JSON.stringify({ configured: this.token !== '', online: !this.offline, pending: [...this.lists.entries()].filter(([k, v]) => k.startsWith('out:') && v.length > 0).length, lock: true, lockPossible: true }) });
      case 'get':
        if (!ENTRY.test(s('key'))) return reply({ error: 'name' });
        return reply({ value: this.store.get(s('key')) ?? null });
      case 'put':
        if (!ENTRY.test(s('key'))) return reply({ error: 'name' });
        this.store.set(s('key'), s('value'));
        return reply({});
      case 'del':
        if (!ENTRY.test(s('key'))) return reply({ error: 'name' });
        this.store.delete(s('key'));
        return reply({});
      case 'append':
        if (!LIST.test(s('list'))) return reply({ error: 'name' });
        this.lists.set(s('list'), [...(this.lists.get(s('list')) ?? []), s('value')]);
        return reply({});
      case 'list':
        if (!LIST.test(s('list'))) return reply({ error: 'name' });
        return reply({ items: this.lists.get(s('list')) ?? [] });
      case 'clear':
        if (!LIST.test(s('list'))) return reply({ error: 'name' });
        this.lists.delete(s('list'));
        return reply({});
      case 'sync': {
        const k = `${s('vault')}:${s('note')}`;
        const key = `out:${k}`;
        // As BlockSync: changes only together with their epoch, a parked outbox waits for the page.
        const out = /^[0-9a-f]{32}$/.test(s('epoch')) && !this.store.has(`park:${k}`) ? [...(this.lists.get(key) ?? [])] : [];
        const frames = Array.isArray(m.frames) ? (m.frames as string[]) : [];
        const r = this.syncOverride && !this.offline ? this.syncOverride : await this.http('POST', `/v3/vaults/${s('vault')}/notes/${s('note')}/sync`, JSON.stringify({ ...(s('epoch') ? { epoch: s('epoch') } : {}), m: [...frames, ...out] }));
        if (r.status === 200) this.lists.set(key, (this.lists.get(key) ?? []).slice(out.length));
        else if (out.length > 0 && REFUSAL.has(r.status)) this.store.set(`park:${k}`, String(r.status));
        return reply(r);
      }
      case 'prune': {
        this.prune(s('vault'), Array.isArray(m.keep) ? (m.keep as string[]) : null);
        return reply({});
      }
      case 'parked':
        return reply({ items: [...this.store.keys()].filter((k) => k.startsWith('park:')).map((k) => k.slice('park:'.length)) });
      case 'operator':
        return reply({ value: this.store.get('operator') ?? '' });
      case 'setOperator':
        this.store.set('operator', s('json'));
        return reply({});
      case 'pendingPair':
        return reply({ value: '' });
      // ShareInbox (Java): the page gets text and the pictures' index, name, type and size only.
      case 'pendingShare':
        return reply({ value: this.share ? JSON.stringify({ kind: this.share.kind, subject: this.share.subject, text: this.share.text, images: this.share.images.map((i, index) => ({ index, name: i.name, mime: i.mime, size: i.bytes.length })), v: this.share.v ?? '0123456789abcdef' }) : '' });
      case 'shareUpload': {
        const img = this.share?.images[typeof m.index === 'number' ? m.index : -1];
        if (!img) return reply({ status: 404, body: '{"error":"not_found"}' });
        if (!/^[0-9a-f]{16}$/.test(s('vault')) || s('folder').includes('..')) return reply({ status: 400, body: '{"error":"bad_path"}' });
        if (this.offline) return reply({ status: 599, body: '{"error":"offline"}' });
        const hash = createHash('sha256').update(img.bytes).digest('hex');
        const path = `/v3/vaults/${s('vault')}/files/${hash}${s('folder') ? `?folder=${encodeURIComponent(s('folder'))}` : ''}`;
        this.sent.push(`PUT ${path}`);
        const res = await fetch(this.server + path, { method: 'PUT', headers: { authorization: `Bearer ${this.token}`, 'x-device': this.dev, ...(this.secret ? { 'x-device-secret': this.secret } : {}), 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(img.name) }, body: img.bytes });
        return reply({ status: res.status, body: await res.text() });
      }
      case 'clearShare':
        // As ShareInbox: only the version the page saw is cleared; without one (a page before 6.7) everything.
        this.clearedWith = typeof m.v === 'string' ? m.v : undefined;
        if (this.clearedWith === undefined || this.clearedWith === (this.share?.v ?? '0123456789abcdef')) this.share = null;
        return reply({});
      case 'setLock':
        return reply({});
      case 'saveFile': {
        // ExportFile.check (Java, 6.8): known types only, base64, at most 20 MB, the name cut to its last part.
        const types = ['image/png', 'image/svg+xml', 'application/pdf', 'application/json', 'text/markdown', 'text/plain', 'text/csv', 'text/html', 'application/zip', 'application/xml', 'application/enex+xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
        const bytes = Buffer.from(s('data'), 'base64');
        if (!types.includes(s('mime')) || bytes.length === 0 || bytes.length > 20 * 1024 * 1024) return reply({ status: 400, error: 'file' });
        this.saved.push({ name: s('name').split(/[\\/]/).filter(Boolean).pop() ?? 'Export', mime: s('mime'), bytes });
        return reply({ status: 200 });
      }
      default:
        return reply({ status: 400 });
    }
  }
}
