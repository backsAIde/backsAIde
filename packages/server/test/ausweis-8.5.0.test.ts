import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AusweisStore, verifyAusweis } from '../src/ausweis.js';
import { BACKUP_INCLUDE } from '../src/backup.js';
import { rekeyDataDir } from '../src/crypto/rotate-master.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const quiet = (): void => undefined;
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const nonce = (): string => randomBytes(16).toString('base64url');

async function listen(service: Service): Promise<string> {
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

test('8.5.0: a new server gets an identity; it signs a nonce, also while locked after a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-'));
  const first = new Service({ dataDir: dir, log: quiet });
  const made = await first.initialize('Besitzer');
  assert.ok(made);
  const fp = first.ausweis.fingerprint;
  assert.match(fp ?? '', /^[A-Za-z0-9_-]{43}$/);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'ausweis.key'))).mode & 0o777, 0o600);
  // The sealed copy is not the plain key.
  assert.ok(!(await readFile(join(dir, 'ausweis.bin'))).toString('latin1').includes('PRIVATE KEY'));
  await first.close();

  const again = new Service({ dataDir: dir, log: quiet });
  assert.equal(await again.initialize('x'), null);
  assert.equal(again.isLocked, true);
  const base = await listen(again);
  const n = nonce();
  const T = 'T'.repeat(43);
  const res = await fetch(`${base}/v2/ausweis?nonce=${n}&tls=${T}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const ans = (await res.json()) as { bound: boolean };
  assert.equal(verifyAusweis(ans, n, T, fp!), 'ok');
  assert.equal(ans.bound, false, 'plain http: no own TLS key to bind to');
  // The answer names the TLS key it was asked for; for another one it does not fit.
  assert.equal(verifyAusweis(ans, n, 'U'.repeat(43), fp!), 'bad_answer');
  const health = (await (await fetch(`${base}/v2/health`)).json()) as { ausweis: string };
  assert.equal(health.ausweis, fp);
  // The answer is bound to the nonce: an old answer does not pass for a new one.
  assert.equal(verifyAusweis(await (await fetch(`${base}/v2/ausweis?nonce=${n}&tls=${T}`)).json(), nonce(), T, fp!), 'bad_answer');
  for (const bad of ['', 'kurz', 'a'.repeat(65), 'x'.repeat(20) + '!']) assert.equal((await fetch(`${base}/v2/ausweis?nonce=${encodeURIComponent(bad)}&tls=${T}`)).status, 400, bad);
  assert.equal((await fetch(`${base}/v2/ausweis?nonce=${n}`)).status, 400, 'without the TLS key');

  // Unlocking keeps the same identity.
  assert.equal(typeof (await again.authenticate(made.token, '127.0.0.1')), 'object');
  assert.equal(again.ausweis.fingerprint, fp);
  await again.close();
});

test('8.5.0: another server under the same name is recognised as another server', async () => {
  const a = new AusweisStore(await mkdtemp(join(tmpdir(), 'bsa-ausweis-a-')));
  const b = new AusweisStore(await mkdtemp(join(tmpdir(), 'bsa-ausweis-b-')));
  await a.open(randomBytes(32));
  await b.open(randomBytes(32));
  const n = nonce();
  const T = 'T'.repeat(43);
  const ans = (s: AusweisStore, own: string[] = []) => { const x = s.answer(n, T, own); assert.ok(x && x !== 'not_mine'); return x; };
  assert.equal(verifyAusweis(ans(b), n, T, a.fingerprint!), 'other_server');
  assert.equal(verifyAusweis(ans(a), n, T, a.fingerprint!), 'ok');
  // Copying the real fingerprint into a fake answer does not help: the signature does not fit the key.
  const fake = { ...ans(b), key: ans(a).key, fingerprint: a.fingerprint };
  assert.equal(verifyAusweis(fake, n, T, a.fingerprint!), 'bad_answer');
  for (const junk of [null, 'x', {}, { alg: 'ES256', key: 'AAAA', sig: 'AAAA' }]) assert.equal(verifyAusweis(junk, n, T, a.fingerprint!), 'bad_answer');
  // Bound (review 8.5.0, finding 1): a server that knows its TLS keys signs only for one of them.
  assert.equal(a.answer(n, T, ['V'.repeat(43)]), 'not_mine', 'a relayed question (another TLS key) is not signed');
  assert.equal(ans(a, [T]).bound, true);
});

test('8.5.0: the sealed copy wins (restored backup), a lost plain copy comes back, a broken sealed copy does not lock out', async () => {
  const key = randomBytes(32);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-r-'));
  const s = new AusweisStore(dir);
  await s.open(key);
  const fp = s.fingerprint;

  // Restore onto another computer: only the sealed copy arrives (the plain one is not in the backup).
  const moved = await mkdtemp(join(tmpdir(), 'bsa-ausweis-r2-'));
  await writeFile(join(moved, 'ausweis.bin'), await readFile(join(dir, 'ausweis.bin')));
  const m = new AusweisStore(moved);
  await m.loadLocal();
  assert.equal(m.ready, false);
  await m.open(key);
  assert.equal(m.fingerprint, fp);
  const m2 = new AusweisStore(moved);
  await m2.loadLocal();
  assert.equal(m2.fingerprint, fp, 'plain copy rewritten from the sealed one');

  // A stale plain copy (from another key) is replaced by the sealed truth.
  const otherDir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-r3-'));
  const other = new AusweisStore(otherDir);
  await other.open(key);
  await writeFile(join(moved, 'ausweis.key'), await readFile(join(otherDir, 'ausweis.key')));
  const m3 = new AusweisStore(moved);
  await m3.loadLocal();
  await m3.open(key);
  assert.equal(m3.fingerprint, fp);

  // A damaged sealed copy: the plain copy (same key) takes over and the sealed one is written anew.
  await writeFile(join(dir, 'ausweis.bin'), Buffer.from('kaputt'));
  const d = new AusweisStore(dir);
  await d.loadLocal();
  await d.open(key);
  assert.equal(d.fingerprint, fp);
  const d2 = new AusweisStore(dir);
  await rm(join(dir, 'ausweis.key'));
  await d2.open(key);
  assert.equal(d2.fingerprint, fp, 'sealed copy repaired');
});

test('8.5.0: the sealed identity is in the backup and follows a master key rotation', async () => {
  assert.ok((BACKUP_INCLUDE as readonly string[]).includes('ausweis.bin'));
  assert.ok(!(BACKUP_INCLUDE as readonly string[]).includes('ausweis.key'));
  const oldKey = randomBytes(32);
  const newKey = randomBytes(32);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-k-'));
  const s = new AusweisStore(dir);
  await s.open(oldKey);
  await rekeyDataDir(dir, oldKey, newKey);
  await rm(join(dir, 'ausweis.key'));
  const t = new AusweisStore(dir);
  await t.open(newKey);
  assert.equal(t.fingerprint, s.fingerprint);
});
