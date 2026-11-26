import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QueryError, runQuery, type QueryDoc } from '@backsaide/core';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { QueryBusy, QueryService } from '../src/app/query.js';
import type { Principal } from '../src/app/vaults.js';
import { Service } from '../src/service.js';
import { searchCommand } from '../src/cli.js';

/**
 * Search on the server (6.4): rights filter (hidden notes leave no hit, no snippet, no count, no trace in relevance),
 * Claude's own rules, protection against catastrophic regular expressions (time limit, budget per person), REST /query,
 * MCP `query`, CLI `search`, and the time for 10,000 notes.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot(query?: { timeMs?: number; budgetMs?: number; windowMs?: number }) {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-q-')), ...(query ? { query } : {}) });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const owner = service.users.owner().id;
  const keyId = ((await service.authenticate(first.token, '127.0.0.1')) as { tokenId: string }).tokenId;
  return { service, token: first.token, owner, keyId };
}

async function serve(service: Service): Promise<string> {
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

/** A shared vault: Bea reads it, but not the folder "Geheim" and not one single note. */
async function team() {
  const b = await boot();
  const { service, owner } = b;
  const bea = await service.createUser('Bea', 'member');
  const v = (await service.vaults.create('Team', 'shared', owner)).id;
  await service.vaults.setMember(v, bea.id, 'reader');
  const put = async (path: string, content: string) => {
    const r = await service.notes.write(null, v, path, content, null);
    assert.ok(r.ok);
    return r.note;
  };
  await put('Plan.md', '---\nstatus: offen\nbudget: 3\n---\nGemeinsam planen. Das Projekt läuft. #projekt\n- [ ] gemeinsam anrufen\n');
  await put('Notizen/Treffen.md', 'Gemeinsam treffen wir uns am Montag.\n');
  await put('Geheim/Gehalt.md', '---\nstatus: geheim\nbudget: 99\n---\nGemeinsam geheimwort Gehalt 5000. #projekt #vertraulich\n- [ ] gemeinsam kündigen\n');
  await put('Geheim/Unter/Tief.md', 'gemeinsam gemeinsam gemeinsam geheimwort\n');
  const single = await put('Einzeln.md', 'Gemeinsam, aber nur für den Besitzer. geheimwort\n');
  await service.vaults.setRule(v, bea.id, { folder: 'Geheim' }, 'none');
  await service.vaults.setRule(v, bea.id, { noteId: single.id }, 'none');
  const P = (userId: string): Principal => ({ userId, keyId: 'test', claude: false });
  return { ...b, v, bea: P(bea.id), own: P(owner) };
}

const paths = (r: { hits: { path: string }[] }): string[] => r.hits.map((h) => h.path).sort();

test('rights: hidden notes give no hit, no snippet, no count, in every operator', async () => {
  const { service, v, bea, own } = await team();
  const q = (p: Principal, text: string) => service.query.run(p, v, { q: text, limit: 1000 });
  assert.deepEqual(paths(await q(own, 'gemeinsam')), ['Einzeln.md', 'Geheim/Gehalt.md', 'Geheim/Unter/Tief.md', 'Notizen/Treffen.md', 'Plan.md']);
  const seen = await q(bea, 'gemeinsam');
  assert.deepEqual(paths(seen), ['Notizen/Treffen.md', 'Plan.md']);
  assert.equal(seen.total, 2, 'the total counts only what Bea may read');
  for (const text of ['geheimwort', 'Gehalt', 'path:Geheim', 'file:Tief', 'tag:#vertraulich', '[status:geheim]', '[budget:>50]', 'task:kündigen', 'line:(geheimwort gehalt)', 'block:(gehalt 5000)', 'section:(geheimwort)', '/geheim\\w+/', 'content:"nur für den Besitzer"', 'Einzeln']) {
    const r = await q(bea, text);
    assert.equal(r.total, 0, `${text}: nothing for Bea`);
    assert.ok((await q(own, text)).total > 0, `${text}: the owner finds it (the test searches for something real)`);
  }
  // Snippets of visible notes never carry hidden text, and negations over hidden notes do not reveal them.
  const all = JSON.stringify(await q(bea, 'gemeinsam OR geheimwort OR -xyz'));
  for (const secret of ['geheimwort', 'Gehalt', '5000', 'vertraulich', 'Geheim/', 'Einzeln', 'kündigen']) assert.ok(!all.includes(secret), `no trace of ${secret}`);
});

test('rights: relevance numbers are the same as in a vault holding only the visible notes', async () => {
  const { service, v, bea } = await team();
  const r = await service.query.run(bea, v, { q: 'gemeinsam OR planen', sort: 'relevance' });
  const visible: QueryDoc[] = service.notes.list(bea, v).map((n) => ({ path: n.path, content: n.content, mtime: Date.parse(n.updatedAt), ctime: Date.parse(n.createdAt) }));
  const alone = runQuery('gemeinsam OR planen', visible, { sort: 'relevance' });
  assert.deepEqual(r.hits.map((h) => [h.path, h.score]), alone.hits.map((h) => [h.path, h.score]));
});

test('Claude: the connection\'s own folder rules cut the search down too (MCP query)', async () => {
  const { service, token, keyId } = await boot();
  const pv = service.ownerVault;
  for (const [p, c] of [['Offen.md', 'Einkauf: Milch'], ['Privat/Tagebuch.md', 'Einkauf heimlich'], ['Privat/Arzt.md', 'Termin Einkauf']] as const) assert.ok((await service.notes.write(null, pv, p, c, null)).ok);
  await service.vaults.setClaudeRule(keyId, pv, 'Privat', 'none');
  const base = await serve(service);
  let n = 0;
  const tool = async (args: Record<string, unknown>) => {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: 'query', arguments: args } }) });
    const body = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { error: body.result.isError === true, text: body.result.content[0]?.text ?? '' };
  };
  const r = await tool({ query: 'einkauf' });
  assert.equal(r.error, false);
  assert.match(r.text, /^1 note matches/);
  assert.match(r.text, /Offen\.md/);
  assert.doesNotMatch(r.text, /Privat|heimlich|Termin/);
  assert.match((await tool({ query: 'heimlich' })).text, /^No matches/);
  assert.match((await tool({ query: 'path:Privat' })).text, /^No matches/);
  const bad = await tool({ query: '/(/' });
  assert.equal(bad.error, true);
  assert.match(bad.text, /Invalid search/);
  // The tool is announced as read-only.
  const list = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }) });
  const tools = ((await list.json()) as { result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] } }).result.tools;
  assert.equal(tools.find((t) => t.name === 'query')?.annotations?.readOnlyHint, true);
});

test('ReDoS: a catastrophic regex is stopped by the time limit, the server stays responsive', async () => {
  const { service, owner } = await boot({ timeMs: 300 });
  const pv = service.ownerVault;
  // (a+)+$ against "aaaa…b" backtracks exponentially in JavaScript's engine.
  assert.ok((await service.notes.write(null, pv, 'Falle.md', `${'a'.repeat(40)}b`, null)).ok);
  const p: Principal = { userId: owner, keyId: 'k', claude: false };
  const t0 = Date.now();
  await assert.rejects(service.query.run(p, pv, { q: '/(a+)+$/' }), (e: unknown) => e instanceof QueryError && e.code === 'timeout');
  const took = Date.now() - t0;
  assert.ok(took < 2000, `stopped after ${took} ms`);
  // Other evil patterns of the usual lists.
  for (const evil of ['/(a|a)*$/', '/(a|aa)+$/', '/(.*a){20}/', '/^(a+)+b$/']) {
    const s = Date.now();
    try {
      await service.query.run(p, pv, { q: evil });
    } catch (e) {
      assert.ok(e instanceof QueryError && e.code === 'timeout', `${evil}: ${String(e)}`);
    }
    assert.ok(Date.now() - s < 2000, `${evil} ended in time`);
  }
  // After the timeouts a normal search works at once.
  assert.equal((await service.query.run(p, pv, { q: 'b' })).total, 1);
});

test('ReDoS over HTTP: 422 query_timeout, then 429 when the person\'s budget is used up; other people go on', async () => {
  const { service, token } = await boot({ timeMs: 200, budgetMs: 500, windowMs: 60_000 });
  const pv = service.ownerVault;
  assert.ok((await service.notes.write(null, pv, 'Falle.md', `${'a'.repeat(40)}b`, null)).ok);
  const base = await serve(service);
  const get = (q: string) => fetch(`${base}/v3/vaults/${pv}/query?q=${encodeURIComponent(q)}`, { headers: { authorization: `Bearer ${token}` } }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }));
  const first = await get('/(a+)+$/');
  assert.equal(first.status, 422);
  assert.equal(first.body.error, 'query_timeout');
  let status = 0;
  for (let i = 0; i < 6 && status !== 429; i++) status = (await get('/(a+)+$/')).status;
  assert.equal(status, 429, 'the budget per person ends a series of expensive searches');
  // Health of the server: other routes answer right away.
  const t0 = Date.now();
  const health = await fetch(`${base}/v2/health`);
  assert.equal(health.status, 200);
  assert.ok(Date.now() - t0 < 500);
  // Another person has their own budget.
  const q = service.query as QueryService;
  await assert.doesNotReject(q.run({ userId: 'someone-else', keyId: 'k', claude: false }, pv, { q: 'b' }));
  await assert.rejects(q.run({ userId: service.users.owner().id, keyId: 'k', claude: false }, pv, { q: '/b/' }), (e: unknown) => e instanceof QueryBusy, 'a further regex search of the owner waits (6.5: the time is reserved up front)');
});

test('REST /query: syntax, sort, limit, case, snippets; bad queries are 400; /search stays as a plain phrase search', async () => {
  const { service, token } = await boot();
  const pv = service.ownerVault;
  for (const [p, c] of [['A.md', 'Apfel und Birne'], ['B.md', 'apfel'], ['C.md', 'Birne "Apfel" (x']] as const) assert.ok((await service.notes.write(null, pv, p, c, null)).ok);
  const base = await serve(service);
  const get = (path: string) => fetch(`${base}/v3/vaults/${pv}${path}`, { headers: { authorization: `Bearer ${token}` } }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }));
  const r = await get(`/query?q=${encodeURIComponent('apfel -birne')}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 1);
  const hits = r.body.hits as { path: string; snippets: { text: string; ranges: [number, number][] }[] }[];
  assert.equal(hits[0]?.path, 'B.md');
  assert.deepEqual(hits[0]?.snippets[0], { line: 0, text: 'apfel', ranges: [[0, 5]] });
  assert.equal((await get(`/query?q=${encodeURIComponent('Apfel')}&case=1`)).body.total, 2);
  assert.deepEqual(((await get(`/query?q=apfel&sort=name-desc&limit=2`)).body.hits as { path: string }[]).map((h) => h.path), ['C.md', 'B.md']);
  const bad = await get(`/query?q=${encodeURIComponent('/(/')}`);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'bad_query');
  assert.equal((await get(`/query?q=${encodeURIComponent('x'.repeat(1001))}`)).status, 400);
  // /search of 6.0: a phrase, special characters are text.
  const s = await get(`/search?q=${encodeURIComponent('"Apfel" (x')}`);
  assert.deepEqual((s.body.hits as { path: string }[]).map((h) => h.path), ['C.md']);
});

test('CLI search: query against a running server, vault by name, JSON output', async () => {
  const { service, token, owner } = await boot();
  const pv = service.ownerVault;
  assert.ok((await service.notes.write(null, pv, 'Rezepte/Kuchen.md', 'Mehl und Zucker\n- [ ] Mehl kaufen', null)).ok);
  const team = (await service.vaults.create('Team', 'shared', owner)).id;
  assert.ok((await service.notes.write(null, team, 'Team.md', 'Mehl im Team', null)).ok);
  const base = await serve(service);
  const lines: string[] = [];
  const env = { BACKSAIDE_URL: base, BACKSAIDE_TOKEN: token };
  assert.equal(await searchCommand(['task-todo:mehl'], env, (l) => lines.push(l)), 0);
  assert.deepEqual(lines, ['1 note in "Notizen"', 'Rezepte/Kuchen.md', '  2: - [ ] Mehl kaufen']);
  lines.length = 0;
  assert.equal(await searchCommand(['mehl', '--vault', 'team', '--json'], env, (l) => lines.push(l)), 0);
  assert.deepEqual((JSON.parse(lines[0] ?? '{}') as { hits: { path: string }[] }).hits.map((h) => h.path), ['Team.md']);
  assert.equal(await searchCommand(['/(/'], env, () => undefined), 1);
  assert.equal(await searchCommand([], env, () => undefined), 2);
  assert.equal(await searchCommand(['x', '--vault', 'gibtsnicht'], env, () => undefined), 1);
});

