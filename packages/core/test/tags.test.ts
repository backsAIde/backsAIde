import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTagName, extractMeta, renameTag } from '../src/index.js';

test('renameTag: text tags, nested tags, case, and what stays untouched', () => {
  const src = [
    'Ein #Projekt und #projekt/alt sowie #projektplan (anderer Tag).',
    '`#projekt` im Code bleibt, %% #projekt %% im Kommentar auch.',
    '[[Seite#projekt]] ist ein Link, kein Tag.',
    '```',
    '#projekt im Codeblock',
    '```',
    '## Überschrift #projekt',
  ].join('\n');
  const r = renameTag(src, 'projekt', 'arbeit');
  assert.equal(r.count, 3);
  const lines = r.text.split('\n');
  assert.equal(lines[0], 'Ein #arbeit und #arbeit/alt sowie #projektplan (anderer Tag).');
  assert.equal(lines[1], '`#projekt` im Code bleibt, %% #projekt %% im Kommentar auch.');
  assert.equal(lines[2], '[[Seite#projekt]] ist ein Link, kein Tag.');
  assert.equal(lines[4], '#projekt im Codeblock');
  assert.equal(lines[6], '## Überschrift #arbeit');
});

test('renameTag: property lists (block and flow), merge keeps each tag once', () => {
  const block = '---\ntitle: x\ntags:\n  - projekt\n  - "#projekt/alt"\n  - arbeit\nother: projekt\n---\nText #projekt';
  const r = renameTag(block, '#projekt', 'arbeit');
  assert.equal(r.text, '---\ntitle: x\ntags:\n  - arbeit\n  - "#arbeit/alt"\nother: projekt\n---\nText #arbeit');
  assert.deepEqual(extractMeta(r.text).tags.map((t) => t.tag), ['arbeit', 'arbeit/alt', 'arbeit']);
  const flow = '---\ntags: [projekt, arbeit, x]\n---\n';
  assert.equal(renameTag(flow, 'projekt', 'arbeit').text, '---\ntags: [arbeit, x]\n---\n');
  const plain = '---\ntags: projekt, b\n---\n';
  assert.equal(renameTag(plain, 'projekt', 'neu').text, '---\ntags: neu, b\n---\n');
  assert.equal(renameTag('kein tag hier', 'projekt', 'x').count, 0);
});

test('cleanTagName accepts Obsidian tag names only', () => {
  assert.equal(cleanTagName('#a/b'), 'a/b');
  assert.equal(cleanTagName('Über_mich-1'), 'Über_mich-1');
  for (const bad of ['', '#', '1984', 'a b', 'a//b', '/a', 'a/', 'a"b', '<x>', 'a#b']) assert.equal(cleanTagName(bad), null, bad);
});
