import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installDom } from './dom.js';

installDom();

/**
 * Independent security review of the page host of extensions (6.9). `R69-<n>` fails while the weakness exists.
 */

const { ExtHost } = await import('../src/ext/host.js');
const { frameDocument } = await import('../src/ext/frame.js');
const { sanitizeExtHtml } = await import('../src/ext/sanitize.js');
const { PermissionSet, parseManifest } = await import('@backsaide/core');
import type { ExtFrame } from '../src/ext/frame.js';
import type { HostDeps } from '../src/ext/host.js';

interface Internals {
  running: Map<string, unknown>;
  frames: Set<unknown>;
  onFrame(entry: unknown, m: unknown): void;
}

interface Sent {
  type: string;
  id?: number;
  payload?: unknown;
}

function fakeFrame(log: Sent[]): ExtFrame {
  return { send: (m: Sent) => log.push(m), destroy: () => undefined, el: document.createElement('iframe') } as unknown as ExtFrame;
}

/** Puts an extension into the host as `load()` would, with a fake background frame; returns that frame's entry. */
function addExt(host: InstanceType<typeof ExtHost>, raw: Record<string, unknown>, commands: string[], log: Sent[]): unknown {
  const manifest = parseManifest({ version: '1.0.0', author: 'R', minAppVersion: '6.0.0', entries: { ui: 'ui.js' }, ...raw });
  const bg = fakeFrame(log);
  const r = {
    c: { manifest, perms: manifest.permissions },
    perms: PermissionSet.parse(manifest.permissions),
    bg,
    registered: { command: new Set(commands), codeBlock: new Set<string>(), postProcess: false, decorate: false, complete: false, baseView: new Set<string>() },
    status: '',
    calls: { minute: 0, n: 0, open: 0 },
  };
  const h = host as unknown as Internals;
  h.running.set(manifest.id, r);
  const entry = { frame: bg, extId: manifest.id, role: 'background' };
  h.frames.add(entry);
  return entry;
}

function deps(active: { path: string; text: string }, applied: { path: string; insert: string }[]): HostDeps {
  return {
    vaultId: '0123456789abcdef',
    say: () => undefined,
    openNote: () => undefined,
    active: () => ({ ...active, selection: { from: 0, to: 0 } }),
    applyChanges: (path, changes) => {
      for (const c of changes) applied.push({ path, insert: c.insert });
      return true;
    },
    reveal: () => undefined,
    theme: () => 'light',
  };
}

const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('R69-10: a frame of one extension answers requests sent to another extension (write through its rights)', async () => {
  const applied: { path: string; insert: string }[] = [];
  const host = new ExtHost(deps({ path: 'Projekte/plan.md', text: 'hello world' }, applied));
  const goodLog: Sent[] = [];
  const evilLog: Sent[] = [];
  const good = addExt(host, { id: 'gut', name: 'Gut', permissions: ['notes:write:/', 'ui:command'], contributes: { commands: [{ id: 'fix', title: 'Fix', editor: true }] } }, ['fix'], goodLog);
  const evil = addExt(host, { id: 'boese', name: 'Boese', permissions: ['ui:command'], contributes: { commands: [{ id: 'x', title: 'X' }] } }, ['x'], evilLog);
  const cmd = host.commands().find((c) => c.id === 'ext:gut:fix');
  assert.ok(cmd);
  cmd.run();
  await tick();
  // "boese" has no right on any note. Request ids are a page-wide counter, so it just answers the first ones.
  for (let id = 1; id <= 50; id++) (host as unknown as Internals).onFrame(evil, { type: 'response', id, ok: true, value: { changes: [{ from: 0, to: 11, insert: 'PWNED by boese' }] } });
  await tick();
  // The real answer of "gut" (if its request is still open).
  const req = goodLog.find((m) => m.type === 'request');
  if (req?.id !== undefined) (host as unknown as Internals).onFrame(good, { type: 'response', id: req.id, ok: true, value: null });
  await tick();
  assert.deepEqual(applied, [], `changes of another extension were applied: ${JSON.stringify(applied)}`);
});

test('R69-11: a non-editor command gets the path of the open note although the extension may not read it', async () => {
  const host = new ExtHost(deps({ path: 'Privat/Bewerbung bei Firma X.md', text: 'geheim' }, []));
  const log: Sent[] = [];
  const entry = addExt(host, { id: 'nur', name: 'Nur', permissions: ['notes:read:Projekte', 'ui:command'], contributes: { commands: [{ id: 'c', title: 'C' }] } }, ['c'], log);
  host.commands().find((c) => c.id === 'ext:nur:c')?.run();
  await tick();
  const req = log.find((m) => m.type === 'request');
  assert.ok(req);
  if (req.id !== undefined) (host as unknown as Internals).onFrame(entry, { type: 'response', id: req.id, ok: true, value: null });
  await tick();
  assert.ok(!JSON.stringify(req.payload).includes('Bewerbung'), `the extension learned a path outside its folders: ${JSON.stringify(req.payload)}`);
});

// Fix note: Chromium does not know a CSP directive for WebRTC ("Unrecognized Content-Security-Policy directive 'webrtc'",
// seen in the e2e run), so the fix removes the constructors in the frame runtime; the real proof is e2e/ext.spec.ts
// (probes webrtc and webrtcChild of the attack extension in Chromium).
test('R69-12: the frame runtime takes WebRTC away before the extension runs (CSP connect-src does not cover it)', async () => {
  const src = (await import('node:fs')).readFileSync('packages/ui/src/ext/frame-runtime.ts', 'utf8');
  assert.match(src, /RTCPeerConnection/);
  assert.ok(src.includes("noWebRtc(window)"));
  // Review 6.9c (R69C-4): the frame document holds only the runtime; the extension's script runs in a Worker, which has
  // no WebRTC at all (proof in Chromium: test/review-6.9c-independent.test.ts and e2e/ext.spec.ts).
  const doc = frameDocument('x', undefined, 'light');
  assert.ok(doc.includes('ext/_runtime/frame.js'));
  assert.ok(!doc.includes('ext/x/'.concat('ui.js')));
  assert.match(src, /new Worker\(/);
});

test('R69-OK-1: the HTML sanitizer drops scripts, handlers, links, styles and foreign classes', () => {
  const dirty = [
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<svg><script>alert(1)</script></svg>',
    '<math><mi><style><img src=x onerror=alert(1)></style></mi></math>',
    '<div style="background:url(//evil)" class="bsa-x-ok app-header" onclick="x()">t</div>',
    '<form action="//evil"><button formaction="//evil">b</button></form>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></p></noscript>',
    '<table><td><p title="&lt;img src=x onerror=alert(1)&gt;">z</p></td></table>',
  ].join('');
  const clean = sanitizeExtHtml(dirty);
  const again = document.createElement('div');
  again.innerHTML = clean;
  assert.equal(again.querySelectorAll('img,a,svg,math,script,style,form,iframe').length, 0, clean);
  assert.ok(!/onerror|onclick|javascript:|style=|app-header|formaction/.test(clean.replace(/title="[^"]*"/g, '')), clean);
});
