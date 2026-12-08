import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

/**
 * 8.6.0 (owner, 03.12.2026, and a headless check of every page at 390, 820 and 1440 px): the tab bars of the pages
 * scrolled sideways beside empty space; on a phone a long select widened the whole page; and the work area's tab bar
 * covered the main menu ("Verwaltung" could not be tapped).
 */

const css = readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8');
const esc = (x: string): string => x.replace(/[.*+?^$()|[\]\{}]/g, '\$&');
const rule = (sel: string): string => new RegExp('(?:^|\n)' + esc(sel) + ' \{([^}]*)\}').exec(css)?.[1] ?? '';

test('page tabs wrap; one scrolling row only on narrow phones', () => {
  assert.match(rule('.tabs'), /flex-wrap: wrap/);
  assert.doesNotMatch(rule('.tabs'), /overflow-x: auto/);
  assert.match(css, /@media \(max-width: 480px\) \{ \.tabs \{ flex-wrap: nowrap; overflow-x: auto;/);
});

test('the page column, fields and selects stay inside the page', () => {
  for (const sel of ['.page', '.sub', '.field']) assert.match(rule(sel), /grid-template-columns: minmax\(0, 1fr\)/, sel);
  assert.match(css, /\.page select, \.main select \{ max-width: 100%; \}/);
  assert.match(css, /\.row > label \{ min-width: 0; max-width: 100%; \}/);
});

test('the main menu lies above the tab bar of the work area (z-index 20)', () => {
  assert.equal(Number(/z-index: (\d+)/.exec(rule('.top-left > .menu'))?.[1]) > 20, true);
  assert.equal(Number(/z-index: (\d+)/.exec(rule('.top-left > .menu-scrim'))?.[1]) > 20, true);
});
