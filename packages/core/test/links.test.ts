import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LinkResolver, extractMeta, resolveSubpath, stripHeading } from '../src/index.js';

/**
 * Link resolution cases. The expectations follow Obsidian's documented and observed behaviour (see
 * docs/ENTWICKLUNG.md, section "Link-Auflösung"). They were not yet checked against a running Obsidian (planned
 * golden test with the Obsidian CLI); each row says what it covers.
 */

const VAULT = [
  'Note.md',
  'Projekte/Alpha.md',
  'Projekte/Beta.md',
  'Projekte/Sub/Alpha.md',
  'Archiv/Alpha.md',
  'Archiv/2025/Bericht.md',
  'Tagebuch/2026-11-10.md',
  'Ümlaut Notiz.md',
  'Groß.md',
  'groß.md',
  'Ordner/Note.md',
  'Ordner/Tief/Ganz tief.md',
  'Canvas/Board.canvas',
  'Daten/Tabelle.base',
  'Punkt.im.Namen.md',
  'Leer zeichen/Datei mit Leerzeichen.md',
  'A/B/C.md',
  'A/C.md',
  'X/C.md',
];

const r = new LinkResolver(VAULT);

const cases: [string, string, string | null, string][] = [
  ['Note', 'Projekte/Beta.md', 'Note.md', 'root note by name'],
  ['Note.md', 'Projekte/Beta.md', 'Note.md', 'explicit .md'],
  ['note', 'Projekte/Beta.md', 'Note.md', 'any case'],
  ['NOTE', 'Projekte/Beta.md', 'Note.md', 'upper case'],
  ['Note', 'Ordner/Tief/Ganz tief.md', 'Note.md', 'fewest folders wins over Ordner/Note'],
  ['Note', 'Ordner/x.md', 'Ordner/Note.md', 'same folder wins'],
  ['Ordner/Note', 'Projekte/Beta.md', 'Ordner/Note.md', 'path from root'],
  ['/Ordner/Note', 'Projekte/Beta.md', 'Ordner/Note.md', 'leading slash is root'],
  ['ordner/note', 'Projekte/Beta.md', 'Ordner/Note.md', 'path any case'],
  ['Ordner\\Note', 'Projekte/Beta.md', 'Ordner/Note.md', 'backslash counts as slash'],
  ['Alpha', 'Projekte/Beta.md', 'Projekte/Alpha.md', 'same folder among three Alphas'],
  ['Alpha', 'Note.md', 'Archiv/Alpha.md', 'fewest folders, then alphabetical (Archiv before Projekte)'],
  ['Alpha', 'Projekte/Sub/x.md', 'Projekte/Sub/Alpha.md', 'same folder deep'],
  ['Alpha', 'Archiv/2025/Bericht.md', 'Archiv/Alpha.md', 'no same folder: fewest folders'],
  ['Sub/Alpha', 'Note.md', 'Projekte/Sub/Alpha.md', 'path suffix'],
  ['Projekte/Alpha', 'Archiv/Alpha.md', 'Projekte/Alpha.md', 'exact path beats same folder'],
  ['Projekte/Sub/Alpha', 'Note.md', 'Projekte/Sub/Alpha.md', 'full deep path'],
  ['jekte/Alpha', 'Note.md', null, 'suffix must start at a folder border'],
  ['./Beta', 'Projekte/Alpha.md', 'Projekte/Beta.md', 'relative ./'],
  ['../Note', 'Ordner/Tief/Ganz tief.md', 'Ordner/Note.md', 'relative ../'],
  ['../../Note', 'Ordner/Tief/Ganz tief.md', 'Note.md', 'relative two up'],
  ['../../../Note', 'Ordner/Tief/Ganz tief.md', null, 'relative above the root'],
  ['./Note', 'Projekte/Beta.md', null, 'relative resolves only relative'],
  ['Sub/Alpha', 'Projekte/Beta.md', 'Projekte/Sub/Alpha.md', 'relative to folder before suffix'],
  ['2026-11-10', 'Note.md', 'Tagebuch/2026-11-10.md', 'date name'],
  ['Bericht', 'Note.md', 'Archiv/2025/Bericht.md', 'deep unique name'],
  ['Ümlaut Notiz', 'Note.md', 'Ümlaut Notiz.md', 'umlaut and space'],
  ['ümlaut notiz', 'Note.md', 'Ümlaut Notiz.md', 'umlaut any case'],
  ['Groß', 'Note.md', 'Groß.md', 'exact spelling wins among case twins'],
  ['groß', 'Note.md', 'groß.md', 'exact spelling wins, other twin'],
  ['GROSS', 'Note.md', null, 'no ß to ss folding'],
  ['Board.canvas', 'Note.md', 'Canvas/Board.canvas', 'canvas with extension'],
  ['Board', 'Note.md', null, 'canvas needs its extension'],
  ['Canvas/Board.canvas', 'Note.md', 'Canvas/Board.canvas', 'canvas with path'],
  ['Tabelle.base', 'Note.md', 'Daten/Tabelle.base', 'base file'],
  ['Punkt.im.Namen', 'Note.md', 'Punkt.im.Namen.md', 'dots in the name are no extension'],
  ['Punkt.im.Namen.md', 'Note.md', 'Punkt.im.Namen.md', 'dots in the name with .md'],
  ['Datei mit Leerzeichen', 'Note.md', 'Leer zeichen/Datei mit Leerzeichen.md', 'spaces'],
  ['  Note  ', 'Projekte/Beta.md', 'Note.md', 'outer spaces trimmed'],
  ['C', 'A/x.md', 'A/C.md', 'same folder among C notes'],
  ['C', 'Note.md', 'A/C.md', 'fewest folders then alphabetical among A/C and X/C'],
  ['B/C', 'X/y.md', 'A/B/C.md', 'suffix B/C'],
  ['C', 'A/B/y.md', 'A/B/C.md', 'same folder deepest'],
  ['Fehlt', 'Note.md', null, 'missing note'],
  ['Projekte/', 'Note.md', null, 'folder is no note'],
  ['Projekte', 'Note.md', null, 'folder name is no note'],
  ['', 'Projekte/Beta.md', 'Projekte/Beta.md', 'empty target is the note itself'],
  ['Alpha.MD', 'Projekte/Beta.md', 'Projekte/Alpha.md', 'upper case .MD'],
  ['Note.pdf', 'Note.md', null, 'other extension does not fall back to the note'],
  ['/', 'Note.md', null, 'only a slash'],
  ['//Note', 'Ordner/x.md', 'Note.md', 'several leading slashes'],
];

for (const [target, source, expected, what] of cases) {
  test(`resolve "${target}" from ${source}: ${what}`, () => {
    assert.equal(r.resolve(target, source), expected);
  });
}

test('adding and removing files changes the resolution', () => {
  const x = new LinkResolver(['A/Note.md']);
  assert.equal(x.resolve('Note', 'B/x.md'), 'A/Note.md');
  x.add('Note.md');
  assert.equal(x.resolve('Note', 'B/x.md'), 'Note.md');
  x.add('B/Note.md');
  assert.equal(x.resolve('Note', 'B/x.md'), 'B/Note.md');
  x.remove('B/Note.md');
  x.remove('Note.md');
  assert.equal(x.resolve('Note', 'B/x.md'), 'A/Note.md');
});

test('shortest link text: the name when it resolves back, else the path', () => {
  assert.equal(r.linkText('Archiv/2025/Bericht.md', 'Note.md'), 'Bericht');
  assert.equal(r.linkText('Projekte/Alpha.md', 'Note.md'), 'Projekte/Alpha');
  assert.equal(r.linkText('Projekte/Alpha.md', 'Projekte/Beta.md'), 'Alpha');
  assert.equal(r.linkText('Canvas/Board.canvas', 'Note.md'), 'Board.canvas');
});

const DOC = ['# Titel', 'Text ^intro', '## Ziele: 2026!', 'a', '### Unterpunkt', 'b', '## Andere', '### Unterpunkt', 'Liste', '- x ^Liste-1', '# [[Link]] im Titel'].join('\n');
const meta = extractMeta(DOC);

const subs: [string, number | null, string][] = [
  ['#Titel', 0, 'plain heading'],
  ['#titel', 0, 'heading any case'],
  ['#Ziele 2026', 2, 'punctuation ignored'],
  ['#Ziele: 2026!', 2, 'punctuation as written'],
  ['#Unterpunkt', 4, 'first match'],
  ['#Andere#Unterpunkt', 7, 'nested picks the one below Andere'],
  ['#Ziele 2026#Unterpunkt', 4, 'nested first section'],
  ['#Titel#Ziele 2026#Unterpunkt', 4, 'three levels'],
  ['#Andere#Ziele 2026', null, 'nested must be inside the section'],
  ['#Fehlt', null, 'missing heading'],
  ['#^intro', 1, 'block id'],
  ['#^INTRO', 1, 'block id any case'],
  ['#^liste-1', 9, 'block id in a list'],
  ['#^fehlt', null, 'missing block'],
  ['#Link im Titel', 10, 'brackets in a heading'],
  ['#', null, 'empty subpath'],
];

for (const [sub, line, what] of subs) {
  test(`subpath "${sub}": ${what}`, () => {
    const s = resolveSubpath(meta, sub);
    if (line === null) assert.equal(s, null);
    else assert.equal(s?.type === 'heading' ? s.heading.line : s?.line, line);
  });
}

test('stripHeading folds link characters', () => {
  assert.equal(stripHeading('A | B # C'), 'a b c');
  assert.equal(stripHeading('  Mehrere   Leer  '), 'mehrere leer');
});
