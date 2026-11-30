import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CtWatch, CT_EVERY, JUDGE_AFTER, nextAsk, type CtEntry } from '../src/zustand/ct.js';

/**
 * 8.5.0: a certificate for the own domain that this server never showed is a sign that somebody redirects the name.
 * crt.sh is replaced by a list; time is a counter.
 */

const H = 60 * 60_000;
const DOMAIN = 'notizen.example.de';

async function watch(start = Date.UTC(2026, 11, 1, 8, 30)) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ct-'));
  let now = start;
  let list: CtEntry[] | null = [];
  let asked = 0;
  const w = new CtWatch(dir, async () => {
    asked++;
    return list;
  }, () => now);
  return { dir, w, set: (l: CtEntry[] | null) => (list = l), at: (t: number) => (now = t), now: () => now, asked: () => asked };
}

test('8.5.0 ct: the first look takes the listed certificates as known; a new foreign one turns red after the grace time', async () => {
  const t0 = Date.UTC(2026, 11, 1, 8, 30);
  const c = await watch(t0);
  c.set([{ serial: '0a1b', notBefore: t0 - 40 * 24 * H }]);
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' });
  // Not asked again before it is due.
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' });
  assert.equal(c.asked(), 1);

  // A certificate nobody here showed, issued now: not judged yet (could be the own renewal).
  c.at(t0 + CT_EVERY + H);
  c.set([{ serial: '0a1b', notBefore: t0 - 40 * 24 * H }, { serial: 'ff00', notBefore: c.now() - H }]);
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' });
  // Half a day later it is still unknown: red.
  c.at(c.now() + CT_EVERY + H);
  const v = await c.w.check(DOMAIN);
  assert.equal(v.state, 'red');
  assert.equal(v.state === 'red' && v.serial, 'ff00');
  // A failed look later keeps the red verdict.
  c.at(c.now() + CT_EVERY + H);
  c.set(null);
  assert.equal((await c.w.check(DOMAIN)).state, 'red');
  // Only domain and verdict are kept, no secret.
  assert.match(await readFile(join(c.dir, 'ct-bekannt.json'), 'utf8'), /notizen\.example\.de/);
});

test('8.5.0 ct: what the server showed itself (self-check, own file) is its own, also when seen before the first look', async () => {
  const t0 = Date.UTC(2026, 11, 1, 8, 30);
  const c = await watch(t0);
  await c.w.seen(DOMAIN, '00:AB:CD');
  c.set([{ serial: 'abcd', notBefore: t0 - 50 * 24 * H }, { serial: '1234', notBefore: t0 - 60 * 24 * H }]);
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' }, 'older certificates of the first look are not judged');
  // The own renewal: listed, seen by the self-check in time.
  c.at(t0 + CT_EVERY + H);
  await c.w.seen(DOMAIN, 'BEEF');
  c.set([{ serial: 'abcd', notBefore: t0 }, { serial: 'beef', notBefore: c.now() - JUDGE_AFTER - H }]);
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' });
});

test('8.5.0 ct: unreachable crt.sh is "unknown" (yellow), never green; without a domain the check is off', async () => {
  const c = await watch();
  c.set(null);
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'yellow', why: 'ct_unknown' });
  assert.deepEqual(await c.w.check(null), { state: 'off' });
});

test('8.5.0 ct: the owner can accept a reported certificate as their own', async () => {
  const t0 = Date.UTC(2026, 11, 1, 8, 30);
  const c = await watch(t0);
  c.set([]);
  await c.w.check(DOMAIN);
  c.at(t0 + CT_EVERY + 2 * JUDGE_AFTER);
  c.set([{ serial: 'cafe', notBefore: t0 }]);
  assert.equal((await c.w.check(DOMAIN)).state, 'red');
  await c.w.accept(DOMAIN, 'CAFE');
  assert.deepEqual(await c.w.check(DOMAIN), { state: 'green' });
});

test('8.5.0 ct: crt.sh is asked at a random minute, never in the first ten minutes of an hour', () => {
  for (let i = 0; i < 200; i++) {
    const t = nextAsk(Date.UTC(2026, 11, 1, 7, 55), CT_EVERY);
    assert.ok(new Date(t).getUTCMinutes() >= 10);
    assert.ok(t >= Date.UTC(2026, 11, 1, 7, 55) + CT_EVERY);
  }
});

test('8.5.0 ct (security review, finding 2): only own certificate files count; without them a warning, never a guess', async () => {
  const { Zustand } = await import('../src/zustand/center.js');
  const { writeFile } = await import('node:fs/promises');
  const make = async (own: { serial: string }[]) => {
    const t = await watch();
    t.set([{ serial: 'aa', notBefore: t.now() - H }]);
    await writeFile(join(t.dir, 'keys.json'), JSON.stringify({ v: 1, entries: [] }));
    const z = new Zustand({
      dataDir: t.dir, envPrimary: null, envSecond: null, pause: (fn) => fn(), masterKey: () => null, failedSignIns: () => 0,
      ownerRechner: () => null, disk: async () => ({ free: 50, total: 100 }), memory: () => ({ free: 50, total: 100 }),
      ct: t.w, ownCerts: async () => own,
      // The self-check answered: under 8.5.0 before the review its certificate counted as own. Not any more.
      probes: { ctDomain: async () => DOMAIN, domain: async () => ({ kind: 'self' }), clock: async () => null, pi: async () => ({ temp: null, throttled: null }), writable: async () => true, wake: async () => null },
    });
    await z.ready();
    return (await z.checks()).find((c) => c.name === 'ct');
  };
  const none = await make([]);
  assert.equal(none?.state, 'yellow');
  assert.equal(none?.why, 'ct_no_own_cert');
  assert.equal((await make([{ serial: 'aa' }]))?.state, 'green');
});
