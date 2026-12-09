import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** 9.1.0 (owner 06.12.2026): a banner once seen stays away until its content changes or the situation gets worse. */

before(() => {
  installDom();
});

test('Zustand banner: the same or a better situation stays away, a worse one comes back', async () => {
  const { fingerprint, zustandNotWorse } = await import('../src/app/hinweise.js');
  const seen = fingerprint(['critical', 'restarts=red:11', 'disk=yellow']);
  assert.equal(zustandNotWorse(seen, seen), true, 'same content');
  assert.equal(zustandNotWorse(seen, fingerprint(['critical', 'restarts=red:9', 'disk=yellow'])), true, 'fewer restarts');
  assert.equal(zustandNotWorse(seen, fingerprint(['critical', 'restarts=red:11'])), true, 'a check went green');
  assert.equal(zustandNotWorse(seen, fingerprint(['warning', 'disk=yellow'])), true, 'better overall');
  assert.equal(zustandNotWorse(seen, fingerprint(['critical', 'restarts=red:13', 'disk=yellow'])), false, 'more restarts');
  assert.equal(zustandNotWorse(seen, fingerprint(['critical', 'restarts=red:11', 'disk=red'])), false, 'a check got worse');
  assert.equal(zustandNotWorse(seen, fingerprint(['critical', 'restarts=red:11', 'disk=yellow', 'second=yellow'])), false, 'a new check');
  assert.equal(zustandNotWorse(fingerprint(['warning', 'disk=yellow']), fingerprint(['critical', 'disk=yellow'])), false, 'worse overall');
  assert.equal(zustandNotWorse('h:00000000:200', 'h:11111111:200'), false, 'shortened fingerprints only match exactly');
});

test('seen: a banner in sight for 3 seconds while the page is visible is kept on the server until its content changes', async () => {
  const { h, render } = await import('preact');
  const { SeenMarks, SEEN_AFTER_MS } = await import('../src/app/hinweise.js');
  assert.equal(SEEN_AFTER_MS, 3000);
  const posts: unknown[] = [];
  const old = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: { method?: string; body?: string }) => {
    if (init?.body) posts.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ seen: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const vis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let state = 'hidden';
  Object.defineProperty(document, 'visibilityState', { get: () => state, configurable: true });
  const root = document.createElement('div');
  document.body.appendChild(root);
  try {
    const list = [{ id: 'mfa' as const, fp: 'off' }, { id: 'update' as const, fp: '9.2.0' }];
    render(h(SeenMarks, { list }), root);
    await tick(SEEN_AFTER_MS + 300);
    assert.deepEqual(posts, [], 'a hidden tab does not count');
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await tick(SEEN_AFTER_MS - 1000);
    assert.deepEqual(posts, [], 'not before 3 seconds');
    await tick(1300);
    assert.deepEqual(posts, [{ id: 'mfa', fingerprint: 'off', days: 30 }], 'the first one at once; security reminders come back after 30 days');
    // One after the other (the server takes one change a second per person).
    await tick(1300);
    assert.deepEqual(posts.length, 2);
    assert.deepEqual(posts[1], { id: 'update', fingerprint: '9.2.0', days: null });
    // The same content again in this visit: nothing more is sent.
    render(h(SeenMarks, { list: [...list] }), root);
    await tick(SEEN_AFTER_MS + 300);
    assert.equal(posts.length, 2);
  } finally {
    render(null, root);
    globalThis.fetch = old;
    if (vis) Object.defineProperty(document, 'visibilityState', vis);
    else delete (document as unknown as Record<string, unknown>).visibilityState;
  }
});
