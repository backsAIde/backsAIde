import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { legalHandler } from '../src/legal.js';
import { OperatorStore, checkOperator } from '../src/operator.js';
import { encrypt } from '../src/crypto/envelope.js';
import { Service } from '../src/service.js';
import { hotp, unbase32 } from '../src/mfa.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

// A private person who chose a public imprint (the tests below that check the imprint); PRIVATE is the default since 5.3.0.
const FORM = { kind: 'person', name: 'Erika Muster', street: 'Hauptstr. 1', zip: '76767', city: 'Hagenbach', country: 'Deutschland', email: 'erika@example.org', accepted: true, publish: true };
const PRIVATE = { ...FORM, publish: undefined };

async function start(service: Service): Promise<string> {
  const srv = createHttpServer(service, legalHandler(() => service.operator.publicData()));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

async function boot(dataDir?: string) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-o-')));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Test');
  const base = await start(service);
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  /**
   * 8.2.1 (audit A4): once the operator is set, the owner's second factor is mandatory, in the browser too. Sets it up
   * and signs in in the browser with a code; returns the cookie.
   */
  const ownerBrowser = async (token: string): Promise<string> => {
    const session = await service.authenticate(token, '127.0.0.1');
    assert.ok(session && typeof session === 'object');
    const begin = await service.mfaBegin(session);
    assert.ok(typeof begin === 'object');
    const secret = unbase32(begin.secret);
    assert.ok(await service.mfaActivate(hotp(secret, Math.floor(clock.t / 30000)), session));
    clock.t += 30_000;
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, code: hotp(secret, Math.floor(clock.t / 30000)) }) });
    assert.equal(login.status, 200);
    return `bsa_session=${/bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1]}`;
  };
  return { dir, base, call, first, service, ownerBrowser };
}

test('a fresh server is not set up and the public route says so', async () => {
  const { call } = await boot();
  const r = await call('GET', '/v2/operator');
  assert.equal(r.status, 200);
  assert.equal(r.body.configured, false);
  assert.equal(r.body.operator, null);
});

test('setup needs a key, the acceptance and valid data', async () => {
  const { call, first } = await boot();
  const token = first!.token;
  assert.equal((await call('POST', '/v2/operator', FORM)).status, 401);
  assert.equal((await call('POST', '/v2/operator', { ...FORM, accepted: false }, token)).body.error, 'not_accepted');
  const bad = await call('POST', '/v2/operator', { ...FORM, email: 'kein-mail' }, token);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'email');
  const noRep = await call('POST', '/v2/operator', { ...FORM, kind: 'company' }, token);
  assert.equal(noRep.body.field, 'representative');
  assert.equal((await call('POST', '/v2/operator', { ...FORM, street: '' }, token)).body.field, 'street');
});

test('the operator is set once and then fixed', async () => {
  const { call, first } = await boot();
  const token = first!.token;
  const ok = await call('POST', '/v2/operator', FORM, token);
  assert.equal(ok.status, 201);
  const again = await call('POST', '/v2/operator', { ...FORM, name: 'Anderer Name' }, token);
  assert.equal(again.status, 409);
  const r = await call('GET', '/v2/operator');
  assert.equal(r.body.configured, true);
  assert.equal(r.body.operator.name, 'Erika Muster');
  assert.equal(r.body.operator.acceptedAt, undefined, 'the acceptance record stays private');
});

test('imprint and privacy notice name the operator, not the software provider, as controller', async () => {
  const { call, first, base } = await boot();
  await call('POST', '/v2/operator', { ...FORM, vatId: 'DE123456789' }, first!.token);
  const imp = await call('GET', '/v2/legal/impressum');
  const text = imp.body.paragraphs.join('\n');
  assert.ok(text.includes('Erika Muster') && text.includes('Hauptstr. 1') && text.includes('erika@example.org') && text.includes('DE123456789'));
  const dp = (await call('GET', '/v2/legal/datenschutz')).body.paragraphs.join('\n');
  assert.ok(dp.includes('Verantwortlich') && dp.includes('Erika Muster'));
  assert.ok(!/Verantwortlich[^\n]*Kaepplinger/.test(dp), 'the software provider is not named as controller');
  assert.ok(dp.includes('§ 25 Abs. 2 Nr. 2 TDDDG') && dp.includes('bsa_session'));
  assert.equal((await call('GET', '/v2/legal/bedingungen')).status, 200);
  // Third-party licences (LIZENZEN.md) reach browser users too, as API text and as a public page.
  const third = await call('GET', '/v2/legal/lizenzen');
  assert.equal(third.status, 200);
  assert.ok(third.body.paragraphs.join('\n').includes('MIT'));
  assert.equal((await fetch(`${base}/legal/lizenzen`)).status, 200);
  assert.equal((await call('GET', '/v2/legal/unbekannt')).status, 404);
  const page = await fetch(`${base}/legal/impressum`);
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('Erika Muster'));
});

test('markup in the input is removed and escaped on the pages', async () => {
  const { call, first, base } = await boot();
  const r = await call('POST', '/v2/operator', { ...FORM, name: 'Eve <script>alert(1)</script> & Co' }, first!.token);
  assert.equal(r.status, 201);
  assert.ok(!r.body.operator.name.includes('<'));
  const html = await (await fetch(`${base}/legal/datenschutz`)).text();
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&amp; Co'));
});

test('after a restart the locked server still shows the operator, and a forged plain copy is not trusted', async () => {
  const a = await boot();
  await a.call('POST', '/v2/operator', FORM, a.first!.token);
  const b = await boot(a.dir); // same data, locked until a key arrives
  const locked = await b.call('GET', '/v2/operator');
  assert.equal(locked.body.locked, true);
  assert.equal(locked.body.operator.name, 'Erika Muster');
  assert.equal((await b.call('GET', '/v2/settings', undefined, a.first!.token)).status, 200, 'the key opens the server');
  assert.equal((await b.call('GET', '/v2/operator')).body.configured, true);

  // A plain copy without the encrypted original is dropped as soon as the server opens.
  const c = await boot();
  await writeFile(join(c.dir, 'operator.public.json'), JSON.stringify({ kind: 'person', name: 'Fälscher', street: 'Weg 1', zip: '11111', city: 'X', country: 'DE', email: 'f@example.org' }));
  const d = await boot(c.dir);
  await d.call('GET', '/v2/settings', undefined, c.first!.token);
  assert.equal((await d.call('GET', '/v2/operator')).body.operator, null);
});

test('checkOperator keeps optional fields out when empty', () => {
  const r = checkOperator({ ...FORM, phone: '  ', vatId: '', register: undefined });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(Object.keys(r.value).sort(), ['city', 'country', 'email', 'kind', 'name', 'street', 'zip']);
});

test('a private person publishes nothing by default: no name, address or e-mail on any public page or in the plain copy', async () => {
  const { call, first, base, dir, ownerBrowser } = await boot();
  const r = await call('POST', '/v2/operator', PRIVATE, first!.token);
  assert.equal(r.status, 201);
  assert.equal(r.body.publish, false);
  const pub = (await call('GET', '/v2/operator')).body;
  assert.deepEqual(pub.operator, { kind: 'person', hidden: true, name: 'Privater Server' });
  assert.equal((await call('GET', '/v2/health')).body.operator, 'Privater Server');
  const imp = (await call('GET', '/v2/legal/impressum')).body.paragraphs.join('\n');
  assert.match(imp, /§ 5 DDG oder § 18 Abs\. 1 MStV/);
  const dp = (await call('GET', '/v2/legal/datenschutz')).body.paragraphs.join('\n');
  assert.match(dp, /sein privater Betreiber/);
  for (const page of ['impressum', 'datenschutz']) {
    const html = await (await fetch(`${base}/legal/${page}`)).text();
    for (const secret of ['Erika', 'Hauptstr', '76767', 'erika@example.org']) assert.ok(!html.includes(secret), `${page} shows ${secret}`);
  }
  for (const secret of ['Erika', 'Hauptstr', 'erika@']) assert.ok(!imp.includes(secret) && !dp.includes(secret));
  // The plain copy on disk (readable while locked, also in backups) holds nothing personal either.
  const plain = await readFile(join(dir, 'operator.public.json'), 'utf8');
  assert.ok(!plain.includes('Erika') && !plain.includes('Hauptstr'), plain);
  // The owner sees the own data; nobody without a key does.
  const cookie = await ownerBrowser(first!.token);
  const ownRes = await fetch(`${base}/v2/operator/own`, { headers: { cookie } });
  assert.equal(ownRes.status, 200);
  const own = (await ownRes.json()) as { operator: { street: string }; publish: boolean };
  assert.equal(own.operator.street, 'Hauptstr. 1');
  assert.equal(own.publish, false);
  assert.equal((await call('GET', '/v2/operator/own')).status, 401);
  // After a restart (locked) still nothing personal.
  const b = await boot(dir);
  assert.deepEqual((await b.call('GET', '/v2/operator')).body.operator, { kind: 'person', hidden: true, name: 'Privater Server' });
});

test('switching the imprint on and off works only in the browser; a company cannot switch it off', async () => {
  const { call, first, base, dir, ownerBrowser } = await boot();
  await call('POST', '/v2/operator', PRIVATE, first!.token);
  // An app or Claude key may not switch it.
  assert.equal((await call('POST', '/v2/operator/publish', { publish: true }, first!.token)).status, 403);
  const cookie = await ownerBrowser(first!.token);
  const web = async (body: unknown) => {
    const res = await fetch(`${base}/v2/operator/publish`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  assert.equal((await web({ publish: 'ja' })).status, 400);
  assert.equal((await web({ publish: true })).body.publish, true);
  assert.equal((await call('GET', '/v2/operator')).body.operator.street, 'Hauptstr. 1');
  assert.ok((await readFile(join(dir, 'operator.public.json'), 'utf8')).includes('Hauptstr'));
  assert.equal((await web({ publish: false })).body.publish, false);
  assert.equal((await call('GET', '/v2/operator')).body.operator.hidden, true);
  assert.ok(!(await readFile(join(dir, 'operator.public.json'), 'utf8')).includes('Hauptstr'));

  const co = await boot();
  await co.call('POST', '/v2/operator', { ...FORM, kind: 'company', representative: 'Erika Muster', publish: false }, co.first!.token);
  assert.equal((await co.call('GET', '/v2/operator')).body.operator.street, 'Hauptstr. 1', 'a company always has an imprint');
  assert.equal(co.service.operator.publishing, true);
});

test('a server set up before 5.3.0 (no choice stored) keeps its public imprint until switched off', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-o-old-'));
  const key = randomBytes(32);
  const old = { ...checkOperatorValue(FORM), acceptedAt: new Date().toISOString(), textVersion: 'alt' };
  await writeFile(join(dir, 'operator.bin'), encrypt(key, Buffer.from(JSON.stringify(old)), Buffer.from('backsaide:operator:v1')));
  const store = new OperatorStore(dir);
  await store.open(key);
  assert.equal(store.publishing, true);
  assert.equal((store.publicData() as { street?: string }).street, 'Hauptstr. 1');
  assert.equal(await store.setPublish(key, false), 'ok');
  const again = new OperatorStore(dir);
  await again.open(key);
  assert.equal(again.publishing, false);
});

test('many switches at the same time end in one consistent state on disk, in memory and after a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-o-race-'));
  const key = randomBytes(32);
  const store = new OperatorStore(dir);
  assert.ok(await store.setOnce(key, checkOperatorValue(PRIVATE), false));
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.setPublish(key, i % 2 === 0)));
  // The last call (i = 11) switched it off.
  assert.equal(store.publishing, false);
  assert.ok(!(await readFile(join(dir, 'operator.public.json'), 'utf8')).includes('Hauptstr'));
  const again = new OperatorStore(dir);
  await again.loadPublic();
  assert.equal((again.publicData() as { hidden?: boolean }).hidden, true);
  await again.open(key);
  assert.equal(again.publishing, false);
});

function checkOperatorValue(input: unknown) {
  const c = checkOperator(input);
  assert.ok(c.ok);
  return c.ok ? c.value : ({} as never);
}

test('a newer version of the terms is confirmed once more by the operator (6.1), the imprint stays', async () => {
  const { LEGAL_TEXT_VERSION } = await import('../src/operator.js');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-o-re-'));
  const key = randomBytes(32);
  const store = new OperatorStore(dir);
  assert.ok(await store.setOnce(key, checkOperatorValue(PRIVATE), false));
  assert.equal(store.needsReconfirm, false, 'just confirmed');
  // A server set up with the terms of 6.0.
  (store as unknown as { stored: { textVersion: string } }).stored.textVersion = '2026-11-08-entwurf';
  assert.equal(store.needsReconfirm, true);
  assert.ok(await store.reconfirm(key));
  const again = new OperatorStore(dir);
  await again.open(key);
  assert.equal(again.needsReconfirm, false);
  assert.equal(again.info()?.textVersion, LEGAL_TEXT_VERSION);
  assert.equal((again.ownData() as { name?: string } | null)?.name, 'Erika Muster');
  assert.notEqual(LEGAL_TEXT_VERSION, '2026-11-08-entwurf', 'the version was raised for 6.1');
});
