import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '../src/app/vaults.js';
import { BaseFailure } from '../src/app/bases.js';
import { FAST, boot, destroyPeers, type Booted, type Client } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Independent review 6.7c, server side. Tests named R67C-n fail on the reviewed commit (fe69509) because of the finding
 * named in them; tests named "control" pass and document attacks that are blocked.
 */

/** How long a cheap request of somebody else waits while `slow` runs (the server runs in this process). */
async function waitOfOthers(b: Booted, slow: () => Promise<unknown>): Promise<{ other: number; slowMs: number }> {
  const t0 = Date.now();
  const running = slow().then(() => Date.now() - t0);
  await new Promise((r) => setTimeout(r, 300));
  const r = await b.call(b.owner, 'GET', '/v3/vaults');
  assert.equal(r.status, 200);
  const other = Date.now() - t0 - 300;
  return { other, slowMs: await running };
}

async function teamWithReader(b: Booted, role: 'reader' | 'editor' = 'reader') {
  const bea = await b.member('Bea');
  const v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, bea.userId, role);
  return { v, bea };
}

/** The raw body of a request (for its size). */
async function raw(b: Booted, c: Client, method: string, path: string, body: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(b.base + path, { method, headers: { 'content-type': 'application/json', ...b.headers(c) }, body: JSON.stringify(body) });
  return { status: res.status, text: await res.text() };
}

// ---------------------------------------------------------------- R67C-1

test('R67C-1: a reader\'s POST /base with one long line blocks every other request of every person', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b);
    // 60 KB of the allowed 256 KB; yaml.ts keyOf() is quadratic in the spaces of a line without a colon.
    const source = `a${' '.repeat(60_000)}b`;
    const { other, slowMs } = await waitOfOthers(b, () => b.call(bea, 'POST', `/v3/vaults/${v}/base`, { source }));
    assert.ok(slowMs < 2000, `POST /base took ${slowMs} ms (evaluation limit 1.5 s); a GET of the owner waited ${other} ms`);
    assert.ok(other < 1000, `GET /v3/vaults of the owner waited ${other} ms`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- R67C-2

test('R67C-2: an editor\'s note with inline-field bait blocks the server on the next DQL query of anybody', async () => {
  const b = await boot(FAST);
  try {
    const { v } = await teamWithReader(b, 'editor');
    // 1.2 MB note (6 MB allowed), written by any editor; the owner's dataview block runs a DQL query.
    const bait = `[a:: ${' '.repeat(495)}`.repeat(2400);
    assert.ok((await b.service.notes.write(null, v, 'Bait.md', bait, null)).ok);
    const { other, slowMs } = await waitOfOthers(b, () => b.call(b.owner, 'POST', `/v3/vaults/${v}/dql`, { q: 'LIST' }));
    assert.ok(slowMs < 2000, `POST /dql took ${slowMs} ms (evaluation limit 1.5 s); a GET waited ${other} ms`);
    assert.ok(other < 1000, `GET /v3/vaults waited ${other} ms`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- R67C-3

test('R67C-3: a reader\'s POST /base answers with ~120 MB of JSON (columns x rows x 100 000 characters, no total limit)', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b);
    for (let i = 0; i < 12; i++) assert.ok((await b.service.notes.write(null, v, `N${i}.md`, 'x\n', null)).ok);
    const order = Array.from({ length: 100 }, () => 'formula.big').join(', ');
    const source = `formulas:\n  big: '"x".repeat(99000)'\nviews:\n  - type: table\n    order: [${order}]\n`;
    const r = await raw(b, bea, 'POST', `/v3/vaults/${v}/base`, { source });
    // The memory budget of one evaluation is 64 M characters; the answer is built after the budget, outside metered().
    assert.ok(r.status !== 200 || r.text.length <= 64_000_000, `status ${r.status}, answer of ${r.text.length} characters`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- R67C-5

test('R67C-5: CSV export of a property "Bericht;=…" keeps a live formula for spreadsheets that split at ";"', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b);
    assert.ok((await b.service.notes.write(null, v, 'A.md', '---\ntitle: Bericht;=HYPERLINK(A1;A2)\n---\n', null)).ok);
    const r = await raw(b, bea, 'POST', `/v3/vaults/${v}/base`, { source: 'views:\n  - type: table\n    order: [title]\n', format: 'csv' });
    assert.equal(r.status, 200);
    const line = r.text.split('\r\n')[1] ?? '';
    assert.ok((line.startsWith('"') && line.endsWith('"')) || !/;\s*[=+\-@]/.test(line), `CSV line: ${line}`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- R67C-6

test('R67C-6: POST /notes/<id>/property with U+2028 in the value makes every other property of the note vanish', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b, 'editor');
    assert.ok((await b.service.notes.write(null, v, 'A.md', '---\ntitle: a\nstatus: open\n---\nbody\n', null)).ok);
    const id = b.service.vaults.store(v).get('A.md')?.id ?? '';
    const set = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${id}/property`, { name: 'title', value: 'Zeile 1 Zeile 2' });
    assert.equal(set.status, 200);
    const P: Principal = { userId: bea.userId, keyId: 'k', claude: false };
    const r = b.service.bases.run(P, v, { source: 'views:\n  - type: table\n    order: [status]\n' });
    assert.equal(r.rows[0]?.cells[0]?.text, 'open', `status after the edit: ${JSON.stringify(r.rows[0]?.cells[0])}`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- controls

test('control: property and task edits on a hidden note answer exactly like a missing note; a reader gets 403', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b, 'editor');
    assert.ok((await b.service.notes.write(null, v, 'Geheim/G.md', '---\nx: 1\n---\n- [ ] t\n', null)).ok);
    assert.ok((await b.service.notes.write(null, v, 'Lesen/L.md', '---\nx: 1\n---\n- [ ] t\n', null)).ok);
    await b.service.vaults.setRule(v, bea.userId, { folder: 'Geheim' }, 'none');
    await b.service.vaults.setRule(v, bea.userId, { folder: 'Lesen' }, 'reader');
    const hidden = b.service.vaults.store(v).get('Geheim/G.md')?.id ?? '';
    const readOnly = b.service.vaults.store(v).get('Lesen/L.md')?.id ?? '';
    const missing = 'f'.repeat(hidden.length);
    for (const [route, body] of [['property', { name: 'x', value: 2 }], ['property', { name: 'x', remove: true }], ['task', { line: 3, text: 't', done: true }], ['task', { line: 9, text: 'zzz', done: true }]] as const) {
      const h = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${hidden}/${route}`, body);
      const m = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${missing}/${route}`, body);
      assert.equal(h.status, m.status, `${route} ${JSON.stringify(body)}`);
      assert.equal(JSON.stringify(h.body), JSON.stringify(m.body));
    }
    const ro = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${readOnly}/property`, { name: 'x', value: 2 });
    assert.equal(ro.status, 403);
    assert.equal(b.service.vaults.store(v).get('Geheim/G.md')?.content, '---\nx: 1\n---\n- [ ] t\n');
    assert.equal(b.service.vaults.store(v).get('Lesen/L.md')?.content, '---\nx: 1\n---\n- [ ] t\n');
  } finally {
    await b.close();
  }
});

test('control: DQL FROM a hidden folder / link, Tasks over hidden paths and `this` of a hidden note show nothing', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await teamWithReader(b);
    assert.ok((await b.service.notes.write(null, v, 'Geheim/Gehalt.md', '---\nbetrag: 5000\n---\n- [ ] kuendigen 📅 2024-01-01\n[[Plan]]\nfeld:: geheim\n', null)).ok);
    assert.ok((await b.service.notes.write(null, v, 'Plan.md', 'plan [[Gehalt]]\n', null)).ok);
    await b.service.vaults.setRule(v, bea.userId, { folder: 'Geheim' }, 'none');
    const P: Principal = { userId: bea.userId, keyId: 'k', claude: false };
    const flat = (x: unknown): string => JSON.stringify(x);
    for (const q of ['TABLE betrag FROM "Geheim"', 'LIST FROM [[Gehalt]]', 'LIST FROM outgoing([[Plan]])', 'TABLE file.inlinks, file.outlinks, feld', 'TASK', 'TABLE length(file.inlinks) FROM [[Plan]]']) {
      const s = flat(b.service.bases.dql(P, v, q, 'Geheim/Gehalt.md'));
      for (const w of ['Geheim', '5000', 'kuendigen', 'geheim']) assert.ok(!s.includes(w), `${q}: ${w} in ${s}`);
    }
    for (const q of ['path includes geheim', 'not done', 'due before 2030-01-01']) {
      const s = flat(b.service.bases.tasks(P, v, q));
      assert.ok(!s.includes('kuendigen'), `${q}: ${s}`);
    }
    // Errors of a base over a hidden file are the same as for a missing file.
    const e1 = flat(b.service.bases.run(P, v, { source: "formulas:\n  f: 'file(\"Geheim/Gehalt.md\").properties.betrag.round()'\nviews:\n  - type: table\n    order: [formula.f]\n" }));
    const e2 = flat(b.service.bases.run(P, v, { source: "formulas:\n  f: 'file(\"Nirgends/Gehalt.md\").properties.betrag.round()'\nviews:\n  - type: table\n    order: [formula.f]\n" }));
    assert.equal(e1, e2);
    // A hidden .base file by path: 404 like a missing one.
    assert.ok((await b.service.notes.write(null, v, 'Geheim/G.base', 'views:\n  - type: table\n', null)).ok);
    let c1: unknown = null;
    let c2: unknown = null;
    try { b.service.bases.run(P, v, { path: 'Geheim/G.base' }); } catch (e) { c1 = e; }
    try { b.service.bases.run(P, v, { path: 'Geheim/X.base' }); } catch (e) { c2 = e; }
    assert.ok(c1 instanceof BaseFailure && c2 instanceof BaseFailure && c1.code === c2.code && c1.message === c2.message);
  } finally {
    await b.close();
  }
});

test('control: the new routes refuse a cross-origin browser request (CSRF)', async () => {
  const b = await boot(FAST);
  try {
    // No cookie session in the harness; a bearer request without Origin is the app. A browser request with a foreign
    // Origin and no bearer is refused before the route runs.
    const v = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const res = await fetch(`${b.base}/v3/vaults/${v}/base`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: 'bsa_session=x' }, body: JSON.stringify({ source: '' }) });
    assert.ok(res.status === 401 || res.status === 403, String(res.status));
  } finally {
    await b.close();
  }
});
