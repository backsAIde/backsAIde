import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildOverview } from '../src/overview.js';
import { speakableText } from '../src/app/speech.js';
import { composed, unlinkedMentions } from '../src/workspace/tools65.js';
import { serializeProps } from '../src/workspace/props.js';
import { applyLinkContent } from '../src/workspace/flows.js';
import { setLang } from '../src/i18n.js';

/** 9.1.1: SonarCloud findings in the web UI (sort order S2871, recipient wording S3923, mailbox id S2245, ReDoS S8786). */

const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const LIMIT = 250;
const timed = (f: () => unknown): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};

test('S2871: note, media and folder pickers sort like the file tree (German, case and umlauts in place)', () => {
  const byName = (a: string, b: string): number => a.localeCompare(b, 'de');
  const names = ['Zebra.md', 'apfel.md', 'Ärger.md', 'Birne.md', 'öl.md'];
  assert.deepEqual([...names].sort(byName), ['apfel.md', 'Ärger.md', 'Birne.md', 'öl.md', 'Zebra.md']);
  // The code-unit order put upper case first and umlauts last, so a cut (slice 30 / 100 / 2000) dropped exactly those.
  assert.deepEqual([...names].sort(), ['Birne.md', 'Zebra.md', 'apfel.md', 'Ärger.md', 'öl.md']);
  const dialogs = src('workspace/Dialogs65.tsx');
  const board = src('pinnwand/Board.tsx');
  for (const [name, text, n] of [['Dialogs65', dialogs, 2], ['Board', board, 4]] as const) {
    assert.equal(text.split(".sort((a, b) => a.localeCompare(b, 'de'))").length - 1, n, name);
    assert.doesNotMatch(text, /\.sort\(\)/, name);
  }
});

test('S3923: the send question says "1 recipient" / "3 recipients" in English and stays German in German', async () => {
  const { installDom } = await import('./dom.js');
  installDom();
  const { recipientsText } = await import('../src/workspace/Mail.js');
  try {
    setLang('en');
    assert.equal(recipientsText(1), '1 recipient');
    assert.equal(recipientsText(3), '3 recipients');
    assert.equal(recipientsText(0), '0 recipients');
    setLang('de');
    assert.equal(recipientsText(1), '1 Empfänger');
    assert.equal(recipientsText(3), '3 Empfänger');
  } finally {
    setLang('de');
  }
  assert.doesNotMatch(src('workspace/Mail.tsx'), /t\('Empfänger'\) : t\('Empfänger'\)/);
});

test('S2245: a new mailbox id comes from the crypto RNG and fits the server pattern [a-z0-9]{1,24}', async () => {
  const { installDom } = await import('./dom.js');
  installDom();
  const { newMailboxId } = await import('../src/workspace/Mail.js');
  const ids = new Set<string>();
  for (const addr of ['Max.Muster@example.org', 'a-very-long-local-part-indeed@example.org', '@example.org', 'ÄÖÜ@x.de']) {
    for (let i = 0; i < 50; i++) {
      const id = newMailboxId(addr);
      assert.match(id, /^[a-z0-9]{1,24}$/, id);
      ids.add(id);
    }
  }
  assert.ok(ids.size >= 195, 'random part differs between calls');
  assert.match(newMailboxId('Max.Muster@example.org'), /^maxmuster[0-9a-f]{8}$/);
  assert.match(newMailboxId('a-very-long-local-part-indeed@example.org'), /^averylonglocalpa[0-9a-f]{8}$/);
  assert.doesNotMatch(src('workspace/Mail.tsx'), /Math\.random/);
});

test('S8786: overview links, same results, linear on a run of [[', () => {
  const o = buildOverview([
    { path: 'A.md', content: '[[B]] [[C|Text]] [[D#Kopf]] [[nicht' },
    { path: 'B.md', content: '' },
    { path: 'C.md', content: '' },
    { path: 'D.md', content: '' },
  ]);
  const worst = (): unknown => buildOverview([{ path: 'X.md', content: '[['.repeat(25_000) }]);
  const ms = timed(worst);
  assert.ok(ms < LIMIT, `${ms} ms`);
  assert.ok(o, 'overview builds');
  // Same counts as before for normal links (old and new regex agree on targets without "[").
  const OLD = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
  const NEW = /\[\[([^[\]|#]+)(?:[|#][^[\]]*)?\]\]/g;
  // Found in the independent review: a run of `[[a|` rescanned the alias to the end of the text.
  const ms2 = timed(() => buildOverview([{ path: 'X.md', content: '[[a|'.repeat(25_000) }]));
  assert.ok(ms2 < LIMIT, `[[a| run: ${ms2} ms`);
  for (const s of ['[[B]] [[C|Text]] [[D#Kopf]]', 'a [[x]] b [[y|z]]', '[[a#b|c]]']) assert.deepEqual([...s.matchAll(NEW)].map((m) => m[1]), [...s.matchAll(OLD)].map((m) => m[1]), s);
  assert.match(src('overview.ts'), /\[\^\[\\\]\|#\]\+/);
});

test('S8786: read-aloud table delimiter, same text, linear on "---" + blanks', () => {
  assert.equal(speakableText('| A | B |\n| --- | :---: |\n| 1 | 2 |'), 'A, B.\n\n1, 2.');
  assert.equal(speakableText('Text\n\n---\n\nmehr'), speakableText('Text\n\n\n\nmehr'));
  // Old and new delimiter regex agree (the old one only had the ambiguous `\|?[ \t]*$` tail).
  const OLD = /^[ \t]*(?:\|[ \t]*)?:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm;
  const NEW = /^[ \t]*(?:\|[ \t]*)?:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*(?:\|[ \t]*)?$/gm;
  for (const s of ['| --- | --- |', '---|---', '|:---:| ---- |  ', '--- x', '| -- |', 'a\n---\nb']) assert.equal(s.replace(NEW, ''), s.replace(OLD, ''), s);
  assert.ok(src('app/speech.ts').includes(NEW.source));
  const ms = timed(() => speakableText(`---${' '.repeat(50_000)}x`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('S8786: template fill and direct-link append trim the end with trimEnd (same result, linear)', () => {
  const vars = { fromTitle: 'Alt', newTitle: 'Neu', date: new Date(2026, 11, 9) };
  assert.equal(composed('Inhalt', '# {{newTitle}}\n\n  \n', vars), '# Neu\n\nInhalt');
  assert.equal(composed('Inhalt', 'a {{content}} b', vars), 'a Inhalt b');
  assert.equal(applyLinkContent('# Tag\n\n\n  ', 'x', 'append', null), '# Tag\n\nx\n');
  const mid = `a${' '.repeat(50_000)}b`;
  assert.ok(timed(() => composed('c', mid, vars)) < LIMIT);
  assert.ok(timed(() => applyLinkContent(mid, 'x', 'append', null)) < LIMIT);
  assert.ok(!src('workspace/Flows66.tsx').includes(String.raw`replace(/\s*$/, '')`));
});

test('S8786: unlinked mentions ignore link text as before and stay linear on a run of [', () => {
  const others = [{ path: 'Plan.md', aliases: [] }];
  assert.deepEqual(unlinkedMentions('A.md', 'Der Plan steht. [[Plan]] [Plan](x) `Plan`', others, new Set()), [{ path: 'Plan.md', name: 'Plan', count: 1 }]);
  const ms = timed(() => unlinkedMentions('A.md', '['.repeat(50_000), others, new Set()));
  // Found in the independent review: a run of `[a](` scanned every URL to the end of the text.
  const ms3 = timed(() => unlinkedMentions('A.md', '[a]('.repeat(25_000), others, new Set()));
  assert.ok(ms3 < LIMIT, `[a]( run: ${ms3} ms`);
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('S8786: property numbers are quoted as before, linear on 50k digits + letter', () => {
  const ser = (v: string): string => serializeProps([{ key: 'a', value: v, type: 'text' }]);
  assert.equal(ser('12'), 'a: "12"');
  assert.equal(ser('1.'), 'a: "1."');
  assert.equal(ser('1.5'), 'a: "1.5"');
  assert.equal(ser('1e5'), 'a: "1e5"');
  assert.equal(ser('12abc'), 'a: 12abc');
  const ms = timed(() => ser(`${'1'.repeat(50_000)}x`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('S8786: the query fence check of the open note stays on one line', () => {
  const re = /^[^\S\n]*(`{3,}|~{3,})[^\S\n]*query[^\S\n]*$/m;
  assert.ok(src('workspace/NoteView.tsx').includes(re.source));
  assert.ok(re.test('Text\n```query\nTAG #a\n```'));
  assert.ok(re.test('  ~~~ query  '));
  assert.ok(!re.test('```\nquery'));
  const ms = timed(() => re.test(`${'\n'.repeat(50_000)}x`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('S8786: link completion looks only at the end of a giant line', async () => {
  const { installDom } = await import('./dom.js');
  installDom();
  const { linkCompletions } = await import('../src/engine/editor.js');
  const { EditorState } = await import('@codemirror/state');
  const { CompletionContext } = await import('@codemirror/autocomplete');
  const host = { notes: () => [{ path: 'Plan.md', name: 'Plan', aliases: [] }], anchors: () => ({ headings: ['Ziele'], blocks: [] }), tags: () => [], open: () => undefined, openTag: () => undefined, changed: () => undefined, resolves: () => true, renderBlock: () => '' };
  const ask = (doc: string) => linkCompletions(host as never)(new CompletionContext(EditorState.create({ doc }), doc.length, false));
  assert.equal(ask('Siehe [[Pl')?.from, 8);
  assert.deepEqual(ask(`${'x'.repeat(10_000)} [[Plan#Zi`)?.options.map((o) => o.label), ['Ziele']);
  const ms = timed(() => ask(`${'[['.repeat(25_000)}]`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});
