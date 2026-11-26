import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_APPEARANCE, onAccent, sanitizeAppearance } from '../src/theme.js';

test('appearance from the server is sanitised', () => {
  assert.deepEqual(sanitizeAppearance(undefined), DEFAULT_APPEARANCE);
  const a = sanitizeAppearance({ mode: 'dark', accent: 'javascript:1', noteFont: 'comic', density: 'compact', radius: 99 });
  assert.equal(a.mode, 'dark');
  assert.equal(a.accent, null);
  assert.equal(a.noteFont, 'sans');
  assert.equal(a.density, 'compact');
  assert.equal(a.radius, 20);
  assert.equal(sanitizeAppearance({ accent: '#6B8F71' }).accent, '#6B8F71');
});

test('text on accent colours stays readable', () => {
  assert.equal(onAccent('#FFFFFF'), '#14181F');
  assert.equal(onAccent('#1F1A16'), '#FFFFFF');
});

import { buildOverview, folderOf } from '../src/overview.js';

test('overview counts notes per top-level folder and links between folders', () => {
  const o = buildOverview([
    { path: 'Projekte/Idee.md', content: 'siehe [[Einkauf]] und [[Projekte/Plan]] und [[Einkauf]]' },
    { path: 'Projekte/Plan.md', content: 'nichts' },
    { path: 'Haushalt/Einkauf.md', content: '[[Idee]] [[gibt es nicht]]' },
    { path: 'lose.md', content: '[[Idee|Anzeigename]]' },
  ]);
  assert.equal(o.total, 4);
  assert.deepEqual(o.folders.map((f) => [f.name, f.notes, f.inner]), [['Projekte', 2, 1], ['', 1, 0], ['Haushalt', 1, 0]]);
  const pair = (a: string, b: string) => o.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))?.count;
  assert.equal(pair('Projekte', 'Haushalt'), 2);
  assert.equal(pair('Projekte', ''), 1);
  assert.equal(o.links.length, 2);
});

test('overview exposes no note titles or text', () => {
  const o = buildOverview([{ path: 'Geheim/Mein Passwort Tipp.md', content: 'sehr privater Text [[Anderes]]' }]);
  const json = JSON.stringify(o);
  assert.ok(!json.includes('Passwort') && !json.includes('privater'));
  assert.equal(folderOf('a.md'), '');
  assert.equal(folderOf('x/y/z.md'), 'x');
});