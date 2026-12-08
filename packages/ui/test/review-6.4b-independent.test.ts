import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom.js';

installDom();

/**
 * Independent review 6.4b (page side of the Android app's offline queue and kept changes). A fake native bridge in
 * memory runs offline.ts and NativeSource unchanged; `server` answers the requests the native side would send. Each
 * test is a data-loss or rights scenario the code under review fails; see REVIEW-6.4b.md at the repository root.
 */

type Answer = { status: number; body: string };
const mem = { e: new Map<string, string>(), l: new Map<string, string[]>(), parked: [] as string[] };
const sent: { method: string; path: string; body: string }[] = [];
let server: (method: string, path: string, body: string) => Promise<Answer> = () => Promise.resolve({ status: 599, body: '{"error":"offline"}' });

async function handle(m: Record<string, unknown>): Promise<Record<string, unknown>> {
  const k = String(m.key ?? '');
  const l = String(m.list ?? '');
  switch (m.op) {
    case 'get': return { value: mem.e.get(k) ?? null };
    case 'put': mem.e.set(k, String(m.value)); return {};
    case 'del': mem.e.delete(k); return {};
    case 'append': mem.l.set(l, [...(mem.l.get(l) ?? []), String(m.value)]); return {};
    case 'list': return { items: [...(mem.l.get(l) ?? [])] };
    case 'clear': mem.l.delete(l); return {};
    case 'parked': return { items: [...mem.parked] };
    case 'prune': return {};
    case 'request': {
      const req = { method: String(m.method), path: String(m.path), body: String(m.body ?? '') };
      sent.push(req);
      return { ...(await server(req.method, req.path, req.body)) };
    }
    default: return { status: 400 };
  }
}

const bridge = {
  onmessage: null as ((ev: { data: unknown }) => void) | null,
  postMessage(text: string): void {
    const m = JSON.parse(text) as Record<string, unknown> & { id: number };
    void handle(m).then((r) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ ...r, id: m.id }) }), 0));
  },
};
(globalThis as unknown as { window: { bsaBridge?: unknown } }).window.bsaBridge = bridge;

const V = '0123456789abcdef';
const P = 'eeeeeeeeeeeeeeee';
const N = 'fedcba9876543210';
const team = { id: V, name: 'Team', kind: 'shared' as const, role: 'editor' as const, access: 'write' as const };
const personal = { id: P, name: 'Notizen', kind: 'personal' as const, role: 'owner' as const, access: 'admin' as const };
const reset = (): void => {
  mem.e.clear();
  mem.l.clear();
  mem.parked = [];
  sent.length = 0;
};
const ok = (note: { id: string; path: string; rev: number }): Answer => ({ status: 200, body: JSON.stringify({ note, merged: false }) });

test('R64B-7: text typed into an offline-created note while its create is on the way must not be lost', async () => {
  reset();
  const { NativeSource } = await import('../src/workspace/source.js');
  mem.e.set(`ops:${V}`, JSON.stringify([{ kind: 'create', path: 'Neu.md', content: 'erste Fassung', at: '2026-11-18T10:00:00.000Z' }]));
  const src = new NativeSource(team);
  let typed = false;
  server = async (method, path, body) => {
    if (method === 'PUT' && path === `/v3/vaults/${V}/notes`) {
      const b = JSON.parse(body) as { baseRev: number | null };
      if (b.baseRev === null) {
        // The person types on while the create is on its way (NoteView saves the offline note over source.save).
        const r = await src.save('Neu.md', 'erste Fassung und der wichtige Rest', 0);
        typed = r.ok;
        return ok({ id: '1111111111111111', path: 'Neu.md', rev: 5 });
      }
      // The connection drops right after the create.
      return { status: 599, body: '{"error":"offline"}' };
    }
    return { status: 599, body: '{"error":"offline"}' };
  };
  await src.changes(0);
  assert.ok(typed, 'the save while in flight was accepted (as queued)');
  const kept = (mem.e.get(`ops:${V}`) ?? '') + sent.filter((s) => s.method === 'PUT' && s.body.includes('wichtige Rest') && !s.body.includes('"baseRev":5')).map((s) => s.body).join('');
  assert.ok(kept.includes('wichtige Rest'), `the text typed while the create was on its way is gone (queue: ${mem.e.get(`ops:${V}`)})`);
});

test('R64B-6: saving a parked note as a copy must not delete changes written after the copy was taken', async () => {
  reset();
  const { rescueParked } = await import('../src/workspace/offline.js');
  mem.parked = [`${V}:${N}`];
  mem.e.set(`park:${V}:${N}`, '403');
  mem.e.set(`y:${V}:${N}`, '{"v":2}');
  mem.l.set(`out:${V}:${N}`, ['ALT']);
  server = async (method, path) => {
    // 6.5 (review 6.4c, F1): the copy is asked for at the server (POST conflict-copy), not PUT as a new note.
    if ((method === 'PUT' && path === `/v3/vaults/${V}/notes`) || (method === 'POST' && path === `/v3/vaults/${V}/conflict-copy`)) {
      // Meanwhile the note is open in the editor (the workspace reopened it at start; its session unparked it) and the
      // person types: a new item enters the outbox.
      mem.e.delete(`park:${V}:${N}`);
      mem.l.set(`out:${V}:${N}`, [...(mem.l.get(`out:${V}:${N}`) ?? []), 'NEU-NACH-DER-KOPIE']);
      return ok({ id: '2222222222222222', path: 'Plan (Konflikt).md', rev: 1 });
    }
    return { status: 599, body: '{}' };
  };
  const said: string[] = [];
  await rescueParked([team], personal, () => Promise.resolve({ text: 'Stand beim Kopieren', path: 'Plan.md' }), (t) => said.push(t));
  assert.ok((mem.l.get(`out:${V}:${N}`) ?? []).includes('NEU-NACH-DER-KOPIE'), 'a change made after the copy was taken was deleted unsent');
});

test('R64B-3: a text the person may no longer write in a folder must go to their personal vault, not to the top of the shared vault', async () => {
  reset();
  const { keepCopy } = await import('../src/workspace/offline.js');
  server = async (method, path, body) => {
    const b = JSON.parse(body || '{}') as { path?: string };
    // 6.5 (review 6.4c, F1): the copy is asked for at the server, which refuses it for the closed folder.
    if (method === 'POST' && path === `/v3/vaults/${V}/conflict-copy`) return { status: 403, body: '{"error":"forbidden"}' };
    if (method === 'PUT' && path === `/v3/vaults/${V}/notes`) {
      // The folder "Vorstand" was closed for this person; the top of the vault is open to every member.
      if (b.path?.startsWith('Vorstand/')) return { status: 403, body: '{"error":"forbidden"}' };
      return ok({ id: '3333333333333333', path: b.path ?? '', rev: 1 });
    }
    if (method === 'PUT' && path === `/v3/vaults/${P}/notes`) return ok({ id: '4444444444444444', path: b.path ?? '', rev: 1 });
    return { status: 599, body: '{}' };
  };
  const at = await keepCopy(team, personal, 'Vorstand/Kündigungen.md', 'Liste der Kündigungen (nur Vorstand)');
  assert.ok(at);
  assert.equal(at.vault.id, P, `the text of a closed folder was published at the top of "${at.vault.name}" as ${at.path}`);
});

test('R64B-8: an online rename must also drop a superseded queued rename from the stored queue', async () => {
  reset();
  const { NativeSource } = await import('../src/workspace/source.js');
  const X = '5555555555555555';
  mem.e.set(`vault:${V}`, JSON.stringify({ rev: 3, notes: [{ id: X, path: 'A.md', content: 'x', rev: 3, updatedAt: '', write: true }] }));
  mem.e.set(`ops:${V}`, JSON.stringify([{ kind: 'move', id: X, from: 'A.md', to: 'B.md' }]));
  const src = new NativeSource(team);
  server = async (method, path) => {
    if (method === 'POST' && path === `/v3/vaults/${V}/notes/${X}/move`) return { status: 200, body: JSON.stringify({ note: { path: 'C.md', rev: 4 }, updated: [], skipped: [] }) };
    return { status: 599, body: '{}' };
  };
  const r = await src.move({ id: X, path: 'B.md', content: 'x', rev: 3, updatedAt: '', write: true }, 'C.md');
  assert.notEqual(r, 'conflict');
  assert.ok(!(mem.e.get(`ops:${V}`) ?? '').includes('B.md'), `after a restart the old rename to B.md is applied again: ${mem.e.get(`ops:${V}`)}`);
});

test('6.4c F6: a parked note without unsent changes of the person is not rescued (its text is other people\'s), only removed from the phone', async () => {
  reset();
  const { rescueParked } = await import('../src/workspace/offline.js');
  mem.parked = [`${V}:${N}`];
  mem.e.set(`park:${V}:${N}`, '403');
  server = async () => ok({ id: '2222222222222222', path: 'x.md', rev: 1 });
  let asked = false;
  await rescueParked([team], personal, () => {
    asked = true;
    return Promise.resolve({ text: 'Text der anderen', path: 'Plan.md' });
  }, () => undefined);
  assert.equal(asked, false, 'the text was not even rebuilt');
  assert.deepEqual(sent.filter((s) => s.method !== 'GET'), [], 'nothing was saved on the server');
});

test('6.4c F6: a rescue copy in the personal vault is marked as the person\'s own rescue copy in its front matter', async () => {
  reset();
  const { rescue, markRescue } = await import('../src/workspace/offline.js');
  server = async (_m, _p, body) => ok({ id: '4444444444444444', path: (JSON.parse(body) as { path: string }).path, rev: 1 });
  const at = await rescue(team, personal, 'Plan.md', '---\ntags: [a]\n---\nMein Text');
  assert.equal(at?.vault.id, P);
  const put = JSON.parse(sent.at(-1)?.body ?? '{}') as { content: string };
  assert.match(put.content, /^---\nbacksaide-rettung: "Persönliche Rettungskopie aus „Team“ vom [^"]+"\ntags: \[a\]\n---\nMein Text$/);
  assert.match(markRescue('ohne Kopf', 'T"x'), /^---\nbacksaide-rettung: "Persönliche Rettungskopie aus „T x“ vom [^"]+"\n---\nohne Kopf$/);
});

test('7.0: an outbox parked by a licence refusal (402) of 6.x is un-parked on start and sent as usual, nothing is copied', async () => {
  reset();
  const { rescueParked } = await import('../src/workspace/offline.js');
  mem.parked = [`${V}:${N}`];
  mem.e.set(`park:${V}:${N}`, '402');
  mem.l.set(`out:${V}:${N}`, ['OFFLINE-AENDERUNG']);
  server = async () => ok({ id: '2222222222222222', path: 'x.md', rev: 1 });
  let asked = false;
  await rescueParked([team], personal, () => {
    asked = true;
    return Promise.resolve({ text: 'x', path: 'Plan.md' });
  }, () => undefined);
  assert.equal(mem.e.has(`park:${V}:${N}`), false, 'the park mark is gone, the background sends the outbox again');
  assert.deepEqual(mem.l.get(`out:${V}:${N}`), ['OFFLINE-AENDERUNG'], 'the unsent changes stay in the outbox');
  assert.equal(asked, false, 'no copy is made');
  assert.deepEqual(sent.filter((s) => s.method !== 'GET'), []);
});

test('9.1.0 (phone test 08.12.): a known note changed offline is queued, shown at once and sent with the next connection', async () => {
  reset();
  const { NativeSource } = await import('../src/workspace/source.js');
  const X = '7777777777777777';
  mem.e.set(`vault:${V}`, JSON.stringify({ rev: 3, notes: [{ id: X, path: 'Liste.md', content: 'alt', rev: 3, updatedAt: '', write: true }] }));
  const src = new NativeSource(team);
  server = async () => ({ status: 599, body: '{"error":"offline"}' });
  await src.changes(0);
  const r = await src.save('Liste.md', 'neu offline', 3);
  assert.deepEqual(r, { ok: true, rev: 3, merged: false, queued: true }, 'offline the change waits instead of failing again and again');
  assert.ok((mem.e.get(`ops:${V}`) ?? '').includes('neu offline'), 'the change is in the stored queue (survives a restart)');
  const again = await src.save('Liste.md', 'neu offline, weiter', 3);
  assert.deepEqual(again, { ok: true, rev: 3, merged: false, queued: true }, 'typing on keeps the base revision (0 would make the next online save a conflict)');
  const ops = JSON.parse(mem.e.get(`ops:${V}`) ?? '[]') as { kind: string; content: string; baseRev: number }[];
  assert.equal(ops.length, 1, 'typing on updates the waiting step, no second one');
  assert.equal(ops[0]?.content, 'neu offline, weiter');
  // Back online: the step goes to the server on its base revision.
  server = async (method, path) => method === 'PUT' && path === `/v3/vaults/${V}/notes` ? ok({ id: X, path: 'Liste.md', rev: 4 }) : { status: 200, body: JSON.stringify({ rev: 4, changes: [] }) };
  await src.changes(0);
  const put = sent.filter((s) => s.method === 'PUT' && s.body.includes('weiter'));
  assert.ok(put.length >= 1 && put.at(-1)!.body.includes('"baseRev":3'), `sent on its base: ${put.map((s) => s.body).join(' | ')}`);
  assert.ok(!(mem.e.get(`ops:${V}`) ?? '[]').includes('weiter'), 'gone from the queue once on the server');
});
