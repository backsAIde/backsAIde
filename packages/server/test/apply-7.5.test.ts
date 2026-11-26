import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadStream } from 'node:fs';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';
import { CONSENT_TEXT, cleanApplyText, consentHash, ApplyError } from '../src/app/applications.js';
import { COMMUNITY_DB_FILE } from '../src/storage/community.js';
import { LEGAL_TEXT_VERSION } from '../src/operator.js';
import { readArchive, writeBackupFile } from '../src/backup.js';
import { boot, destroyPeers, type Booted, type Client } from './support/collab-boot.js';

/**
 * 7.5 "Bewerbung mit Freigabe": off by default, switched on by an admin (browser only); the public form with the
 * mandatory consent (checked again by the server, recorded with text, version, SHA-256 and time); the private status
 * link (token only, its hash stored); withdrawal deletes at once; acceptance makes the person (member limit) and lets
 * them pick up the pairing code exactly once, then pairing and the mandatory second factor; rejection deletes;
 * 30-day expiry; rate limits, honeypot, strict text checks; encryption at rest (no name/message in the file or its
 * -wal, no IP address); a locked server takes nothing; Claude and reserve keys never reach the admin routes; the
 * Art. 15 export carries the consent; the backup holds the file (still encrypted).
 */

after(() => destroyPeers());

const DAY = 86_400_000;

/** A browser session of the owner (the admin routes are browser only). */
async function browser(b: Booted): Promise<Record<string, string>> {
  const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: b.owner.token }) });
  assert.equal(r.status, 200);
  const sid = /bsa_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(sid);
  return { cookie: `bsa_session=${sid}`, 'content-type': 'application/json', origin: b.base };
}

async function req(base: string, method: string, path: string, body?: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { status: r.status, body: parsed };
}

const form = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'Zelda Unikat', message: 'Ich möchte mitlesen.', contact: 'zelda@example.org', consent: true, age16: true, consentHash: consentHash('de'), ...over });

async function setup(): Promise<{ b: Booted; admin: Record<string, string>; apply: (over?: Record<string, unknown>) => Promise<{ status: number; body: Record<string, unknown> }> }> {
  const b = await boot();
  const admin = await browser(b);
  const on = await req(b.base, 'PUT', '/v3/admin/applications/settings', { enabled: true, intro: 'Willkommen in der Runde.' }, admin);
  assert.equal(on.status, 200, JSON.stringify(on.body));
  return { b, admin, apply: (over = {}) => req(b.base, 'POST', '/v3/apply', form(over)) };
}

test('7.5 apply: off by default; only an admin in the browser switches it on; Claude and reserve keys never', async () => {
  const b = await boot();
  try {
    assert.deepEqual((await req(b.base, 'GET', '/v3/apply')).body, { available: false, reason: 'off' });
    assert.equal((await req(b.base, 'POST', '/v3/apply', form())).status, 404);
    // An app key (bearer) of the admin: browser only.
    assert.equal((await b.call(b.owner, 'PUT', '/v3/admin/applications/settings', { enabled: true })).status, 403);
    assert.equal((await b.call(b.owner, 'GET', '/v3/admin/applications')).body.error, 'browser_only');
    // A member: never.
    const m = await b.member('Mia');
    assert.equal((await b.call(m, 'GET', '/v3/admin/applications/count')).status, 403);
    // Claude and reserve keys of the owner: refused on every admin route.
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const cc: Client = { token: claude.token, device: 'c'.repeat(32), userId: b.owner.userId };
    for (const [method, path] of [['GET', '/v3/admin/applications'], ['GET', '/v3/admin/applications/count'], ['PUT', '/v3/admin/applications/settings'], ['POST', '/v3/admin/applications/0123456789abcdef/accept'], ['POST', '/v3/admin/applications/0123456789abcdef/reject']] as const) {
      const r = await b.call(cc, method, path, method === 'GET' ? undefined : { enabled: true });
      assert.equal(r.status, 403, path);
      assert.equal(r.body.error, 'mcp_key', path);
    }
    const reserve = (await b.call(b.owner, 'POST', '/v2/reserve')).body.token as string;
    const rc: Client = { token: reserve, device: 'd'.repeat(32), userId: b.owner.userId };
    for (const path of ['/v3/admin/applications', '/v3/admin/applications/count']) assert.equal((await b.call(rc, 'GET', path)).body.error, 'reserve_key');
    // The admin in the browser.
    const admin = await browser(b);
    const on = await req(b.base, 'PUT', '/v3/admin/applications/settings', { enabled: true, intro: 'Hallo' }, admin);
    assert.deepEqual(on.body, { enabled: true, intro: 'Hallo' });
    const info = (await req(b.base, 'GET', '/v3/apply')).body;
    assert.equal(info.available, true);
    assert.equal(info.intro, 'Hallo');
    const consent = info.consent as { version: string; de: { text: string; sha256: string }; en: { text: string; sha256: string } };
    assert.equal(consent.version, LEGAL_TEXT_VERSION);
    assert.equal(consent.de.text, CONSENT_TEXT.de);
    assert.equal(consent.de.sha256, createHash('sha256').update(CONSENT_TEXT.de).digest('hex'));
    // Bad settings are refused.
    assert.equal((await req(b.base, 'PUT', '/v3/admin/applications/settings', { enabled: 'ja' }, admin)).status, 400);
    assert.equal((await req(b.base, 'PUT', '/v3/admin/applications/settings', { intro: 'x'.repeat(501) }, admin)).status, 400);
    // Switched off again: nothing is taken.
    await req(b.base, 'PUT', '/v3/admin/applications/settings', { enabled: false }, admin);
    assert.equal((await req(b.base, 'POST', '/v3/apply', form())).body.error, 'applications_off');
  } finally {
    await b.close();
  }
});

test('7.5.0 apply: the box "at least 16 years old" is mandatory, checked by the server and recorded', async () => {
  const { b, admin, apply } = await setup();
  try {
    assert.equal((await apply({ age16: false })).body.error, 'age');
    const noAge = form();
    delete noAge.age16;
    assert.equal((await req(b.base, 'POST', '/v3/apply', noAge)).body.error, 'age');
    assert.equal((await apply()).status, 201);
    const open = (await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as { consent: { age: boolean } }[];
    assert.equal(open.length, 1);
    assert.equal(open[0]?.consent.age, true);
  } finally {
    await b.close();
  }
});

test('7.5 apply: consent is mandatory, checked by the server and recorded with text, version, hash and time', async () => {
  const { b, admin, apply } = await setup();
  try {
    assert.equal((await apply({ consent: false })).body.error, 'consent');
    assert.equal((await apply({ consent: 'true' })).body.error, 'consent');
    const noConsent = form();
    delete noConsent.consent;
    assert.equal((await req(b.base, 'POST', '/v3/apply', noConsent)).body.error, 'consent');

    // A page that showed another (older) text.
    const old = await apply({ consentHash: createHash('sha256').update('ein alter Text').digest('hex') });
    assert.equal(old.status, 409);
    assert.equal(old.body.error, 'consent_changed');
    const r = await apply({ consentHash: consentHash('en') });
    assert.equal(r.status, 201);
    assert.match(r.body.token as string, /^[A-Za-z0-9_-]{43}$/);
    const list = (await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body;
    const open = list.open as { name: string; message: string; contact: string; consent: { at: string; version: string; lang: string; sha256: string; age: boolean } }[];
    assert.equal(open.length, 1);
    assert.equal(open[0]?.name, 'Zelda Unikat');
    assert.equal(open[0]?.message, 'Ich möchte mitlesen.');
    assert.equal(open[0]?.contact, 'zelda@example.org');
    assert.equal(open[0]?.consent.version, LEGAL_TEXT_VERSION);
    assert.equal(open[0]?.consent.lang, 'en');
    assert.equal(open[0]?.consent.sha256, consentHash('en'));
    assert.equal(open[0]?.consent.age, true);
    assert.ok(Math.abs(Date.parse(open[0]?.consent.at ?? '') - Date.now()) < 60_000);
    // The count for the badge (no personal data).
    assert.deepEqual((await req(b.base, 'GET', '/v3/admin/applications/count', undefined, admin)).body, { enabled: true, open: 1 });
  } finally {
    await b.close();
  }
});

test('7.5 apply: the status link works only with its token; withdrawal deletes at once', async () => {
  const { b, admin, apply } = await setup();
  try {
    const token = (await apply()).body.token as string;
    const st = await req(b.base, 'POST', '/v3/apply/status', { token });
    assert.equal(st.status, 200);
    assert.equal(st.body.status, 'eingegangen');
    assert.equal(st.body.name, 'Zelda Unikat');
    assert.equal(st.body.abholbar, false);
    assert.equal(st.body.zurueckziehbar, true);
    // Wrong or malformed tokens: nothing.
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` })).status, 404);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: 'kurz' })).status, 404);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', {})).status, 404);
    // Not for a code before acceptance.
    assert.equal((await req(b.base, 'POST', '/v3/apply/pickup', { token })).body.error, 'not_accepted');
    // JSON only, and only from this server's page.
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token }, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token }, { 'content-type': 'application/json', origin: 'https://evil.example' })).status, 403);
    // Withdrawal: gone at once, only an outcome entry stays.
    assert.equal((await req(b.base, 'POST', '/v3/apply/withdraw', { token })).status, 200);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token })).status, 404);
    const list = (await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body;
    assert.deepEqual(list.open, []);
    assert.equal((list.outcomes as Record<string, number>).zurueckgezogen, 1);
  } finally {
    await b.close();
  }
});

test('7.5 apply: acceptance makes the person, the code is picked up exactly once, pairing and 2FA follow; consent on the account and in the Art. 15 export', async () => {
  const { b, admin, apply } = await setup();
  try {
    const token = (await apply()).body.token as string;
    const id = ((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as { id: string }[])[0]?.id ?? '';
    // Acceptance needs the browser too.
    assert.equal((await b.call(b.owner, 'POST', `/v3/admin/applications/${id}/accept`)).status, 403);
    const acc = await req(b.base, 'POST', `/v3/admin/applications/${id}/accept`, {}, admin);
    assert.equal(acc.status, 200, JSON.stringify(acc.body));
    const userId = acc.body.userId as string;
    const user = b.service.users.user(userId);
    assert.equal(user?.name, 'Zelda Unikat');
    assert.equal(user?.role, 'member');
    assert.equal(user?.einwilligung?.text, CONSENT_TEXT.de);
    assert.equal(user?.einwilligung?.version, LEGAL_TEXT_VERSION);
    assert.ok(b.service.vaults.personalOf(userId));
    assert.equal((await req(b.base, 'POST', `/v3/admin/applications/${id}/accept`, {}, admin)).body.error, 'not_open');
    // The admin sees "consent given on ..., version ..." in the list of people.
    const people = (await req(b.base, 'GET', '/v3/users', undefined, admin)).body.users as { id: string; einwilligung: { at: string; version: string } | null }[];
    assert.equal(people.find((u) => u.id === userId)?.einwilligung?.version, LEGAL_TEXT_VERSION);
    assert.equal(people.find((u) => u.id === b.owner.userId)?.einwilligung, null);
    const st = (await req(b.base, 'POST', '/v3/apply/status', { token })).body;
    assert.equal(st.status, 'angenommen');
    assert.equal(st.abholbar, true);
    assert.equal(st.name, undefined);
    const code = await req(b.base, 'POST', '/v3/apply/pickup', { token });
    assert.equal(code.status, 201);
    assert.match(code.body.code as string, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    // Exactly once.
    assert.equal((await req(b.base, 'POST', '/v3/apply/pickup', { token })).body.error, 'picked_up');
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token })).body.abgeholt, true);
    // Pairing: a key for the new person, who must set up the second factor first.
    const paired = await req(b.base, 'POST', '/v2/pair', { code: code.body.code, label: 'Handy Zelda' });
    assert.equal(paired.status, 201);
    const z: Client = { token: paired.body.token as string, device: 'e'.repeat(32), userId };
    assert.equal((await b.call(z, 'GET', '/v3/devices')).body.error, 'mfa_setup_required');
    const begin = await b.call(z, 'POST', '/v2/mfa/begin');
    assert.equal((await b.call(z, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(b.clock.t / 30000)) })).status, 200);
    b.clock.t += 30_000;
    assert.equal((await b.call(z, 'GET', '/v3/devices')).status, 200);
    // With a device the link can no longer withdraw (the account is in use).
    assert.equal((await req(b.base, 'POST', '/v3/apply/withdraw', { token })).body.error, 'account_active');
    // Art. 15: the person's own export holds the consent.
    const res = await fetch(`${b.base}/v3/me/export`, { headers: b.headers(z) });
    assert.equal(res.status, 200);
    const data = JSON.parse(await res.text()) as { einwilligungBewerbung: { erteilt: string; text: string; textversion: string; sha256: string } };
    assert.equal(data.einwilligungBewerbung.text, CONSENT_TEXT.de);
    assert.equal(data.einwilligungBewerbung.textversion, LEGAL_TEXT_VERSION);
    assert.equal(data.einwilligungBewerbung.sha256, consentHash('de'));
    // The application's personal data is gone (only the account has the name now).
    const list = (await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body;
    assert.deepEqual(list.open, []);
    assert.equal((list.outcomes as Record<string, number>).angenommen, 1);
  } finally {
    await b.close();
  }
});

test('7.5 apply: accepted but no device yet, withdrawing deletes the new account too', async () => {
  const { b, admin, apply } = await setup();
  try {
    const token = (await apply()).body.token as string;
    const id = ((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as { id: string }[])[0]?.id ?? '';
    const userId = (await req(b.base, 'POST', `/v3/admin/applications/${id}/accept`, {}, admin)).body.userId as string;
    assert.ok(b.service.users.user(userId));
    assert.equal((await req(b.base, 'POST', '/v3/apply/withdraw', { token })).status, 200);
    assert.equal(b.service.users.user(userId), null);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token })).status, 404);
  } finally {
    await b.close();
  }
});

test('7.5 apply: the member limit holds at acceptance (the application stays open)', async () => {
  const { b, admin, apply } = await setup();
  try {
    await b.service.users.setMaxMembers(1);
    await apply();
    const id = ((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as { id: string }[])[0]?.id ?? '';
    const r = await req(b.base, 'POST', `/v3/admin/applications/${id}/accept`, {}, admin);
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'member_limit');
    assert.equal(b.service.users.users().length, 1);
    assert.equal(((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as unknown[]).length, 1);
  } finally {
    await b.close();
  }
});

test('7.5 apply: rejection deletes the personal data; the link says "abgelehnt"; 30-day expiry and stub/outcome retention', async () => {
  const { b, admin, apply } = await setup();
  try {
    const t1 = (await apply({ name: 'Rita Ablehnung' })).body.token as string;
    const id = ((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.open as { id: string }[])[0]?.id ?? '';
    assert.equal((await b.call(b.owner, 'POST', `/v3/admin/applications/${id}/reject`)).status, 403);
    assert.equal((await req(b.base, 'POST', `/v3/admin/applications/${id}/reject`, {}, admin)).status, 200);
    const st = (await req(b.base, 'POST', '/v3/apply/status', { token: t1 })).body;
    assert.equal(st.status, 'abgelehnt');
    assert.equal(st.name, undefined);
    assert.equal(b.service.users.users().length, 1);
    // Nothing personal is left of it, anywhere in the store.
    assert.ok(!JSON.stringify((b.service.applications as unknown as { store: { applications(): unknown[] } }).store.applications()).includes('Rita'));
    // A second, undecided application expires after 30 days.
    const t2 = (await apply({ name: 'Otto Vergessen' })).body.token as string;
    assert.equal(await b.service.applications.purge(Date.now() + 29 * DAY), 0);
    assert.equal(await b.service.applications.purge(Date.now() + 31 * DAY), 2);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: t2 })).status, 404);
    // The rejected stub went too (30 days after the decision).
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: t1 })).status, 404);
    const outcomes = (await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.outcomes as Record<string, number>;
    assert.deepEqual(outcomes, { angenommen: 0, abgelehnt: 1, abgelaufen: 1, zurueckgezogen: 0 });
    // The outcome entries go after a year.
    await b.service.applications.purge(Date.now() + 400 * DAY);
    assert.deepEqual((await req(b.base, 'GET', '/v3/admin/applications', undefined, admin)).body.outcomes, { angenommen: 0, abgelehnt: 0, abgelaufen: 0, zurueckgezogen: 0 });
  } finally {
    await b.close();
  }
});

test('7.5 apply: rate limits per address and per day, open maximum, honeypot, strict text checks', async () => {
  const { b, apply } = await setup();
  try {
    // Honeypot and text checks (each try counts for the address).
    assert.equal((await apply({ website: 'http://spam.example' })).body.error, 'invalid');
    assert.equal((await apply({ name: '' })).body.field, 'name');
    assert.equal((await apply({ name: 'x'.repeat(81) })).body.field, 'name');
    assert.equal((await apply({ name: 'Eve‮txt.exe' })).body.field, 'name');
    // The 6th try of this address within the hour.
    assert.equal((await apply()).status, 201);
    assert.equal((await apply()).status, 429);
    const app = b.service.applications;
    app.limits.perSenderHour = 1000;
    assert.equal((await apply({ message: 'a'.repeat(1001) })).body.field, 'message');
    assert.equal((await apply({ message: 'Zeile 1\nZeile 2' })).status, 201);
    assert.equal((await apply({ contact: 'a\nb' })).body.field, 'contact');
    assert.equal((await apply({ name: 'Null\u0000Byte' })).body.field, 'name');
    assert.equal((await apply({ name: 'Zero​Width' })).body.field, 'name');
    assert.equal((await apply({ name: 42 })).body.field, 'name');
    // Per day in total.
    app.limits.perDay = 3;
    assert.equal((await apply()).status, 201);
    assert.equal((await apply()).status, 429);
    // Open maximum.
    app.limits.perDay = 1000;
    app.limits.maxOpen = 3;
    const full = await apply();
    assert.equal(full.status, 503);
    assert.equal(full.body.error, 'full');
    // Wrong status links per address.
    app.limits.statusPerSenderHour = 2;
    for (let i = 0; i < 2; i++) assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: 'x'.repeat(43) })).status, 404);
    assert.equal((await req(b.base, 'POST', '/v3/apply/status', { token: 'x'.repeat(43) })).status, 429);
  } finally {
    await b.close();
  }
});

test('7.5 apply: text check helper', () => {
  assert.equal(cleanApplyText('  Anna  ', 'name', 80, { required: true }), 'Anna');
  assert.equal(cleanApplyText(undefined, 'contact', 200), '');
  assert.equal(cleanApplyText('a\r\nb', 'message', 1000, { multiline: true }), 'a\nb');
  assert.equal(cleanApplyText('é', 'name', 80), 'é');
  for (const bad of ['⁦x', 'x‏', '\uD800', 'a\tb', 'a\u0085b']) assert.throws(() => cleanApplyText(bad, 'name', 80), ApplyError, JSON.stringify(bad));
  assert.throws(() => cleanApplyText('   ', 'name', 80, { required: true }), ApplyError);
});

test('7.5 apply: encrypted at rest (no name, message, contact or address in the file or its -wal), in the backup still encrypted', async () => {
  const { b, apply } = await setup();
  try {
    await apply({ name: 'Quirin Klartextprobe', message: 'Geheimnis-Bewerbungstext-4711', contact: 'quirin@example.org' });
    const file = join(b.dir, COMMUNITY_DB_FILE);
    for (const f of [file, `${file}-wal`]) {
      const raw = await readFile(f).catch(() => Buffer.alloc(0));
      for (const s of ['Quirin', 'Klartextprobe', 'Geheimnis-Bewerbungstext', 'quirin@example.org', '127.0.0.1', 'Willkommen in der Runde', 'freiwillig']) {
        assert.ok(!raw.includes(Buffer.from(s, 'utf8')), `${s} in ${f}`);
      }
    }
    const out = await mkdtemp(join(tmpdir(), 'bsa-apply-backup-'));
    const target = join(out, 'b.bsa');
    await writeBackupFile(b.dir, b.service.withWritesPaused, target);
    const paths = await readArchive(createReadStream(target), join(out, 'restored'));
    assert.ok(paths.includes(COMMUNITY_DB_FILE), paths.join(','));
    const copy = await readFile(join(out, 'restored', COMMUNITY_DB_FILE));
    assert.ok(!copy.includes(Buffer.from('Quirin', 'utf8')));
  } finally {
    await b.close();
  }
});

test('7.5 apply: a locked server (after a restart) takes and shows nothing; the settings survive the restart', async () => {
  const { b, apply } = await setup();
  const token = (await apply()).body.token as string;
  await b.close();
  const service = new Service({ dataDir: b.dir });
  assert.equal(await service.initialize('x'), null);
  assert.equal(service.isLocked, true);
  const srv = createHttpServer(service, mcpHandler(service));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    assert.deepEqual((await req(base, 'GET', '/v3/apply')).body, { available: false, reason: 'locked' });
    for (const path of ['/v3/apply', '/v3/apply/status', '/v3/apply/withdraw', '/v3/apply/pickup']) {
      const r = await req(base, 'POST', path, path === '/v3/apply' ? form() : { token });
      assert.equal(r.status, 503, path);
      assert.equal(r.body.error, 'server_locked', path);
    }
    // Unlocked by the owner's key: on again, the application is still there.
    const login = await req(base, 'POST', '/v2/session', { token: b.owner.token });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(service.isLocked, false);
    assert.equal((await req(base, 'GET', '/v3/apply')).body.available, true);
    assert.equal((await req(base, 'POST', '/v3/apply/status', { token })).body.status, 'eingegangen');
  } finally {
    await service.close();
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
