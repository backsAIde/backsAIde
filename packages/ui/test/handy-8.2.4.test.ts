import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { test } from 'node:test';
import { backStep, type BackState } from '../src/workspace/back.js';

/** 8.2.4: findings of the demo video on a phone (Android back key, pictures of the app). */

const phone: BackState = { dialog: false, narrow: true, leftOpen: false, rightOpen: false, listShown: true, canBack: false };

test('back key on a phone: from a note (8.2.5: or none) to the list, from the list out of the app', () => {
  assert.equal(backStep(phone), 'show-list');
  assert.equal(backStep({ ...phone, leftOpen: true }), 'exit');
  assert.equal(backStep({ ...phone, canBack: true }), 'history');
  assert.equal(backStep({ ...phone, leftOpen: true, canBack: true }), 'close-drawer');
  assert.equal(backStep({ ...phone, leftOpen: true, listShown: false }), 'close-drawer');
  assert.equal(backStep({ ...phone, rightOpen: true }), 'close-drawer');
  assert.equal(backStep({ ...phone, dialog: true, leftOpen: true }), 'close-dialog');
});

test('back key in a wide window: dialogs and history only', () => {
  const wide = { ...phone, narrow: false, leftOpen: true };
  assert.equal(backStep(wide), 'exit');
  assert.equal(backStep({ ...wide, canBack: true }), 'history');
  assert.equal(backStep({ ...wide, dialog: true }), 'close-dialog');
});

test('a page handler that is replaced is not cleared by the cleanup of the one before', () => {
  for (const f of ['../src/app/App.tsx', '../src/workspace/Workspace.tsx']) {
    const src = readFileSync(join(import.meta.dirname, f), 'utf8');
    assert.match(src, /if \(window\.__bsaBack === back\) window\.__bsaBack = undefined;/, f);
    assert.doesNotMatch(src, /^\s*window\.__bsaBack = undefined;/m, f);
  }
});

test('the app serves every file type of the bundled UI with its own type (svg showed as a broken picture)', () => {
  const java = readFileSync(join(import.meta.dirname, '../../android/app/src/main/java/de/backsaide/app/MainActivity.java'), 'utf8');
  const known = new Set([...java.matchAll(/"([a-z0-9]+)", "[a-z]+\/[a-z0-9.+-]+"/g)].map((m) => m[1]));
  assert.equal(java.match(/"svg", "([^"]+)"/)?.[1], 'image/svg+xml');
  const dist = join(import.meta.dirname, '../dist-web');
  const exts = new Set(['md', 'txt']);
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (extname(f)) exts.add(extname(f).slice(1).toLowerCase());
    }
  };
  if (existsSync(dist)) walk(dist);
  for (const e of ['svg', 'png', 'woff2', 'js', 'css', 'html', 'webmanifest']) exts.add(e);
  for (const e of exts) assert.ok(known.has(e), `type of .${e} missing in MainActivity.ASSET_TYPES`);
});
