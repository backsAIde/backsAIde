import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTO_WAIT_MS, AutoUpdate, AutoUpdateError } from '../src/update/auto.js';
import type { UpdateControl } from '../src/update/control.js';

/**
 * 8.3.0: the automatic update installs only with the owner's consent, only a release older than 48 hours, only at night
 * (3 to 5 o'clock server time), only while no cockpit session runs, and never where the server cannot restart itself.
 */

type Status = Awaited<ReturnType<UpdateControl['status']>>;

function fakeControl(o: { available?: string | null; publishedAt?: string | null; pending?: string | null; nodeTooOld?: boolean; restartsItself?: boolean; enabled?: boolean; fail?: boolean } = {}) {
  const applied: string[] = [];
  const control: UpdateControl = {
    enabled: o.enabled ?? true,
    restartsItself: o.restartsItself ?? true,
    async status(): Promise<Status> {
      const published = o.publishedAt === undefined ? new Date(Date.parse('2026-12-01T03:30:00') - AUTO_WAIT_MS - 60_000).toISOString() : o.publishedAt;
      return { enabled: o.enabled ?? true, current: '8.3.0', available: o.available === undefined ? '8.3.1' : o.available, restartsItself: o.restartsItself ?? true, pending: o.pending ?? null, ...(published ? { publishedAt: published } : {}), ...(o.nodeTooOld ? { nodeTooOld: true, requiresNode: '99.0.0', node: '22.0.0' } : {}) };
    },
    async apply(): Promise<string> {
      if (o.fail) throw new Error('signature');
      applied.push('8.3.1');
      return '8.3.1';
    },
  };
  return { control, applied };
}

async function auto(control: UpdateControl, at = '2026-12-01T03:30:00', busy = false, backup?: () => Promise<boolean>) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-auto-'));
  const file = join(dir, 'auto-update.json');
  const a = new AutoUpdate({ control, file, busy: () => busy, now: () => Date.parse(at), ...(backup ? { backup } : {}) });
  return { a, file };
}

test('a fresh backup comes first; without it nothing is installed', async () => {
  const bad = fakeControl();
  const order: string[] = [];
  const b = await auto(bad.control, '2026-12-01T03:30:00', false, async () => {
    order.push('backup');
    return false;
  });
  await b.a.set(true, true);
  assert.equal(await b.a.tick(), 'no_backup');
  assert.deepEqual(bad.applied, []);
  const good = fakeControl();
  const g = await auto(good.control, '2026-12-01T03:30:00', false, async () => {
    order.push('backup');
    return true;
  });
  await g.a.set(true, true);
  assert.equal(await g.a.tick(), 'installed');
  assert.deepEqual(order, ['backup', 'backup']);
  assert.deepEqual(good.applied, ['8.3.1']);
});

test('off by default; switching on needs consent; the file holds no more than the switch and the time', async () => {
  const { control, applied } = fakeControl();
  const { a, file } = await auto(control);
  assert.equal((await a.state()).an, false);
  assert.equal(await a.tick(), 'off');
  await assert.rejects(() => a.set(true, false), (e: unknown) => e instanceof AutoUpdateError && e.message === 'consent_required');
  assert.equal((await a.state()).an, false);
  await a.set(true, true);
  const saved = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(saved).sort(), ['an', 'consentAt']);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(await a.tick(), 'installed');
  assert.deepEqual(applied, ['8.3.1']);
  await a.set(false, false);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { an: false, consentAt: null });
});

test('waits for the night, the 48 hours, a free cockpit; refuses where it cannot restart', async () => {
  const day = fakeControl();
  const d = await auto(day.control, '2026-12-01T14:00:00');
  await d.a.set(true, true);
  assert.equal(await d.a.tick(), 'not_night');
  const six = await auto(fakeControl().control, '2026-12-01T05:00:00');
  await six.a.set(true, true);
  assert.equal(await six.a.tick(), 'not_night', '5 o\'clock is outside the window');

  const fresh = fakeControl({ publishedAt: new Date(Date.parse('2026-12-01T03:30:00') - AUTO_WAIT_MS + 60_000).toISOString() });
  const f = await auto(fresh.control);
  await f.a.set(true, true);
  assert.equal(await f.a.tick(), 'waiting');
  assert.deepEqual(fresh.applied, []);

  const noDate = fakeControl({ publishedAt: null });
  const n = await auto(noDate.control);
  await n.a.set(true, true);
  assert.equal(await n.a.tick(), 'no_date', 'an unknown publishing time never counts as old enough');

  const busy = fakeControl();
  const b = await auto(busy.control, '2026-12-01T03:30:00', true);
  await b.a.set(true, true);
  assert.equal(await b.a.tick(), 'busy');
  assert.deepEqual(busy.applied, []);

  const noRestart = await auto(fakeControl({ restartsItself: false }).control);
  await assert.rejects(() => noRestart.a.set(true, true), (e: unknown) => e instanceof AutoUpdateError && e.message === 'not_possible');
  const off = await auto(fakeControl({ enabled: false }).control);
  assert.equal((await off.a.state()).possible, false);
});

test('nothing newer, an update already being checked, a too old Node.js or a failed install change nothing', async () => {
  for (const [opts, want] of [[{ available: null }, 'current'], [{ pending: '8.3.1' }, 'pending'], [{ nodeTooOld: true }, 'node'], [{ fail: true }, 'failed']] as const) {
    const c = fakeControl(opts);
    const { a } = await auto(c.control);
    await a.set(true, true);
    assert.equal(await a.tick(), want);
    assert.deepEqual(c.applied, []);
    assert.equal((await a.state()).last?.result, want);
  }
});

test('8.3.1: a test server may shorten the waiting time; the default stays 48 hours', async () => {
  const at = '2026-12-01T14:00:00';
  const fresh = fakeControl({ publishedAt: new Date(Date.parse(at) - 6 * 60_000).toISOString() });
  const dir = await mkdtemp(join(tmpdir(), 'bsa-auto-'));
  const normal = new AutoUpdate({ control: fresh.control, file: join(dir, 'a.json'), busy: () => false, now: () => Date.parse(at), hours: [0, 24] });
  await normal.set(true, true);
  assert.equal(await normal.tick(), 'waiting', 'six minutes are far below 48 hours');
  const test = new AutoUpdate({ control: fresh.control, file: join(dir, 'b.json'), busy: () => false, now: () => Date.parse(at), hours: [0, 24], waitMs: 5 * 60_000 });
  await test.set(true, true);
  assert.equal(await test.tick(), 'installed');
  assert.equal(AUTO_WAIT_MS, 48 * 3600 * 1000);
});
