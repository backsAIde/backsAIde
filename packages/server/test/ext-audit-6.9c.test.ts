import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_KEYS_PER_MINUTE, RefusalLog } from '../src/ext/audit.js';
import { ExtStore } from '../src/ext/store.js';

/**
 * Review 6.9c (R69C-1): security entries are kept apart from refusals, append-only and never evicted; refusals and
 * dropped events are counted per person, extension, vault and reason per minute, with a limit per person.
 */

test('security entries survive any number of refusals and a restart; the file only grows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-audit-'));
  try {
    const master = randomBytes(32);
    const s = await ExtStore.open(dir, master);
    await s.audit({ user: 'u1', ext: 'x', vault: 'v', what: 'enabled', detail: 'process:terminal' });
    await s.audit({ user: 'u1', ext: 'x', vault: 'v', what: 'terminal.start', detail: 'pid 1' });
    for (let i = 0; i < 5000; i++) void s.audit({ user: 'm', ext: `e${i % 7}`, vault: 'v2', what: 'terminal.refused', detail: 'not_found' });
    await s.audit({ user: 'm', ext: 'x', vault: 'v2', what: 'event.dropped', detail: 'too many events' });
    assert.deepEqual(s.auditLog('security').map((e) => e.what), ['enabled', 'terminal.start']);
    const refusals = s.auditLog('refusals');
    assert.ok(refusals.length <= 8, `refusals are counters, not 5000 entries: ${refusals.length}`);
    assert.equal(refusals.filter((e) => e.what === 'terminal.refused').reduce((n, e) => n + (e.count ?? 0), 0), 5000);
    const size = (await readFile(join(dir, 'ext', 'security.log'))).length;
    await new Promise((r) => setTimeout(r, 700));
    const again = await ExtStore.open(dir, master);
    assert.deepEqual(again.auditLog('security').map((e) => e.what), ['enabled', 'terminal.start']);
    await again.audit({ user: 'u1', ext: 'x', vault: 'v', what: 'disabled', detail: '' });
    assert.ok((await readFile(join(dir, 'ext', 'security.log'))).length > size, 'appended, never rewritten shorter');
    assert.equal(again.securityLogInfo().alert, false);
    // The secret value never reaches the log: only the name.
    assert.ok(!(await readFile(join(dir, 'ext', 'security.log'), 'utf8')).includes('process:terminal'), 'encrypted');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('refusals: one counter per person, extension, vault and reason per minute; a limit of different ones per person', () => {
  const log = new RefusalLog([]);
  const t = Date.UTC(2026, 10, 19, 12, 0, 5);
  for (let i = 0; i < 100; i++) log.add({ user: 'm', ext: 'a', vault: 'v', what: 'terminal.refused', detail: 'not_found' }, t);
  for (let i = 0; i < 100; i++) log.add({ user: 'm', ext: `x${i}`, vault: 'v', what: 'terminal.refused', detail: 'not_found' }, t);
  log.add({ user: 'other', ext: 'a', vault: 'v', what: 'terminal.refused', detail: 'not_found' }, t);
  log.add({ user: 'm', ext: 'a', vault: 'v', what: 'terminal.refused', detail: 'not_found' }, t + 60_000);
  const e = log.entries();
  const mine = e.filter((x) => x.user === 'm' && x.at === new Date(Date.UTC(2026, 10, 19, 12, 0, 0)).toISOString());
  assert.equal(mine.length, MAX_KEYS_PER_MINUTE + 1, 'the limit plus one "suppressed" counter');
  assert.equal(mine.find((x) => x.ext === 'a')?.count, 100);
  assert.equal(mine.find((x) => x.what === 'audit.suppressed')?.count, 100 - (MAX_KEYS_PER_MINUTE - 1));
  assert.equal(e.filter((x) => x.user === 'other').length, 1, 'another person is not limited by m');
  assert.equal(e.at(-1)?.count, 1, 'a new minute starts a new counter');
});
