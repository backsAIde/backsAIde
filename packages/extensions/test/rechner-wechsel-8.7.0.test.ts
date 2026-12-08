import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZENTRALE_HTML, machinesHtml, machinesOf, projectsWhere, whereNote } from '../src/agenten-cockpit/zentrale.js';

/**
 * 8.7.0 (owner, 06.12.2026): the cockpit says on which computer a session runs and which computers before it did not
 * answer, and with two or more computers the person picks which one Claude tries first.
 */

const SURFACE = { id: '0123456789abcdef', name: 'Surface', connected: false };
const WERKSTATT = { id: 'fedcba9876543210', name: 'Werkstatt-PC', connected: true };

test('the note of a tab says where it runs and who was not reachable', () => {
  const list = [{ id: 'a', machine: 'Werkstatt-PC', skipped: ['Surface'] }, { id: 'b', machine: 'Surface', skipped: [] }, { id: 'c', onPc: false }];
  assert.equal(whereNote(list, 'a'), 'Läuft auf „Werkstatt-PC“, „Surface“ war nicht erreichbar.');
  assert.equal(whereNote(list, 'b'), 'Läuft auf „Surface“.');
  assert.equal(whereNote([{ id: 'x', machine: 'Handy', skipped: ['Surface', 'Werkstatt-PC'] }], 'x'), 'Läuft auf „Handy“, „Surface“ und „Werkstatt-PC“ waren nicht erreichbar.');
  // On the server, an older server, or no answer: nothing.
  for (const l of [list, null, 'x', [{ id: 'c', machine: '' }]]) assert.equal(whereNote(l, 'c'), '', JSON.stringify(l));
});

test('the choice of the first computer appears only with two or more, the first one pressed', () => {
  assert.equal(machinesHtml([]), '');
  assert.equal(machinesHtml([WERKSTATT]), '');
  const html = machinesHtml([SURFACE, WERKSTATT]);
  assert.match(html, /Claude versucht zuerst „Surface“/);
  assert.match(html, /data-action="z-machine" data-id="m0" aria-pressed="true"/);
  assert.match(html, /data-id="m1" aria-pressed="false"/);
  assert.match(html, /nicht verbunden/);
  // Names are escaped (they come from the computer).
  assert.ok(!machinesHtml([{ ...SURFACE, name: '<b>x</b>' }, WERKSTATT]).includes('<b>x</b>'));
  assert.ok(ZENTRALE_HTML.includes('id="z-machines"'));
});

test('only well-formed computers of the answer are taken', () => {
  assert.deepEqual(machinesOf({ machines: [SURFACE, { id: '../x', name: 'a', connected: true }, { id: WERKSTATT.id, name: 3, connected: true }, null, WERKSTATT] }), [SURFACE, WERKSTATT]);
  for (const r of [null, {}, { machines: 'x' }]) assert.deepEqual(machinesOf(r), []);
});

test('the overview names the computer a new session starts on', () => {
  assert.match(projectsWhere('pc', 'Werkstatt-PC'), /^Auf deinem Rechner „Werkstatt-PC“, im Arbeitsordner/);
  assert.match(projectsWhere('pc'), /^Auf deinem Rechner, im Arbeitsordner/);
});
