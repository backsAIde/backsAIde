import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractMeta } from '@backsaide/core';
import { buildGraph, Layout, localGraph, NodeKind } from '../src/graph/model.js';
import { Workspace } from '../src/workspace/state.js';
import { diffLines, extractedText, linkMention, noteClasses, snippetCss, unlinkedMentions, composed } from '../src/workspace/tools65.js';
import { applyLayout, currentLayout, DEFAULT_GRAPH, DEFAULT_LEFT, DEFAULT_RIGHT, readLayout, readWorkState, writeLayout } from '../src/workspace/workstate.js';
import type { VaultSource } from '../src/workspace/source.js';
import { t, setLang } from '../src/i18n.js';

/** 6.5: tab groups and splits, the layout as the server keeps it, graph model, composer, mentions, snippets, language. */

const fakeSource = { vault: { id: '1111111111111111', name: 'T', kind: 'personal', role: 'owner', access: 'admin' } } as unknown as VaultSource;
const note = (path: string, content = ''): { id: string; path: string; content: string; rev: number; updatedAt: string; write: boolean } => ({ id: 'a'.repeat(16), path, content, rev: 1, updatedAt: '2026-01-01T00:00:00Z', write: true });

test('tab groups: open, split, pin, move, close, reopen, back per group', () => {
  const ws = new Workspace(fakeSource);
  for (const p of ['A.md', 'B.md', 'C.md']) ws.put(note(p));
  ws.open('A.md');
  ws.open('B.md');
  assert.deepEqual(ws.tabs.map((x) => x.path), ['B.md']);
  assert.ok(ws.canBack());
  assert.ok(ws.splitActive('row'));
  assert.equal(ws.groups.length, 2);
  assert.equal(ws.g, 1);
  assert.equal(ws.current, 'B.md');
  assert.equal(ws.canBack(), false, 'history belongs to the group');
  ws.togglePin();
  ws.open('C.md');
  assert.deepEqual(ws.tabs.map((x) => x.path), ['B.md', 'C.md'], 'a pinned tab is not replaced');
  ws.openView('graph');
  assert.equal(ws.current, null);
  assert.equal(ws.focused, 'C.md', 'linked views follow the last note');
  ws.moveTab(1, ws.active, 0);
  assert.equal(ws.g, 0);
  assert.equal(ws.activeTab?.kind, 'graph');
  ws.closeTab(ws.active);
  assert.ok(ws.reopenClosed());
  assert.equal(ws.activeTab?.kind, 'graph');
  // A group whose last tab closes goes away (not the last group).
  ws.closeTab(0, 1);
  ws.closeTab(0, 1);
  assert.equal(ws.groups.length, 1);
  ws.renamed('B.md', 'X/B.md');
  assert.ok(ws.recent.includes('X/B.md'));
  ws.drop('A.md');
  assert.ok(!ws.groups.some((g) => g.tabs.some((x) => x.path === 'A.md')));
});

test('layout to the server and back: notes as `note`, views and PDF kept, unknown or broken parts dropped', () => {
  const ws = new Workspace(fakeSource);
  for (const p of ['A.md', 'B.md']) ws.put(note(p));
  ws.open('A.md');
  ws.splitActive('col');
  ws.openView('pdf', { path: 'f'.repeat(64), title: 'Plan.pdf' });
  ws.openView('local-graph');
  ws.togglePin();
  const rest = { left: { ...DEFAULT_LEFT, width: 300 }, right: DEFAULT_RIGHT, ribbon: { hidden: ['random'], show: true }, graph: { ...DEFAULT_GRAPH, repel: 12 }, sizes: [] };
  const json = JSON.parse(JSON.stringify(writeLayout(currentLayout(ws, rest)))) as Record<string, unknown>;
  assert.equal(JSON.stringify(json).includes('"note":"A.md"'), true);
  const back = readLayout(json);
  assert.ok(back);
  assert.equal(back.split, 'col');
  assert.equal(back.groups.length, 2);
  assert.deepEqual(back.groups[1]?.tabs.map((x) => [x.kind ?? 'note', x.path, x.pinned ?? false]), [['note', 'A.md', false], ['pdf', 'f'.repeat(64), false], ['local-graph', '', true]]);
  assert.equal(back.left.width, 300);
  assert.equal(back.graph.repel, 12);
  // 9.1: titles on the graph are off by default and come back only when the person switched them on.
  assert.equal(DEFAULT_GRAPH.titles, false);
  assert.equal(back.graph.titles, false);
  assert.equal(readLayout({ ...json, graph: { titles: true } })?.graph.titles, true);
  assert.equal(readLayout({ ...json, graph: { titles: 'yes' } })?.graph.titles, false);
  // Broken input: wrong kinds, bad hashes, huge numbers and odd colours are dropped or clamped.
  const bad = readLayout({ groups: [{ tabs: [{ kind: 'script', note: 'x' }, { kind: 'pdf', file: 'nohash' }, { kind: 'note' }, { kind: 'note', note: 'A.md' }], active: 99 }], left: { width: 99999, tab: 'evil' }, graph: { groups: [{ query: 'x', color: 'red;}' }], repel: 1e9 } });
  assert.deepEqual(bad?.groups[0]?.tabs, [{ path: 'A.md' }]);
  assert.equal(bad?.groups[0]?.active, 0);
  assert.equal(bad?.left.width, 640);
  assert.equal(bad?.left.tab, 'files');
  assert.deepEqual(bad?.graph.groups, []);
  assert.equal(bad?.graph.repel, 20);
  // Applying drops tabs of notes that are not there (any more).
  const ws2 = new Workspace(fakeSource);
  ws2.put(note('B.md'));
  applyLayout(ws2, back);
  assert.deepEqual(ws2.groups.map((g) => g.tabs.map((x) => x.kind ?? x.path)), [['pdf', 'local-graph']]);
  // The whole state.
  const st = readWorkState({ bookmarks: [{ type: 'file', note: 'A.md' }, { type: 'evil' }, { type: 'group', title: 'G', items: [{ type: 'search', query: 'tag:#x' }] }], homepage: { kind: 'note', note: 'A.md', keep: 'close' }, recent: [{ note: 'A.md' }, 'x'], snippets: [{ name: 'a', css: '.x{}', on: true }, { css: 'x' }] });
  assert.equal(st.bookmarks.length, 2);
  assert.deepEqual(st.homepage, { kind: 'note', note: 'A.md', keep: 'close' });
  assert.deepEqual(st.recent, ['A.md']);
  assert.equal(st.snippets.length, 1);
});

test('graph model: links resolved, ghosts, tags, attachments, filters, local graph with depth and directions', () => {
  const notes = [
    { path: 'A.md', meta: extractMeta('[[B]] [[Fehlt]] ![[bild.png]] #thema'), ctime: 1 },
    { path: 'B.md', meta: extractMeta('[[C]]'), ctime: 2 },
    { path: 'C.md', meta: extractMeta('[[A]]'), ctime: 3 },
    { path: 'D.md', meta: extractMeta('allein'), ctime: 4 },
  ];
  const resolve = (tg: string): string | null => (['A', 'B', 'C', 'D'].includes(tg) ? `${tg}.md` : null);
  const base = { tags: false, attachments: false, existingOnly: false, orphans: true, only: null };
  const g = buildGraph(notes, resolve, base);
  assert.deepEqual(g.ids, ['A.md', 'B.md', 'C.md', 'D.md', '?fehlt']);
  assert.equal(g.kinds[4], NodeKind.Ghost);
  assert.equal(g.src.length, 4);
  assert.equal(buildGraph(notes, resolve, { ...base, existingOnly: true }).ids.length, 4);
  assert.equal(buildGraph(notes, resolve, { ...base, orphans: false }).ids.includes('D.md'), false);
  const rich = buildGraph(notes, resolve, { ...base, tags: true, attachments: true });
  assert.ok(rich.ids.includes('#thema'));
  assert.ok(rich.ids.includes('file:bild.png'));
  const only = buildGraph(notes, resolve, { ...base, only: new Set(['A.md', 'B.md']) });
  assert.deepEqual(only.ids, ['A.md', 'B.md']);
  // Local graph of B: depth 1 both ways gives A (incoming) and C (outgoing); outgoing only gives C.
  assert.deepEqual(localGraph(g, 'B.md', 1, true, true, false).ids.sort(), ['A.md', 'B.md', 'C.md']);
  assert.deepEqual(localGraph(g, 'B.md', 1, false, true, false).ids.sort(), ['B.md', 'C.md']);
  assert.ok(localGraph(g, 'B.md', 2, true, true, false).ids.includes('?fehlt'));
  // Without neighbour links the link A-C (both at depth 1) is not shown.
  assert.equal(localGraph(g, 'B.md', 1, true, true, false).src.length, 2);
  assert.equal(localGraph(g, 'B.md', 1, true, true, true).src.length, 3);
  // The layout moves apart and is the same every time.
  const run = (): number[] => {
    const l = new Layout(g);
    for (let i = 0; i < 50; i++) l.step({ center: 0.5, repel: 10, linkForce: 1, linkDistance: 250 });
    return [...l.x];
  };
  assert.deepEqual(run(), run());
});

test('graph layout: 10,000 notes, one step stays within a frame budget on this PC', () => {
  const N = 10_000;
  const notes = Array.from({ length: N }, (_, i) => ({ path: `Ordner ${i % 40}/Notiz ${i}.md`, meta: extractMeta(`[[Notiz ${(i * 7 + 3) % N}]] [[Notiz ${(i * 13 + 5) % N}]]`), ctime: i }));
  const byName = new Map(notes.map((n) => [n.path.split('/').pop()?.replace(/\.md$/, '') ?? '', n.path]));
  const t0 = performance.now();
  const g = buildGraph(notes, (tg) => byName.get(tg) ?? null, { tags: false, attachments: false, existingOnly: false, orphans: true, only: null });
  const build = performance.now() - t0;
  const l = new Layout(g);
  const f = { center: 0.5, repel: 10, linkForce: 1, linkDistance: 250 };
  for (let i = 0; i < 10; i++) l.step(f);
  const t1 = performance.now();
  for (let i = 0; i < 30; i++) l.step(f);
  const step = (performance.now() - t1) / 30;
  console.log(`graph 10,000 notes: build ${build.toFixed(0)} ms, one step ${step.toFixed(1)} ms`);
  assert.equal(g.ids.length, N);
  assert.ok(build < 2000, `build ${build} ms`);
  assert.ok(step < 60, `step ${step} ms`);
});

test('file recovery diff, composer text, unlinked mentions, cssclasses and snippets', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc\nd').map((d) => `${d.kind}:${d.text}`), ['same:a', 'del:b', 'add:B', 'same:c', 'add:d']);
  assert.equal(extractedText('eins zwei drei', 5, 9, 'Neu', 'link'), 'eins [[Neu]] drei');
  assert.equal(extractedText('eins zwei drei', 5, 9, 'Neu', 'embed'), 'eins ![[Neu]] drei');
  assert.equal(composed('Text', '# {{newTitle}} aus {{fromTitle}}\n{{content}}', { fromTitle: 'A', newTitle: 'B', date: new Date(2026, 10, 18) }), '# B aus A\nText');
  assert.equal(composed('Text', 'Kopf {{date:DD.MM.YYYY}}', { fromTitle: 'A', newTitle: 'B', date: new Date(2026, 10, 18) }), 'Kopf 18.11.2026\n\nText');
  const others = [{ path: 'Garten.md', aliases: [] }, { path: 'Plan.md', aliases: ['Vorhaben'] }, { path: 'Ab.md', aliases: [] }, { path: 'Hier.md', aliases: [] }];
  const text = 'Im Garten das Vorhaben; `Plan` im Code, [[Garten]] verlinkt? Nein: Gartenhaus zählt nicht. Ab.';
  assert.deepEqual(unlinkedMentions('Hier.md', text, others, new Set()).map((m) => m.path), ['Garten.md', 'Plan.md']);
  assert.deepEqual(unlinkedMentions('Hier.md', text, others, new Set(['Garten.md'])).map((m) => m.path), ['Plan.md']);
  assert.equal(linkMention('---\nx: Garten\n---\nIm garten', 'Garten', 'Garten'), '---\nx: Garten\n---\nIm [[garten]]');
  const internal = new Set(['overlay', 'note']);
  assert.deepEqual(noteClasses('---\ncssclasses: [wide, overlay, "x y", "bad\\"><"]\ncssclass: rot\n---\n', internal), ['wide', 'x', 'y', 'rot']);
  const css = snippetCss([{ name: 'a */ b', css: '.wide{max-width:none}@import url(https://evil.example/x.css);', on: true }, { name: 'aus', css: '.x{color:red}', on: false }]);
  assert.match(css, /\.wide\{max-width:none\}/);
  assert.doesNotMatch(css, /evil|@import|color:red|\*\/ b/);
});

test('language: German by default, English texts by their German wording, placeholders', () => {
  assert.equal(t('Graph öffnen'), 'Graph öffnen');
  setLang('en');
  try {
    assert.equal(t('Graph öffnen'), 'Open graph view');
    assert.equal(t('{n} Rückverweise', { n: 3 }), '3 backlinks');
    assert.equal(t('Ein Text ohne Übersetzung'), 'Ein Text ohne Übersetzung');
  } finally {
    setLang('de');
  }
});

test('language: every text the page passes to t() has an English translation', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { EN, EN_LEGAL, EN_SECURITY } = await import('../src/i18n-en.js');
  const missing: string[] = [];
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) {
        const text = readFileSync(p, 'utf8');
        for (const m of text.matchAll(/\b(?:t|tr)\('((?:[^'\\]|\\.)*)'/g)) if (!((m[1] ?? '') in EN)) missing.push(m[1] ?? '');
        // 7.4.5: legal wording (tl) has its English apart.
        for (const m of text.matchAll(/\btl\('((?:[^'\\]|\\.)*)'/g)) if (!((m[1] ?? '') in EN_LEGAL)) missing.push(m[1] ?? '');
        // 7.4.5 (security review): security wording (ts) too, also the texts auth.tsx passes through constants.
        for (const m of text.matchAll(/\bts\('((?:[^'\\]|\\.)*)'/g)) if (!((m[1] ?? '') in EN_SECURITY)) missing.push(m[1] ?? '');
        for (const m of text.matchAll(/\bts\(([A-Z_]+)\)/g)) {
          const c = new RegExp(`export const ${m[1] ?? ''} = '([^']*)'`).exec(text);
          if (!c || !((c[1] ?? '') in EN_SECURITY)) missing.push(m[1] ?? '');
        }
      }
    }
  };
  walk(join(import.meta.dirname, '..', 'src'));
  assert.deepEqual(missing, []);
});
