import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryHtml, renderMarkdown, type RenderContext } from '../src/engine/render.js';
import { blockResults, marked, searchLocal } from '../src/workspace/search.js';
import { switchMatches } from '../src/workspace/derived.js';
import { Workspace } from '../src/workspace/state.js';
import type { VaultSource } from '../src/workspace/source.js';

/** Search in the page (6.4): the local engine, regex left to the server, `query` blocks rendered safely. */

function workspace(notes: Record<string, string>): Workspace {
  const source = { vault: { id: '0123456789abcdef', name: 'T', kind: 'personal', role: 'owner', access: 'admin' } } as unknown as VaultSource;
  const ws = new Workspace(source);
  let rev = 0;
  for (const [path, content] of Object.entries(notes)) ws.put({ id: null, path, content, rev: ++rev, updatedAt: new Date(Date.UTC(2026, 0, rev)).toISOString(), write: true });
  return ws;
}

test('the page searches its own notes with the full syntax; regex goes to the server; errors in German', () => {
  const ws = workspace({ 'A.md': 'Apfel #obst\n- [ ] Apfel kaufen', 'B.md': 'Birne', 'Ordner/C.md': '---\nstatus: fertig\n---\nApfel und Birne' });
  const r = searchLocal(ws, 'apfel -birne', { sort: 'name-asc', matchCase: false });
  assert.equal(r.kind, 'result');
  assert.deepEqual(r.kind === 'result' ? r.result.hits.map((h) => h.path) : [], ['A.md']);
  const t = searchLocal(ws, 'task-todo:kaufen [status] OR tag:#obst', { sort: 'name-asc', matchCase: false });
  assert.deepEqual(t.kind === 'result' ? t.result.hits.map((h) => h.path) : [], ['A.md']);
  assert.deepEqual(searchLocal(ws, '/ap+/', { sort: 'name-asc', matchCase: false }), { kind: 'remote' });
  const bad = searchLocal(ws, '/(/', { sort: 'name-asc', matchCase: false });
  assert.deepEqual(bad, { kind: 'error', message: 'Der reguläre Ausdruck ist ungültig.' });
  assert.deepEqual(searchLocal(ws, '   ', { sort: 'name-asc', matchCase: false }), { kind: 'empty' });
  // Sort by modified time: B was put last, then C.
  const m = searchLocal(ws, 'birne', { sort: 'mtime-desc', matchCase: false });
  assert.deepEqual(m.kind === 'result' ? m.result.hits.map((h) => h.path) : [], ['Ordner/C.md', 'B.md']);
  // The page's cache follows changes of the notes.
  ws.put({ id: null, path: 'D.md', content: 'Birne neu', rev: 9, updatedAt: new Date(Date.UTC(2027, 0, 1)).toISOString(), write: true });
  const m2 = searchLocal(ws, 'birne', { sort: 'mtime-desc', matchCase: false });
  assert.equal(m2.kind === 'result' ? m2.result.hits[0]?.path : '', 'D.md');
});

test('highlight parts are text, never HTML', () => {
  assert.deepEqual(marked('a <b> c', [[2, 5]]), [{ text: 'a ', mark: false }, { text: '<b>', mark: true }, { text: ' c', mark: false }]);
  assert.deepEqual(marked('abc', [[5, 9], [1, 2]]), [{ text: 'a', mark: false }, { text: 'b', mark: true }, { text: 'c', mark: false }]);
});

test('query block: rendered from the reader\'s notes, links by path, attack strings stay text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const ws = workspace({ [`Evil ${evil}.md`]: `treffer ${evil}`, 'Gut.md': 'treffer hier', 'Andere.md': 'nichts' });
  const ctx: RenderContext = { resolve: () => null, fileUrl: (h) => h, fileByName: () => null, noteText: () => null, query: (q) => blockResults(ws, q) };
  const html = renderMarkdown('Vorher\n\n```query\ntreffer\n```\n', ctx);
  assert.match(html, /<div class="query-embed" data-query="treffer">/);
  assert.match(html, /2 Treffer/);
  assert.match(html, /<a class="internal" href="#" data-link="\/Gut\.md">Gut<\/a><ul><li class="query-line"><mark>treffer<\/mark> hier<\/li><\/ul>/);
  assert.ok(!html.includes('<img'), 'no raw tag from a note name or text');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  // A crafted query text is escaped in the attribute and the head.
  const q = queryHtml('"><script>x</script>', { error: 'Fehler <b>' });
  assert.ok(!q.includes('<script>') && !q.includes('<b>'));
  // Without a search in the context (embeds) the block stays code.
  const plain = renderMarkdown('```query\ntreffer\n```', { resolve: () => null, fileUrl: (h) => h, fileByName: () => null, noteText: () => null });
  assert.match(plain, /<pre data-lang="query"><code>treffer/);
  // A regex search runs on the server only after a click (6.5, review 6.4c F2): first the button.
  const pending = renderMarkdown('```query\n/tref+er/\n```', ctx);
  assert.match(pending, /data-run-query="\/tref\+er\/">Ausführen<\/button>/);
});

test('quick switcher tolerates a typo (Omnisearch-like)', () => {
  const list = [{ path: 'Einkaufsliste.md', aliases: [] }, { path: 'Garten.md', aliases: [] }];
  assert.equal(switchMatches('einkuafsliste', list, [])[0]?.path, 'Einkaufsliste.md');
  assert.equal(switchMatches('gartne', list, [])[0]?.path, 'Garten.md');
});
