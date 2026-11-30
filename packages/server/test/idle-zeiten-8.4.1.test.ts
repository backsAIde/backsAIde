import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { WEB_IDLE_TERM_MS } from '../src/app/keys.js';
import { WEB_IDLE_MS } from '../src/service.js';

/**
 * 8.4.1: the browser signs out after 10 minutes without input (the owner's wish, 29.11.2026). The page's time lives in the
 * UI package (idle.tsx), read here as text because the packages do not import each other. The server must never end
 * a session before the page has warned and signed out, so its limits are a little longer than the page's.
 */
const idleSrc = readFileSync(new URL('../../ui/src/app/idle.tsx', import.meta.url), 'utf8');
const minutes = (name: string): number => {
  const m = new RegExp(`export const ${name} = (\\d+) \\* 60_000;`).exec(idleSrc);
  assert.ok(m, `${name} not found in idle.tsx`);
  return Number(m[1]);
};

test('the page signs out after 10 minutes, the server only a little later', () => {
  assert.equal(minutes('IDLE_MS'), 10);
  assert.equal(WEB_IDLE_MS, 12 * 60_000);
  assert.ok(WEB_IDLE_MS > minutes('IDLE_MS') * 60_000);
  assert.ok(WEB_IDLE_TERM_MS > minutes('IDLE_TERMINAL_MS') * 60_000);
});

test('the texts the person reads say 10 minutes, not 5', () => {
  const files = ['../../ui/src/app/auto-signout.tsx', '../../ui/src/i18n-en.ts', '../../../DATENSCHUTZ.md', '../../../docs/ANLEITUNG.md'];
  for (const f of files) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /nach 5 Minuten ohne Eingabe|after 5 minutes without input|statt 5 Minuten|instead of 5\b|Wieder 5 Minuten|normale Zeit \(5 Minuten\)/, f);
  }
});
