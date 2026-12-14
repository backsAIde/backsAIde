import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './dom.js';

before(() => {
  installDom();
});

test('9.1.8: the start-page logo has the phone word mark and, for computers, the large head above the letters', async () => {
  const { h, render } = await import('preact');
  const { LogoCard } = await import('../src/app/brand.js');
  const box = document.createElement('div');
  render(h(LogoCard, { onHome: () => undefined }), box);
  const src = [...box.querySelectorAll('img')].map((i) => `${i.className}|${i.getAttribute('src')}`);
  assert.deepEqual(src, [
    'logo-wort logo-phone brand-wort--dunkel|./logo-wort.svg',
    'logo-wort logo-phone brand-wort--hell|./logo-wort-hell.svg',
    'logo-kopf-gross logo-desk|./logo-kopf.svg',
    'logo-wort logo-desk brand-wort--dunkel|./logo-schrift.svg',
    'logo-wort logo-desk brand-wort--hell|./logo-schrift-hell.svg',
  ]);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width: 760px\) \{ \.logo-card \.logo-desk \{ display: none !important; \} \}/);
  assert.match(css, /@media \(min-width: 761px\) \{ \.logo-card \.logo-phone \{ display: none !important; \} \}/);
  const build = readFileSync(new URL('../../../scripts/build-ui.mjs', import.meta.url), 'utf8');
  for (const f of ['logo-schrift.svg', 'logo-schrift-hell.svg', 'logo-kopf.svg']) assert.ok(build.includes(`'/${f}'`), f);
});
