import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CHALLENGE_TTL_MS, FingerChallenges, MESSAGE_PREFIX, parseFingerKey, verifyFinger } from '../src/finger.js';
import { FINGER_MAX_AGE_MS, hotp } from '../src/mfa.js';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.6.0: in the Android app the phone's screen lock (a keystore key that signs only after finger, face or PIN) stands in
 * for the authenticator code when Claude starts on the person's computer. The browser keeps the code.
 */

const p256 = (): { pub: string; priv: KeyObject } => {
  const k = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { pub: (k.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64'), priv: k.privateKey };
};
const signWith = (priv: KeyObject, challenge: string): string => sign('sha256', Buffer.from(MESSAGE_PREFIX + challenge, 'utf8'), priv).toString('base64');

describe('finger.ts', () => {
  test('only EC P-256 public keys are taken', () => {
    assert.ok(parseFingerKey(p256().pub));
    const p384 = (generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
    assert.equal(parseFingerKey(p384), null);
    const rsa = (generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
    assert.equal(parseFingerKey(rsa), null);
    const ed = (generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }) as Buffer).toString('base64');
    assert.equal(parseFingerKey(ed), null);
    for (const bad of [undefined, 7, '', 'x'.repeat(100), `${p256().pub}!`]) assert.equal(parseFingerKey(bad), null);
  });

  test('a signature counts only over the prefixed challenge and with the right key', () => {
    const k = p256();
    const c = 'v1.rechner.' + 'A'.repeat(43);
    assert.equal(verifyFinger(k.pub, c, signWith(k.priv, c)), true);
    // The bare challenge (no domain prefix) is not enough.
    assert.equal(verifyFinger(k.pub, c, sign('sha256', Buffer.from(c), k.priv).toString('base64')), false);
    assert.equal(verifyFinger(p256().pub, c, signWith(k.priv, c)), false);
    assert.equal(verifyFinger(k.pub, c, 'not base64 !'), false);
    assert.equal(verifyFinger(k.pub, c, undefined), false);
  });

  test('challenges: single use, bound to person, key, device and purpose, expire', () => {
    const clock = { t: 1000 };
    const ch = new FingerChallenges(() => clock.t);
    const d = 'd'.repeat(32);
    const a = ch.issue('u1', 'k1', d, 'rechner');
    assert.equal(ch.take(a, 'u1', 'k1', d, 'rechner'), true);
    assert.equal(ch.take(a, 'u1', 'k1', d, 'rechner'), false, 'replay');
    for (const [u, k, dev] of [['u2', 'k1', d], ['u1', 'k2', d], ['u1', 'k1', 'e'.repeat(32)]] as const) {
      const c = ch.issue('u1', 'k1', d, 'rechner');
      assert.equal(ch.take(c, u, k, dev, 'rechner'), false);
      assert.equal(ch.take(c, 'u1', 'k1', d, 'rechner'), false, 'a wrong try spends the challenge');
    }
    const late = ch.issue('u1', 'k1', d, 'rechner');
    clock.t += CHALLENGE_TTL_MS + 1;
    assert.equal(ch.take(late, 'u1', 'k1', d, 'rechner'), false);
    // At most five open per person: the oldest goes.
    const many = Array.from({ length: 6 }, () => ch.issue('u1', 'k1', d, 'rechner'));
    assert.equal(ch.take(many[0], 'u1', 'k1', d, 'rechner'), false);
    assert.equal(ch.take(many[5], 'u1', 'k1', d, 'rechner'), true);
    const gone = ch.issue('u1', 'k1', d, 'rechner');
    ch.dropDevice(d);
    assert.equal(ch.take(gone, 'u1', 'k1', d, 'rechner'), false);
  });
});

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test',
    name: 'Cockpit-Test',
    version: '1.0.0',
    author: 'Test',
    minAppVersion: '6.0.0',
    entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

const FAKE = `process.stdout.write('PC-READY\\n'); process.stdin.on('data', () => {});`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('screen lock instead of the authenticator code (server)', () => {
  let b: ExtBooted;
  let app: Who;
  let web: Who;
  let vault: string;
  let agent: RechnerAgent;
  let path = '';
  const key = p256();
  const code = (): string => {
    b.clock.t += 30_000;
    return hotp(app.mfa as Buffer, Math.floor(b.clock.t / 30000));
  };
  /** The app's native side sends X-BSA-Native: 1 (review 8.6.0 hardening); the page cannot. */
  const fcall = (who: Who, method: string, p: string, body?: unknown): ReturnType<ExtBooted['call']> => b.call(who, method, p, body, { 'x-bsa-native': '1' });
  const challenge = async (who: Who = app): Promise<{ status: number; challenge: string }> => {
    const r = await fcall(who, 'POST', '/v3/me/finger/challenge', { purpose: 'rechner' });
    return { status: r.status, challenge: typeof r.body.challenge === 'string' ? r.body.challenge : '' };
  };

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    const admin = await b.browser(b.owner);
    assert.equal((await b.call(admin, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
    app = await b.member('Anna');
    assert.equal((await b.call(admin, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [app.userId] })).status, 200);
    web = await b.browser(app);
    vault = b.vaultOf(app.userId);
    path = `/v3/vaults/${vault}/ext/cockpit-test/terminal`;
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    const dir = await mkdtemp(join(tmpdir(), 'bsa-finger-'));
    const pairing = await b.call(web, 'POST', '/v2/pairings', { code: code() });
    assert.equal(pairing.status, 201, JSON.stringify(pairing.body));
    await pairRechner({ url: b.base, code: pairing.body.code as string, name: 'Anna-PC', workdir: join(dir, 'arbeit'), dir, max: 6 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    agent = new RechnerAgent(loaded.cfg, loaded.secrets, dir, {
      spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      retryMs: () => 100,
    });
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });

  after(async () => {
    agent?.stop();
    await b.close();
  });

  test('status: available only for the app device, never in the browser', async () => {
    assert.deepEqual((await fcall(app, 'GET', '/v3/me/finger')).body, { available: true, enrolled: false });
    assert.deepEqual((await fcall(web, 'GET', '/v3/me/finger')).body, { available: false, enrolled: false });
  });

  test('without X-BSA-Native (a request the page makes) every screen-lock route is refused', async () => {
    for (const [m, p, body] of [['GET', '/v3/me/finger', undefined], ['POST', '/v3/me/finger', { publicKey: key.pub, code: code() }], ['DELETE', '/v3/me/finger', undefined], ['POST', '/v3/me/finger/challenge', { purpose: 'rechner' }]] as const) {
      const r = await b.call(app, m, p, body);
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.equal(r.body.error, 'finger_unavailable');
      assert.equal((await b.call(app, m, p, body, { 'x-bsa-native': 'yes' })).status, 403, 'only the exact value');
    }
    assert.deepEqual((await fcall(app, 'GET', '/v3/me/finger')).body, { available: true, enrolled: false });
  });

  test('enrolling needs a fresh authenticator code, a P-256 key and the app; no challenge before', async () => {
    assert.equal((await challenge()).status, 403);
    const none = await fcall(app, 'POST', '/v3/me/finger', { publicKey: key.pub });
    assert.equal(none.body.error, 'code_required');
    const wrong = await fcall(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: '000000' });
    assert.equal(wrong.body.error, 'code_invalid');
    const browser = await fcall(web, 'POST', '/v3/me/finger', { publicKey: key.pub, code: code() });
    assert.equal(browser.status, 403);
    assert.equal(browser.body.error, 'finger_unavailable');
    const bad = await fcall(app, 'POST', '/v3/me/finger', { publicKey: 'AAAA'.repeat(30), code: code() });
    assert.equal(bad.body.error, 'bad_key');
    const ok = await fcall(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: code() });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual((await fcall(app, 'GET', '/v3/me/finger')).body, { available: true, enrolled: true, since: b.clock.t });
    // The browser gets no challenge.
    assert.equal((await challenge(web)).status, 403);
    assert.equal((await fcall(app, 'POST', '/v3/me/finger/challenge', { purpose: 'pairing' })).status, 400);
  });

  test('a signed challenge starts Claude on the PC from the app, once', async () => {
    const c = await challenge();
    assert.equal(c.status, 200);
    assert.match(c.challenge, /^v1\.rechner\.[A-Za-z0-9_-]{43}$/);
    const signature = signWith(key.priv, c.challenge);
    const ok = await b.call(app, 'POST', path, { program: 'claude', finger: { challenge: c.challenge, signature } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.backend, 'rechner');
    const replay = await b.call(app, 'POST', path, { program: 'claude', finger: { challenge: c.challenge, signature } });
    assert.equal(replay.status, 403);
    assert.equal(replay.body.error, 'finger_invalid');
  });

  test('refused: another key, a browser carrying the app\'s proof, an expired challenge', async () => {
    const other = p256();
    const c1 = await challenge();
    assert.equal((await b.call(app, 'POST', path, { program: 'claude', finger: { challenge: c1.challenge, signature: signWith(other.priv, c1.challenge) } })).body.error, 'finger_invalid');
    const c2 = await challenge();
    const viaBrowser = await b.call(web, 'POST', path, { program: 'claude', finger: { challenge: c2.challenge, signature: signWith(key.priv, c2.challenge) } });
    assert.equal(viaBrowser.body.error, 'finger_invalid');
    const c3 = await challenge();
    b.clock.t += CHALLENGE_TTL_MS + 1000;
    assert.equal((await b.call(app, 'POST', path, { program: 'claude', finger: { challenge: c3.challenge, signature: signWith(key.priv, c3.challenge) } })).body.error, 'finger_invalid');
    // The browser keeps the code way unchanged (a success also clears the wrong tries above).
    const withCode = await b.call(web, 'POST', path, { program: 'claude', code: code() });
    assert.equal(withCode.status, 201, JSON.stringify(withCode.body));
  });

  test('the browser device list shows the key; the person removes it there; setup and removal are Vorgänge', async () => {
    const appKey = app.token.split('.')[0] as string;
    const notes = async (): Promise<number> => (await b.service.vorgaenge.list(app.userId)).filter((v) => v.titel === 'Sicherheit: Displaysperre am Handy').length;
    const before = await notes();
    assert.ok(before >= 1, 'the setup earlier wrote a Vorgang');
    const row = async (): Promise<Record<string, unknown> | undefined> => ((await b.call(web, 'GET', '/v2/tokens')).body.tokens as Record<string, unknown>[]).find((t) => t.id === appKey);
    assert.equal(typeof (await row())?.finger, 'number');
    assert.equal((await row())?.finger, (await fcall(app, 'GET', '/v3/me/finger')).body.since);
    // Nobody else removes it (also not another person's browser).
    const carl = await b.browser(await b.member('Carl'));
    assert.equal((await b.call(carl, 'DELETE', `/v3/devices/${appKey}/finger`)).status, 404);
    assert.equal(typeof (await row())?.finger, 'number');
    const gone = await b.call(web, 'DELETE', `/v3/devices/${appKey}/finger`);
    assert.equal(gone.status, 200);
    assert.equal(gone.body.removed, true);
    assert.equal((await row())?.finger, undefined);
    assert.deepEqual((await fcall(app, 'GET', '/v3/me/finger')).body, { available: true, enrolled: false });
    assert.equal(await notes(), before + 1, 'the removal is a Vorgang too');
    assert.equal((await fcall(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: code() })).status, 200);
    assert.equal(await notes(), before + 2);
  });

  test('removing the key (DELETE, then a revoked device) ends the screen-lock way', async () => {
    const c = await challenge();
    assert.equal((await fcall(app, 'DELETE', '/v3/me/finger')).status, 200);
    assert.deepEqual((await fcall(app, 'GET', '/v3/me/finger')).body, { available: true, enrolled: false });
    // A challenge issued before the removal is worthless.
    assert.equal((await b.call(app, 'POST', path, { program: 'claude', finger: { challenge: c.challenge, signature: signWith(key.priv, c.challenge) } })).body.error, 'finger_invalid');
    assert.equal((await fcall(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: code() })).status, 200);
    const mfa = await b.service.users.mfaFor(app.userId);
    assert.equal(mfa.fingerKey(app.device), parseFingerKey(key.pub));
    await b.service.revokeToken(app.token.split('.')[0] as string);
    assert.equal(mfa.fingerKey(app.device), null);
    assert.equal(mfa.bound(app.device), false);
  });
});

describe('wrong signatures count like wrong codes', () => {
  let b: ExtBooted;
  let app: Who;

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', rechnerExtensions: ['cockpit-test'] } });
    app = await b.member('Ben');
  });

  after(async () => {
    await b.close();
  });

  test('a key counts 90 days, then the app sets it up again with one code', async () => {
    const key = p256();
    b.clock.t += 30_000;
    assert.equal((await b.call(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: hotp(app.mfa as Buffer, Math.floor(b.clock.t / 30000)) }, { 'x-bsa-native': '1' })).status, 200);
    const status = async (): Promise<Record<string, unknown>> => (await b.call(app, 'GET', '/v3/me/finger', undefined, { 'x-bsa-native': '1' })).body;
    assert.equal((await status()).since, b.clock.t);
    const session = { tokenId: app.token.split('.')[0] as string, label: '', userId: app.userId };
    b.clock.t += FINGER_MAX_AGE_MS - 60_000;
    assert.equal((await status()).enrolled, true);
    b.clock.t += 120_000;
    assert.deepEqual(await status(), { available: true, enrolled: false });
    assert.equal(await b.service.fingerChallenge(session, 'app', app.device, 'rechner'), null, 'no challenge for an expired key');
    b.clock.t += 30_000;
    assert.equal((await b.call(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: hotp(app.mfa as Buffer, Math.floor(b.clock.t / 30000)) }, { 'x-bsa-native': '1' })).status, 200);
    assert.equal((await status()).enrolled, true);
  });

  test('after five failures even a fresh code is refused for now', async () => {
    const key = p256();
    b.clock.t += 30_000;
    assert.equal((await b.call(app, 'POST', '/v3/me/finger', { publicKey: key.pub, code: hotp(app.mfa as Buffer, Math.floor(b.clock.t / 30000)) }, { 'x-bsa-native': '1' })).status, 200);
    const svc = b.service;
    const session = { tokenId: app.token.split('.')[0] as string, label: '', userId: app.userId };
    for (let i = 0; i < 5; i++) {
      const c = await svc.fingerChallenge(session, 'app', app.device, 'rechner');
      assert.ok(c);
      assert.equal(await svc.fingerFresh(session, 'app', app.device, c, signWith(p256().priv, c), 'rechner'), 'bad');
    }
    const c = await svc.fingerChallenge(session, 'app', app.device, 'rechner');
    assert.ok(c);
    assert.equal(await svc.fingerFresh(session, 'app', app.device, c, signWith(key.priv, c), 'rechner'), 'rate-limited');
    b.clock.t += 30_000;
    assert.equal(await svc.mfaFresh(session, hotp(app.mfa as Buffer, Math.floor(b.clock.t / 30000))), 'rate-limited');
  });
});
