import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

installDom();

/**
 * Independent review 6.4c, page side. Every test asserts the SECURE behaviour; the findings (todo on 42ad4bd) are fixed
 * in 6.5. See .planning/neuansatz/15-gegenkontrolle-6.4c.md.
 */

type Req = { method: string; url: string; body: Record<string, unknown> | null };
const sent: Req[] = [];
let answer: (r: Req) => { status: number; body: unknown } = () => ({ status: 599, body: {} });

(globalThis as unknown as { fetch: unknown }).fetch = async (url: string, init?: { method?: string; body?: string }) => {
  const r: Req = { method: init?.method ?? 'GET', url: String(url), body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null };
  sent.push(r);
  const a = answer(r);
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
};

const SHARED = { id: '1111111111111111', name: 'Team', kind: 'shared' as const, role: 'editor' as const, access: 'write' as const };
const PERSONAL = { id: '2222222222222222', name: 'Notizen', kind: 'personal' as const, role: 'owner' as const, access: 'admin' as const };

test('F1: keepCopy never creates a fresh note in the shared vault next to the original (it may carry rules of its own)', async () => {
  const { keepCopy } = await import('../src/workspace/offline.js');
  sent.length = 0;
  answer = (r) => ({ status: 200, body: { note: { id: 'abcdefabcdefabcd', path: String(r.body?.path ?? ''), rev: 1 } } });
  const at = await keepCopy(SHARED as never, PERSONAL as never, 'Projekt/Geheim.md', 'Alice offline: Gehalt 5000 fuer Carla');
  assert.ok(at);
  const fresh = sent.filter((r) => r.method === 'PUT' && r.url.includes(`/v3/vaults/${SHARED.id}/notes`) && r.body?.path !== 'Projekt/Geheim.md');
  assert.deepEqual(fresh.map((r) => r.body?.path), [], 'a copy in the shared vault must go through the original note (server checks its rules) or into the own vault');
});

test('F5: results of a regex `query` block do not survive the end of a session (the next person on the same tab)', async () => {
  const { blockResults, runBlock } = await import('../src/workspace/search.js');
  const { endSession, setNavigate } = await import('../src/session-end.js');
  const q = '/geh\w+/';
  const V = '3333333333333333';
  const ws = (who: string) => ({ who, source: { vault: { id: V, name: 'Team', kind: 'shared', role: 'reader', access: 'read' } } }) as never;
  // 6.5 (F2): a regex block runs only after a click.
  assert.deepEqual(blockResults(ws('A'), q, 'Plan.md'), { ask: true });
  // Person A (sees the folder "Geheim") clicks "Ausführen".
  answer = () => ({ status: 200, body: { hits: [{ path: 'Geheim/Gehalt.md', score: 0, pathRanges: [], snippets: [{ line: 3, text: 'Gehalt 5000 fuer Carla', ranges: [[0, 6]] }], matches: 1, mtime: 0, ctime: 0 }], total: 1 } });
  runBlock(V, q);
  assert.deepEqual(blockResults(ws('A'), q, 'Plan.md'), { pending: true });
  await tick(20);
  assert.ok(JSON.stringify(blockResults(ws('A'), q, 'Plan.md')).includes('Gehalt'), 'A sees the result');
  // A is signed out for idleness: the session end empties the caches and loads the page anew.
  const went: string[] = [];
  setNavigate((u) => went.push(u));
  endSession(true);
  assert.equal(went.length, 1, 'the page is loaded anew');
  assert.match(went[0] ?? '', /abgemeldet=1/);
  answer = () => ({ status: 200, body: { hits: [], total: 0 } });
  const forB = blockResults(ws('B'), q, 'Plan.md');
  assert.ok(!JSON.stringify(forB).includes('Gehalt'), `B sees A's results: ${JSON.stringify(forB)}`);
  assert.deepEqual(forB, { ask: true }, 'and the click of A does not count for B');
});

test('secure: query block output is escaped (paths, snippets, highlights, the query itself)', async () => {
  const { queryHtml } = await import('../src/engine/render.js');
  const html = queryHtml('"><img src=x onerror=alert(1)>', { hits: [{ path: 'A/<script>x</script>".md', snippets: [{ line: 0, text: '<img src=x onerror=alert(2)>', ranges: [[0, 4], [2, 9], [-5, 3], [30, 99]] }] }], total: 2 });
  assert.ok(!html.includes('<img') && !html.includes('<script'), html);
  assert.ok(!html.includes('"><img'));
});
