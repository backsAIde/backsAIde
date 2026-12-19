import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseLook } from '../src/app/look.js';
import { AGENTIC_RED, PALETTE, contrast } from '../src/theme.js';

/** 9.1.19 (owner): Sebastian's "Agentic OS" look gives the whole page red accents instead of violet. */

const src = (f: string): string => readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');
const styles = src('styles.css');

test('9.1.19 look: the red values in styles.css are the ones in theme.ts, light and dark', () => {
  const light = /:root\[data-look='agentic'\] \{([^}]*)\}/.exec(styles)?.[1] ?? '';
  const dark = /:root\[data-look='agentic'\]\[data-theme='dark'\] \{([^}]*)\}/.exec(styles)?.[1] ?? '';
  for (const [block, pal] of [[light, AGENTIC_RED.light], [dark, AGENTIC_RED.dark]] as const) {
    for (const k of ['accent', 'accent-hover', 'on-accent', 'accent-soft', 'accent-text', 'focus'] as const) {
      assert.match(block, new RegExp(`--${k}: ${pal[k]} !important`), `${k} ${pal[k]}`);
    }
    assert.match(block, new RegExp(`linear-gradient\\(135deg, ${pal['grad-from']}, ${pal['grad-to']}\\)`));
  }
  assert.match(styles, /:root\[data-look='agentic'\] button\.primary[^{]*\{ background-image: var\(--look-grad\)/);
});

test('9.1.19 look: red is readable (WCAG AA) and no violet is left in it', () => {
  for (const mode of ['light', 'dark'] as const) {
    const r = AGENTIC_RED[mode];
    const p = PALETTE[mode];
    assert.ok(contrast(r['on-accent'], r.accent) >= 4.5, `${mode} button text`);
    assert.ok(contrast(r['on-accent'], r['grad-from']) >= 4.5, `${mode} gradient start`);
    assert.ok(contrast(r['on-accent'], r['grad-to']) >= 4.5, `${mode} gradient end`);
    assert.ok(contrast(r['accent-text'], r['accent-soft']) >= 4.5, `${mode} quiet control`);
    assert.ok(contrast(r['accent-text'], p.surface) >= 4.5, `${mode} link on the page`);
    assert.ok(contrast(r.focus, p.bg) >= 3, `${mode} focus ring`);
    for (const v of Object.values(r)) assert.ok(!Object.values({ a: p.accent, b: p['accent-soft'], c: p['accent-text'] }).includes(v as never), `${mode} ${v}`);
  }
});

test('9.1.19 look: only the two known looks count, anything else is no look', () => {
  assert.equal(parseLook('agentic'), 'agentic');
  assert.equal(parseLook('cockpit'), 'cockpit');
  assert.equal(parseLook('red'), null);
  assert.equal(parseLook(null), null);
});
