import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCENTS, DEFAULT_APPEARANCE, sanitizeAppearance } from '../src/theme.js';

test('accent colours of earlier versions (brown, pink) fall back to the default', () => {
  for (const old of ['#C47A3D', '#A64B6B', '#E0A15F', '#c47a3d']) {
    assert.equal(sanitizeAppearance({ accent: old }).accent, null);
  }
});

test('current accents and own colours are kept', () => {
  for (const c of ACCENTS) assert.equal(sanitizeAppearance({ accent: c.value }).accent, c.value);
  assert.equal(sanitizeAppearance({ accent: '#123456' }).accent, '#123456');
});

test('no preset accent is brown or pink', () => {
  for (const c of ACCENTS) {
    const n = parseInt(c.value.slice(1), 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    assert.ok(!(r > g && g > b && r - b > 60), `${c.name} looks brown or orange`);
    assert.ok(!(r >= b && b > g && r - g > 60), `${c.name} looks pink or magenta`);
  }
});

test('7.2: the default accent (violet of the logo) is readable on every surface and carries readable text', async () => {
  const { contrast, onAccent, DEFAULT_ACCENT } = await import('../src/theme.js');
  for (const bg of ['#ffffff', '#fdfcfd', '#f2eff3']) assert.ok(contrast(DEFAULT_ACCENT.light, bg) >= 4.5, `light on ${bg}`);
  for (const bg of ['#1a191b', '#121113', '#232225']) assert.ok(contrast(DEFAULT_ACCENT.dark, bg) >= 4.5, `dark on ${bg}`);
  assert.ok(contrast(DEFAULT_ACCENT.light, '#ffffff') >= 4.5 && onAccent(DEFAULT_ACCENT.light) === '#FFFFFF');
  assert.ok(contrast(DEFAULT_ACCENT.dark, '#120f1f') >= 4.5);
});

test('defaults are complete', () => {
  assert.deepEqual(sanitizeAppearance(null), DEFAULT_APPEARANCE);
});

test('every accent is readable on the surface and carries readable text, in light and dark', async () => {
  const { contrast, onAccent, readableAccent } = await import('../src/theme.js');
  const colours = [...ACCENTS.map((c) => c.value), '#2B3340', '#FFFF00', '#000000', '#2F6FDE'];
  for (const c of colours) {
    const light = readableAccent(c, false);
    const dark = readableAccent(c, true);
    assert.ok(contrast(light, '#ffffff') >= 4.5, `${c} on white: ${contrast(light, '#ffffff').toFixed(2)}`);
    assert.ok(contrast(dark, '#1a1e26') >= 4.5, `${c} on dark: ${contrast(dark, '#1a1e26').toFixed(2)}`);
    assert.ok(contrast(onAccent(light), light) >= 4.5, `text on ${light}`);
    assert.ok(contrast(onAccent(dark), dark) >= 4.5, `text on ${dark}`);
  }
});
