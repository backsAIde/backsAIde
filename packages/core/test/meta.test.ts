import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractMeta, merge3, parseFrontMatter, tagPrefixes } from '../src/index.js';

test('front matter: scalars, lists, quotes, dates and a broken block', () => {
  const fm = parseFrontMatter('---\ntitle: "Hallo: Welt"\nzahl: 42\nja: true\nleer:\ndatum: 2026-11-18\ntags:\n  - a\n  - b/c\naliases: [Eins, "Zwei, drei"]\n---\nText');
  assert.equal(fm.ok, true);
  assert.deepEqual(fm.properties, { title: 'Hallo: Welt', zahl: 42, ja: true, leer: null, datum: '2026-11-18', tags: ['a', 'b/c'], aliases: ['Eins', 'Zwei, drei'] });
  assert.equal(fm.lines, 11);
  assert.equal('---\ntitle: "Hallo: Welt"\nzahl: 42\nja: true\nleer:\ndatum: 2026-11-18\ntags:\n  - a\n  - b/c\naliases: [Eins, "Zwei, drei"]\n---\nText'.slice(fm.bodyStart), 'Text');
  assert.equal(parseFrontMatter('no front matter').present, false);
  assert.equal(parseFrontMatter('---\nkein ende').present, false);
  const bad = parseFrontMatter('---\n  eingerückt: x\n---\n');
  assert.equal(bad.present, true);
  assert.equal(bad.ok, false);
  assert.deepEqual(parseFrontMatter('---\n__proto__: x\n---\n').properties.__proto__, 'x');
});

test('meta: links, embeds, markdown links, headings, blocks, tags, tasks, footnotes, attachments', () => {
  const h = 'a'.repeat(64);
  const text = [
    '---',
    'tags: [projekt/alpha, "#start"]',
    'aliases: Erste, Zweite',
    'related: "[[Beta]]"',
    '---',
    '# Titel #nichtimtitel',
    'Siehe [[Alpha#Ziele|die Ziele]] und ![[Bild.png|300]] und [Text](Ordner/Notiz%20eins.md#Teil).',
    'Extern [x](https://example.org) bleibt draußen, ![p](bsa:' + h + ')',
    '`[[InCode]]` und %% [[InKommentar]] %% #echt #1984 #a/b/ #ümlaut',
    '```',
    '[[InBlock]] #keintag',
    '```',
    '- [ ] offen ^aufgabe1',
    '  - [x] erledigt',
    '- [?] eigener Status',
    'Fußnote[^1] und [[#Titel]].',
    '[^1]: Erklärung',
  ].join('\n');
  const m = extractMeta(text);
  assert.deepEqual(m.links.map((l) => [l.kind, l.target, l.subpath, l.display]), [
    ['property', 'Beta', '', null],
    ['wiki', 'Alpha', '#Ziele', 'die Ziele'],
    ['markdown', 'Ordner/Notiz eins.md', '#Teil', 'Text'],
    ['wiki', '', '#Titel', null],
  ]);
  assert.deepEqual(m.embeds.map((l) => [l.kind, l.target, l.display]), [['wiki', 'Bild.png', '300']]);
  assert.deepEqual(m.headings, [{ level: 1, text: 'Titel #nichtimtitel', line: 5 }]);
  assert.deepEqual(m.blocks, [{ id: 'aufgabe1', line: 12 }]);
  assert.deepEqual(m.tags.map((t) => t.tag), ['projekt/alpha', 'start', 'nichtimtitel', 'echt', 'a/b', 'ümlaut']);
  assert.deepEqual(m.aliases, ['Erste', 'Zweite']);
  assert.deepEqual(m.tasks.map((t) => [t.status, t.done, t.text, t.indent]), [[' ', false, 'offen', 0], ['x', true, 'erledigt', 2], ['?', false, 'eigener Status', 0]]);
  assert.deepEqual(m.footnotes, { refs: ['1'], defs: ['1'] });
  assert.deepEqual(m.attachments, [h]);
  assert.equal(m.propertyTypes.tags, 'tags');
  assert.equal(m.propertyTypes.related, 'text');
});

test('nested tags count for every parent, any case', () => {
  assert.deepEqual(tagPrefixes('Projekt/Alpha/Teil'), ['projekt', 'projekt/alpha', 'projekt/alpha/teil']);
});

test('an unclosed fence hides the rest, a longer fence closes only with as many marks', () => {
  const m = extractMeta('````\n```\n[[a]]\n```\n````\n[[b]]');
  assert.deepEqual(m.links.map((l) => l.target), ['b']);
  assert.deepEqual(extractMeta('```\n[[a]]').links, []);
});

test('three-way merge: separate changes merge, the same lines changed differently conflict', () => {
  const base = 'a\nb\nc\nd\ne';
  assert.deepEqual(merge3(base, 'A\nb\nc\nd\ne', 'a\nb\nc\nd\nE'), { ok: true, text: 'A\nb\nc\nd\nE' });
  assert.deepEqual(merge3(base, 'a\nb\nX\nd\ne', 'a\nb\nY\nd\ne'), { ok: false, reason: 'conflict' });
  assert.deepEqual(merge3(base, 'a\nb\nX\nd\ne', 'a\nb\nX\nd\ne'), { ok: true, text: 'a\nb\nX\nd\ne' });
  assert.deepEqual(merge3(base, 'a\nb\nc\nd\ne\nneu', 'vorne\na\nb\nc\nd\ne'), { ok: true, text: 'vorne\na\nb\nc\nd\ne\nneu' });
  assert.deepEqual(merge3(base, 'a\nc\nd\ne', 'a\nb\nc\nd\ne\nf'), { ok: true, text: 'a\nc\nd\ne\nf' });
  assert.deepEqual(merge3('', 'x', 'y'), { ok: false, reason: 'conflict' });
});
