import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_HOTKEYS, effectiveHotkeys, eventHotkey, hotkeyLabel, normalizeHotkey, sanitizeHotkeys } from '../src/workspace/commands.js';
import { buildView, fuzzyScore, outline, switchMatches, wordCount } from '../src/workspace/derived.js';
import { parseInput, readProps, serializeProps, writeProps } from '../src/workspace/props.js';
import { readSettings, writeSettings, sanitizeVaultPrefs } from '../src/settings-model.js';
import { splitWiki } from '../src/wikilink.js';

/** The pure parts of the work area: index in the page, quick switcher, hotkeys, properties, settings. */

const notes = [
  { path: 'Start.md', content: '# Start\n\nSiehe [[Plan]] und [[Ordner/Tief]] und [[Fehlt]]. #idee #projekt/a' },
  { path: 'Projekte/Plan.md', content: '---\naliases: [Vorhaben]\ntags: [projekt]\n---\n# Plan\n\n## Ziele\n\nZurück zu [[Start#Kopf]]. ![[Start]]' },
  { path: 'Ordner/Tief.md', content: 'Text #idee' },
];

test('backlinks, outgoing links, tags with nesting and aliases, as the server computes them', () => {
  const v = buildView(notes);
  assert.deepEqual(v.backlinks('Start.md').map((b) => [b.path, b.lines.map((l) => l.line)]), [['Projekte/Plan.md', [8]]]);
  assert.deepEqual(v.backlinks('Projekte/Plan.md').map((b) => b.path), ['Start.md']);
  assert.deepEqual(v.outgoing('Start.md'), [
    { target: 'Plan', path: 'Projekte/Plan.md', embed: false },
    { target: 'Ordner/Tief', path: 'Ordner/Tief.md', embed: false },
    { target: 'Fehlt', path: null, embed: false },
  ]);
  const tags = Object.fromEntries(v.tags().map((t) => [t.tag, t.count]));
  assert.deepEqual(tags, { idee: 2, projekt: 2, 'projekt/a': 1 });
  assert.deepEqual(v.withTag('projekt'), ['Projekte/Plan.md', 'Start.md']);
  assert.deepEqual(v.aliases('Projekte/Plan.md'), ['Vorhaben']);
  assert.equal(v.resolve('Plan', 'Start.md'), 'Projekte/Plan.md');
  assert.equal(v.resolve('Vorhaben', 'Start.md'), null, 'aliases do not resolve links (as in Obsidian)');
});

test('quick switcher: best matches first, aliases count, recent notes without a query', () => {
  const list = notes.map((n) => ({ path: n.path, aliases: buildView(notes).aliases(n.path) }));
  assert.equal(switchMatches('pla', list, [])[0]?.path, 'Projekte/Plan.md');
  assert.equal(switchMatches('vorh', list, [])[0]?.alias, 'Vorhaben');
  assert.equal(switchMatches('ot', list, [])[0]?.path, 'Ordner/Tief.md', 'letters in order across the path');
  assert.deepEqual(switchMatches('', list, ['Ordner/Tief.md']).map((m) => m.path), ['Ordner/Tief.md', 'Projekte/Plan.md', 'Start.md']);
  assert.equal(switchMatches('xyz', list, []).length, 0);
  assert.ok(fuzzyScore('plan', 'Plan') > fuzzyScore('plan', 'Planungsplan'));
});

test('outline and word count', () => {
  assert.deepEqual(outline(notes[1]?.content ?? '').map((h) => [h.level, h.text, h.line]), [[1, 'Plan', 4], [2, 'Ziele', 6]]);
  assert.deepEqual(wordCount('---\na: b\n---\n# Titel\n\nZwei Wörter.'), { words: 3, chars: 17 });
});

test('wiki link parts', () => {
  assert.deepEqual(splitWiki('Notiz#Kopf|Text'), { target: 'Notiz', subpath: '#Kopf', display: 'Text' });
  assert.deepEqual(splitWiki('#^block'), { target: '', subpath: '#^block', display: null });
});

test('hotkeys: from key events, normalised, own ones override, unknown ones dropped', () => {
  assert.equal(eventHotkey({ key: 'p', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }), 'Mod+P');
  assert.equal(eventHotkey({ key: 'F', ctrlKey: false, metaKey: true, altKey: false, shiftKey: true }), 'Mod+Shift+F');
  assert.equal(eventHotkey({ key: 'Shift', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }), null);
  assert.equal(normalizeHotkey('ctrl+shift+f'), 'Mod+Shift+F');
  assert.equal(normalizeHotkey('Strg+X'), null);
  const own = sanitizeHotkeys({ switcher: 'alt+o', palette: null, bogus: 'Mod+B', settings: '<script>' });
  assert.deepEqual(own, { switcher: 'Alt+O', palette: null });
  const eff = effectiveHotkeys(own);
  assert.equal(eff.switcher, 'Alt+O');
  assert.equal(eff.palette, undefined);
  assert.equal(eff.search, DEFAULT_HOTKEYS.search);
  assert.match(hotkeyLabel('Mod+Shift+ArrowLeft'), /(Strg|⌘)\+Umschalt\+←/);
});

test('properties: read, change and write back like Obsidian\'s property editor', () => {
  const text = '---\ntitle: Hallo Welt\ncount: 3\ndone: false\ntags:\n  - a\n  - b\n---\nInhalt';
  const p = readProps(text);
  assert.equal(p.ok, true);
  assert.deepEqual(p.props.map((x) => [x.key, x.value, x.type]), [['title', 'Hallo Welt', 'text'], ['count', 3, 'number'], ['done', false, 'checkbox'], ['tags', ['a', 'b'], 'tags']]);
  const next = writeProps(text, [...p.props, { key: 'status', value: 'true', type: 'text' }, { key: 'datum', value: '2026-11-18', type: 'date' }]);
  assert.equal(next, '---\ntitle: Hallo Welt\ncount: 3\ndone: false\ntags:\n  - a\n  - b\nstatus: "true"\ndatum: 2026-11-18\n---\nInhalt');
  assert.deepEqual(readProps(next).props.find((x) => x.key === 'status')?.value, 'true', 'quoted text stays text');
  assert.equal(writeProps(next, []), 'Inhalt', 'no properties: no front matter');
  assert.equal(writeProps('Nur Text', [{ key: 'a', value: 'b: c', type: 'text' }]), '---\na: "b: c"\n---\nNur Text');
  assert.equal(serializeProps([{ key: 'bad\nkey', value: 'x', type: 'text' }]), '', 'invalid names are left out');
  assert.deepEqual(parseInput('tags', '#a, b ,'), ['a', 'b']);
  assert.equal(parseInput('number', '3,5'), 3.5);
});

test('settings: unknown keys stay, vault settings per vault are checked', () => {
  const s = readSettings({ appearance: { mode: 'dark', noteSize: 99 }, vaults: { '0123456789abcdef': { defaultMode: 'read', newNoteFolder: '../x', spellcheck: false }, 'nicht-hex': {} }, eigenes: { x: 1 } });
  assert.equal(s.appearance.mode, 'dark');
  assert.equal(s.appearance.noteSize, 24);
  assert.deepEqual(Object.keys(s.vaults), ['0123456789abcdef']);
  assert.equal(s.vaults['0123456789abcdef']?.newNoteFolder, '', 'no way out of the vault');
  assert.equal(s.vaults['0123456789abcdef']?.spellcheck, false);
  assert.deepEqual(writeSettings(s).eigenes, { x: 1 }, 'kept for other versions of the page');
  assert.equal(sanitizeVaultPrefs({ newNoteFolder: '/Eingang/' }).newNoteFolder, 'Eingang');
});
