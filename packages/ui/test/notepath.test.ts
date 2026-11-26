import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notePathFromInput } from '../src/notepath.js';

test('plain name and folder paths become valid note paths', () => {
  assert.equal(notePathFromInput('Einkauf'), 'Einkauf.md');
  assert.equal(notePathFromInput('Rezepte/Kuchen'), 'Rezepte/Kuchen.md');
  assert.equal(notePathFromInput('Rezepte/Kuchen.md'), 'Rezepte/Kuchen.md');
});

test('a folder name with a trailing slash creates a first note in it', () => {
  assert.equal(notePathFromInput('Einkauf/'), 'Einkauf/Neue Notiz.md');
  assert.equal(notePathFromInput('A/B/'), 'A/B/Neue Notiz.md');
});

test('a leading slash with one word means a folder', () => {
  assert.equal(notePathFromInput('/Pi'), 'Pi/Neue Notiz.md');
  assert.equal(notePathFromInput('/Pi/Plan'), 'Pi/Plan.md');
});

test('typing slips are repaired instead of refused', () => {
  assert.equal(notePathFromInput('/Einkauf//Liste/'), 'Einkauf/Liste/Neue Notiz.md');
  assert.equal(notePathFromInput('Einkauf\\Liste'), 'Einkauf/Liste.md');
  assert.equal(notePathFromInput('../x'), 'x.md');
  assert.equal(notePathFromInput('C:Test'), 'C-Test.md');
  assert.equal(notePathFromInput('  Ordner / Notiz  '), 'Ordner/Notiz.md');
});

test('empty or hopeless input gives nothing', () => {
  assert.equal(notePathFromInput(''), null);
  assert.equal(notePathFromInput('///'), null);
  assert.equal(notePathFromInput('.md'), null);
  assert.equal(notePathFromInput('x'.repeat(400)), null);
});
