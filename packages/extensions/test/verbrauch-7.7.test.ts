import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseUsage, plainText, usageHtml } from '../src/agenten-cockpit/zentrale.js';

/**
 * 7.7.0: the subscription limits in the Kommandozentrale, read back from the cockpit's status line in the terminal
 * output (the line itself: server/test/statusline-7.7).
 */

test('the page reads the line back from terminal output with colours and cursor moves', () => {
  const line = 'Opus · Kontext 20 % · Abo: 5 Std. 81 % bis Mi., 12:06 · Woche 12 %\n';
  const noisy = `\u001b[2K\u001b[1G\u001b[38;5;245m${line.replace('Abo:', '\u001b[0mAbo:')}\u001b]0;Titel\u0007`;
  const u = parseUsage(`Ausgabe davor\r\n${noisy}`, 5);
  assert.ok(u);
  assert.equal(u.five, 81);
  assert.equal(u.week, 12);
  assert.equal(u.fiveUntil, 'Mi., 12:06');
  assert.equal(u.weekUntil, '');
  assert.equal(u.none, false);
  const html = usageHtml(u);
  assert.match(html, /5 Stunden: <b>81 %<\/b>/);
  assert.match(html, /class="bar hoch"/, 'at 80 % or more the bar stands out');
  assert.match(html, /Woche: <b>12 %<\/b>/);
});

test('the newest line wins; "noch keine Angabe" and plain text without a line', () => {
  const u = parseUsage('· Abo: 5 Std. 10 % · Woche 5 %\r\n… · Abo: 5 Std. 11 % · Woche 5 %\r\n', 1);
  assert.equal(u?.five, 11);
  assert.equal(parseUsage('· Abo: noch keine Angabe\r\n', 1)?.none, true);
  assert.match(usageHtml(parseUsage('· Abo: noch keine Angabe', 1)), /noch keine Abo-Grenzen/);
  assert.equal(parseUsage('nichts davon', 1), null);
  assert.equal(parseUsage('Abo: irgendwas', 1), null);
  assert.match(usageHtml(null), /Erscheint, sobald Claude/);
});

test('text the program prints cannot inject markup into the box', () => {
  const u = parseUsage('Abo: 5 Std. 50 % bis <img src=x> · Woche 1 %', 1);
  assert.ok(u);
  assert.doesNotMatch(usageHtml(u), /<img/);
  assert.equal(plainText('a\u001b[31mb\u0007c'), 'abc');
});
