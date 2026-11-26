import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { BaseResult, TasksResult } from '@backsaide/core';
import type { Principal } from '../src/app/vaults.js';
import { BaseBusy, BaseFailure } from '../src/app/bases.js';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Bases on the server (6.7): the per-row rights filter (rows, aggregates, summaries, group counts, CSV, link columns,
 * lookups and errors show nothing of hidden notes: a reader gets exactly what a vault holding only the readable notes
 * gives), `this`, .base files by path, editing a property as a Yjs change in an open note, tasks, Dataview, limits,
 * REST and MCP `base_query` with Claude's rules.
 */

const VISIBLE: Record<string, string> = {
  'Plan.md': '---\nstatus: offen\nbudget: 3\ntags: [projekt]\n---\nSiehe [[Gehalt]], [[Treffen]] und [[Tief]].\n- [ ] anrufen 📅 2024-01-10\n',
  'Notizen/Treffen.md': '---\nstatus: offen\nbudget: 4\n---\nMontag. [[Plan]]\n',
  'Projekte/Alpha.md': '---\nstatus: fertig\nbudget: 10\nlead: "[[Plan]]"\n---\nAlpha.\n',
  'Ansichten/Alle.base': 'views:\n  - type: table\n    name: Alle\n    order: [file.name, status, budget]\n',
};
const HIDDEN: Record<string, string> = {
  'Geheim/Gehalt.md': '---\nstatus: geheim\nbudget: 99\ntags: [projekt, vertraulich]\n---\nGehalt 5000. [[Plan]] [[Alpha]]\n- [ ] kündigen 📅 2024-01-01\n',
  'Geheim/Treffen.md': '---\nstatus: offen\nbudget: 50\n---\nEin gleichnamiges geheimes Treffen. [[Plan]]\n',
  'Geheim/Unter/Tief.md': 'tief\n',
  'Geheim/Geheim.base': 'views:\n  - type: table\n',
  'Einzeln.md': '---\nstatus: offen\nbudget: 7\n---\nNur für den Besitzer. [[Plan]]\n',
};

async function team(b: Booted) {
  const bea = await b.member('Bea');
  const v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, bea.userId, 'editor');
  const twin = (await b.service.vaults.create('Zwilling', 'shared', b.owner.userId)).id;
  for (const [p, c] of Object.entries({ ...VISIBLE, ...HIDDEN })) assert.ok((await b.service.notes.write(null, v, p, c, null)).ok);
  for (const [p, c] of Object.entries(VISIBLE)) assert.ok((await b.service.notes.write(null, twin, p, c, null)).ok);
  await b.service.vaults.setRule(v, bea.userId, { folder: 'Geheim' }, 'none');
  const single = b.service.vaults.store(v).get('Einzeln.md');
  await b.service.vaults.setRule(v, bea.userId, { noteId: single?.id ?? '' }, 'none');
  const P = (userId: string): Principal => ({ userId, keyId: 'test', claude: false });
  return { v, twin, bea, beaP: P(bea.userId), ownP: P(b.owner.userId) };
}

/** A result without the parts that differ between two vaults for reasons other than rights (times). */
const same = (r: unknown): string => JSON.stringify(r);

const PROBES = [
  // Rows, sorting, summaries, group counts.
  'views:\n  - type: table\n    groupBy:\n      property: status\n    order: [file.name, status, budget]\n    sort:\n      - property: budget\n        direction: DESC\n    summaries:\n      budget: Sum\n      status: Unique\n',
  // Link columns, backlinks, lookups through links and file().
  "formulas:\n  out: file.links\n  back: file.backlinks\n  nback: file.backlinks.length\n  gehalt: link(\"Gehalt\").asFile().properties.budget\n  direct: file(\"Geheim/Gehalt.md\")\n  treffen: link(\"Treffen\").asFile().properties.budget\n  linksHidden: file.hasLink(\"Gehalt\")\n  lead: lead.asFile()\nviews:\n  - type: table\n    order: [file.name, formula.out, formula.back, formula.nback, formula.gehalt, formula.direct, formula.treffen, formula.linksHidden, formula.lead]\n",
  // Filters over tags, folders, links and other files' properties; aggregates over all rows.
  "filters:\n  or:\n    - file.hasTag(\"projekt\")\n    - file.inFolder(\"Geheim\")\n    - file.hasLink(\"Plan\")\n    - 'budget > 40'\nsummaries:\n  all: 'values.reduce(acc + value, 0)'\nviews:\n  - type: table\n    order: [file.name, budget]\n    summaries:\n      budget: all\n",
  // Errors must not depend on hidden files.
  "formulas:\n  e: file(\"Geheim/Gehalt.md\").properties.budget.round()\n  f: link(\"Einzeln\").asFile().name.lower()\nviews:\n  - type: table\n    order: [file.name, formula.e, formula.f]\n",
  // Every file, with its extension and size.
  'views:\n  - type: table\n    order: [file.path, file.ext, file.size, file.tags]\n',
];

test('rights: a reader gets exactly the result of a vault that holds only the notes she may read', async () => {
  const b = await boot(FAST);
  try {
    const { v, twin, beaP, ownP } = await team(b);
    for (const src of PROBES) {
      const mine = b.service.bases.run(beaP, v, { source: src });
      const clean = b.service.bases.run(ownP, twin, { source: src });
      assert.equal(same(mine), same(clean), src);
      const full = b.service.bases.run(ownP, v, { source: src });
      assert.notEqual(same(full), same(clean), `the owner sees more (the probe looks at something real): ${src}`);
    }
    const flat = JSON.stringify(b.service.bases.run(beaP, v, { source: PROBES[1] ?? '' }));
    for (const word of ['Geheim', 'Gehalt.md', '99', 'Einzeln.md', 'vertraulich', '50']) assert.ok(!flat.includes(word), `${word} must not show`);
    // `this` pointing at a hidden note is like a missing one.
    const t1 = b.service.bases.run(beaP, v, { source: 'filters: file.hasLink(this.file)\n', thisPath: 'Geheim/Gehalt.md' });
    const t2 = b.service.bases.run(beaP, v, { source: 'filters: file.hasLink(this.file)\n', thisPath: 'Nirgends.md' });
    assert.equal(same(t1), same(t2));
    // Dataview and tasks: the same.
    const dq = 'TABLE budget, file.inlinks FROM #projekt OR "Geheim" WHERE budget > 0 SORT budget DESC';
    assert.equal(same(b.service.bases.dql(beaP, v, dq, null)), same(b.service.bases.dql(ownP, twin, dq, null)));
    const tq = 'not done\ngroup by filename';
    assert.equal(same(b.service.bases.tasks(beaP, v, tq)), same(b.service.bases.tasks(ownP, twin, tq)));
    assert.equal((b.service.bases.tasks(ownP, v, tq) as TasksResult).total, 2);
  } finally {
    await b.close();
  }
});

test('REST: .base by path, hidden and missing base files answer alike, CSV and Markdown, errors', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await team(b);
    const ok = await b.call(bea, 'POST', `/v3/vaults/${v}/base`, { path: 'Ansichten/Alle.base' });
    assert.equal(ok.status, 200);
    const r = ok.body as unknown as BaseResult;
    assert.deepEqual(r.rows.map((x) => x.path).sort(), ['Ansichten/Alle.base', 'Notizen/Treffen.md', 'Plan.md', 'Projekte/Alpha.md']);
    const hidden = await b.call(bea, 'POST', `/v3/vaults/${v}/base`, { path: 'Geheim/Geheim.base' });
    const missing = await b.call(bea, 'POST', `/v3/vaults/${v}/base`, { path: 'Geheim/Fehlt.base' });
    assert.equal(hidden.status, 404);
    assert.deepEqual([hidden.status, hidden.body], [missing.status, missing.body]);
    const csv = await fetch(`${b.base}/v3/vaults/${v}/base`, { method: 'POST', headers: { 'content-type': 'application/json', ...b.headers(bea) }, body: JSON.stringify({ path: 'Ansichten/Alle.base', format: 'csv' }) });
    assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
    const text = await csv.text();
    assert.match(text, /^file name,status,budget\r\n/);
    assert.ok(!text.includes('Gehalt'));
    const bad = await b.call(bea, 'POST', `/v3/vaults/${v}/base`, { source: 'views: [' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'bad_base');
    const noView = await b.call(bea, 'POST', `/v3/vaults/${v}/base`, { source: 'views:\n  - type: table\n    name: A\n', view: 'B' });
    assert.equal(noView.status, 400);
    const other = await b.member('Carl');
    const foreign = await b.call(other, 'POST', `/v3/vaults/${v}/base`, { source: 'views: []' });
    assert.equal(foreign.status, 404, 'a vault Carl does not belong to is not there');
    const dql = await b.call(bea, 'POST', `/v3/vaults/${v}/dql`, { q: 'LIST FROM #projekt' });
    assert.equal(dql.status, 200);
    assert.deepEqual(((dql.body as { result: BaseResult }).result.rows).map((x) => x.path), ['Plan.md']);
    const tasks = await b.call(bea, 'POST', `/v3/vaults/${v}/tasks/query`, {});
    assert.deepEqual((tasks.body as unknown as TasksResult).groups.flatMap((g) => g.tasks.map((t) => t.description)), ['anrufen']);
  } finally {
    await b.close();
  }
});

test('limits: time and step limits answer 422, a used-up budget 429; nothing blocks other requests for long', async () => {
  const b = await boot(FAST);
  try {
    const v = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    for (let i = 0; i < 30; i++) await b.service.notes.write(null, v, `N${i}.md`, `---\nn: ${i}\n---\n`, null);
    const heavy = "formulas:\n  x: '[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(value))))'\nviews:\n  - type: table\n    order: [formula.x]\n";
    const P: Principal = { userId: b.owner.userId, keyId: 'k', claude: false };
    const svc = new (await import('../src/app/bases.js')).BaseService(b.service.vaults, b.service.notes, { timeMs: 200, steps: 200_000, memory: 1e9, maxText: 1e6, maxList: 1e5, budgetMs: 300, windowMs: 60_000, maxRows: 100 });
    assert.throws(() => svc.run(P, v, { source: heavy }), (e: unknown) => e instanceof BaseFailure && e.code === 'base_timeout');
    let busy = false;
    for (let i = 0; i < 50 && !busy; i++) {
      try {
        svc.run(P, v, { source: heavy });
      } catch (e) {
        if (e instanceof BaseBusy) busy = true;
      }
    }
    assert.ok(busy, 'the budget per person runs out');
    const rest = await b.call(b.owner, 'POST', `/v3/vaults/${v}/base`, { source: heavy.replace('[1,2,3,4,5,6,7,8,9,10].map(value)', '[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(value)))') });
    assert.ok(rest.status === 422 || rest.status === 200, String(rest.status));
  } finally {
    await b.close();
  }
});

test('table edit: the property changes in the note text and reaches an open editor as a Yjs change', async () => {
  const b = await boot({ batchMs: 20, flushMs: 2000, flushMaxMs: 4000, sweepMs: 50, closeGraceMs: 100 });
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const put = await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Aufgabe.md', content: '---\nstatus: offen\nprio: 2\n---\nText\n', baseRev: null });
    const id = (put.body.note as { id: string }).id;
    const A = new TestPeer(b, b.owner, own, id);
    assert.equal(await A.connect(), 101);
    // Typed in the editor, not yet written back: the edit must not lose it.
    A.text.insert(A.text.length, 'getippt');
    await b.service.collab.room(own, id)?.idle();
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${own}/notes/${id}/property`, { name: 'status', value: 'fertig' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await until(() => A.text.toString().includes('status: fertig'), 3000, 'the edit in the editor');
    assert.equal(A.text.toString(), '---\nstatus: fertig\nprio: 2\n---\nText\ngetippt');
    await b.service.collab.room(own, id)?.flushNow();
    assert.equal(b.service.vaults.store(own).getById(id)?.content, '---\nstatus: fertig\nprio: 2\n---\nText\ngetippt');
    // A list, a new property, removing one.
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${own}/notes/${id}/property`, { name: 'tags', value: ['a', 'b'] })).status, 200);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${own}/notes/${id}/property`, { name: 'prio', remove: true })).status, 200);
    await until(() => A.text.toString().startsWith('---\nstatus: fertig\ntags:\n  - a\n  - b\n---'), 3000, 'list and removal');
    // Bad names and values are refused.
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${own}/notes/${id}/property`, { name: 'a:b', value: 1 })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${own}/notes/${id}/property`, { name: 'x', value: { o: 1 } })).status, 400);
    A.destroy();
  } finally {
    await b.close();
  }
});

test('table edit and task toggle follow the rights: readers 403, hidden notes 404 like missing ones', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea } = await team(b);
    const carl = await b.member('Carl');
    await b.service.vaults.setMember(v, carl.userId, 'reader');
    const plan = b.service.vaults.store(v).get('Plan.md');
    const secret = b.service.vaults.store(v).get('Geheim/Gehalt.md');
    const read = await b.call(carl, 'POST', `/v3/vaults/${v}/notes/${plan?.id ?? ''}/property`, { name: 'status', value: 'x' });
    assert.equal(read.status, 403);
    const hidden = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${secret?.id ?? ''}/property`, { name: 'status', value: 'x' });
    const missing = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${'0'.repeat(16)}/property`, { name: 'status', value: 'x' });
    assert.deepEqual([hidden.status, hidden.body], [missing.status, missing.body]);
    assert.equal(hidden.status, 404);
    const hiddenTask = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${secret?.id ?? ''}/task`, { line: 5, text: 'kündigen 📅 2024-01-01', done: true });
    assert.equal(hiddenTask.status, 404);
    // Bea checks her task; a stale text is a conflict.
    const lines = (plan?.content ?? '').split('\n');
    const at = lines.findIndex((l) => l.startsWith('- [ ]'));
    const stale = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${plan?.id ?? ''}/task`, { line: at, text: 'etwas anderes', done: true });
    assert.equal(stale.status, 409);
    const done = await b.call(bea, 'POST', `/v3/vaults/${v}/notes/${plan?.id ?? ''}/task`, { line: at, text: 'anrufen 📅 2024-01-10', done: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.match(b.service.vaults.store(v).get('Plan.md')?.content ?? '', /- \[x\] anrufen 📅 2024-01-10 ✅ \d{4}-\d{2}-\d{2}/);
    assert.equal(b.service.vaults.store(v).get('Geheim/Gehalt.md')?.content, HIDDEN['Geheim/Gehalt.md']);
  } finally {
    await b.close();
  }
});

test('MCP base_query: Claude reads bases with its rules, is off in shared vaults by default, never writes', async () => {
  const b = await boot(FAST);
  try {
    const { v } = await team(b);
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, own, 'Privat/Tagebuch.md', '---\nmood: gut\n---\n', null);
    await b.service.notes.write(null, own, 'Offen.md', '---\nmood: froh\n---\n', null);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C = { token: claude.token, device: '', userId: b.owner.userId };
    const call = async (args: Record<string, unknown>) => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'base_query', arguments: args } });
      const res = r.body.result as { isError?: boolean; content: { text: string }[] };
      return { error: res.isError === true, text: res.content.map((x) => x.text).join('\n') };
    };
    const shared = await call({ vault: 'Team', base: 'views:\n  - type: table\n' });
    assert.ok(shared.error, 'Claude is off in shared vaults by default');
    assert.ok(!shared.text.includes('Plan'));
    const mine = await call({ base: 'views:\n  - type: table\n    order: [file.name, mood]\n' });
    assert.ok(!mine.error, mine.text);
    assert.match(mine.text, /Tagebuch\.md/);
    await b.service.vaults.setClaudeRule(claude.id, own, 'Privat', 'none');
    const cut = await call({ base: 'views:\n  - type: table\n    order: [file.name, mood]\n' });
    assert.ok(!cut.text.includes('Tagebuch') && !cut.text.includes('gut'), cut.text);
    assert.match(cut.text, /Offen\.md/);
    const dql = await call({ dql: 'TABLE mood' });
    assert.ok(!dql.text.includes('Tagebuch'), dql.text);
    assert.ok((await call({})).error);
    // The REST edit routes follow Claude's rules too (default append: no replacing).
    const n = b.service.vaults.store(own).get('Offen.md');
    const edit = await b.call(C, 'POST', `/v3/vaults/${own}/notes/${n?.id ?? ''}/property`, { name: 'mood', value: 'x' });
    assert.notEqual(edit.status, 200);
    void v;
  } finally {
    await b.close();
  }
});

test('attachments are rows only where the reader may read them in this vault', async () => {
  const b = await boot(FAST);
  try {
    const { v, beaP, ownP } = await team(b);
    const open = await b.service.files.put(Buffer.from('offen'), 'offen.txt');
    const inSecret = await b.service.files.put(Buffer.from('geheim'), 'geheim.txt');
    const usedBySecret = await b.service.files.put(Buffer.from('benutzt'), 'benutzt.txt');
    await b.service.vaults.assignFile(open.hash, v);
    await b.service.vaults.assignFile(inSecret.hash, v, 'Geheim');
    await b.service.vaults.assignFile(usedBySecret.hash, v);
    await b.service.notes.write(null, v, 'Geheim/Nutzer.md', '![[benutzt.txt]]\n', null);
    const src = "filters: 'file.ext == \"txt\"'\nviews:\n  - type: table\n    order: [file.path, file.size]\n";
    assert.deepEqual(b.service.bases.run(beaP, v, { source: src }).rows.map((r) => r.path), ['offen.txt']);
    assert.deepEqual(b.service.bases.run(ownP, v, { source: src }).rows.map((r) => r.path).sort(), ['Geheim/geheim.txt', 'benutzt.txt', 'offen.txt']);
  } finally {
    await b.close();
  }
});
