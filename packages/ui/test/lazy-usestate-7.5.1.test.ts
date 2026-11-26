import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, tick } from './dom.js';

/**
 * 7.5.1: the graph crashed the whole page when its tab was shown a second time ("Cannot destructure property 'ws' of
 * undefined"). The lazy wrapper passed the cached component straight to useState, and useState calls a function
 * argument as an initializer, so the component ran without props. Found in the real installer test behind nginx.
 */

const SRC = fileURLToPath(new URL('../src', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

test('no component is handed to useState as a bare value (it would be called as an initializer)', () => {
  const bad = files(SRC).flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .map((line, i) => ({ f, i: i + 1, line }))
      .filter(({ line }) => /useState<\s*ComponentType<[^>]*>[^>]*>\(\s*[A-Za-z_$][\w$]*\s*\)/.test(line)),
  );
  assert.deepEqual(bad.map(({ f, i }) => `${f}:${i}`), []);
});

test('the pitfall itself: a function given to useState is called, a wrapped one is kept', async () => {
  installDom();
  const { h, render } = await import('preact');
  const { useState } = await import('preact/hooks');
  let calls = 0;
  const Comp = (): null => {
    calls++;
    return null;
  };
  let bare: unknown;
  let wrapped: unknown;
  function Probe() {
    [bare] = useState<unknown>(Comp);
    [wrapped] = useState<unknown>(() => Comp);
    return null;
  }
  const root = document.createElement('div');
  render(h(Probe, null), root);
  await tick(10);
  assert.equal(calls, 1, 'the bare function was called once as an initializer');
  assert.equal(bare, null, 'so the state held its return value, not the component');
  assert.equal(wrapped, Comp, 'the wrapped form keeps the component');
  render(null, root);
});
