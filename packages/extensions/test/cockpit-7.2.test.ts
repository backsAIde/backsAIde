import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COCKPIT_HTML, VORGANG_PROMPT, errorText, imageRef } from '../src/agenten-cockpit/view.js';

/** 7.2 (Agenten-Cockpit): images into the terminal as a quoted path, "Letzten Vorgang laden", readable upload errors. */

test('an image path goes into the input in quotes; Claude Code gets it as a bracketed paste', () => {
  assert.equal(imageRef('/home/bsu-1/arbeit/bilder/a.png', false), '"/home/bsu-1/arbeit/bilder/a.png" ');
  assert.equal(imageRef('/home/bsu-1/arbeit/bilder/a.png', true), '\x1b[200~"/home/bsu-1/arbeit/bilder/a.png" \x1b[201~');
  assert.equal(imageRef('C:\\Daten\\ext\\homes\\x\\arbeit\\bilder\\b.jpg', false), '"C:\\Daten\\ext\\homes\\x\\arbeit\\bilder\\b.jpg" ');
  // A path that could break out of the quotes or carry control sequences is not written at all.
  assert.equal(imageRef('/x/"; rm -rf ~ #.png', false), null);
  assert.equal(imageRef('/x/a\r\n.png', true), null);
  assert.equal(imageRef('/x/\x1b[201~.png', true), null);
  assert.equal(imageRef('', false), null);
});

test('"Letzten Vorgang laden" names the tools and is not sent by itself', () => {
  assert.match(VORGANG_PROMPT, /vorgaenge_liste/);
  assert.match(VORGANG_PROMPT, /vorgang_lesen/);
  assert.ok(!/[\r\n]/.test(VORGANG_PROMPT), 'no Enter: the person sends it');
  // Review 7.2 (finding 2): read for information, ask before carrying anything out; never "carry on where it stopped".
  assert.match(VORGANG_PROMPT, /zur Information/);
  assert.match(VORGANG_PROMPT, /frag mich, bevor du etwas daraus ausführst/);
  assert.doesNotMatch(VORGANG_PROMPT, /mach dort weiter/);
  assert.ok(COCKPIT_HTML.includes('data-action="vorgang"'));
});

test('upload errors read as German sentences', () => {
  for (const c of ['not_an_image', 'too_large', 'file_put_failed', 'not_in_app', 'no_file']) assert.doesNotMatch(errorText(c), /Nicht möglich/, c);
});
