import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { resetProxyWarning, warnProxySecret, PROXY_WARN_EVERY_MS } from '../src/netinfo.js';
import { muBoot, type MuBooted } from './support/mu-boot.js';

/**
 * Review of 8.2.0, M3: a proxy secret configured on the server but not sent by the web server (and no BSA_PUBLIC_URL)
 * made the server build http:// addresses while the browser sends Origin https://, so the owner's sign-in got
 * 403 cross_origin. Host and port decide now; forwarded addresses stay unbelieved without the secret, and the log says
 * what is wrong, at most every ten minutes.
 */

const SECRET = 'p'.repeat(40) + 'q'.repeat(24);
const saved: Record<string, string | undefined> = {};
let b: MuBooted;

before(async () => {
  for (const k of ['BSA_TRUST_PROXY', 'BSA_PROXY_SECRET', 'BSA_PROXY_SECRET_FILE', 'BSA_PUBLIC_URL', 'BSA_TRUSTED_PROXIES']) saved[k] = process.env[k];
  process.env.BSA_TRUST_PROXY = '1';
  process.env.BSA_PROXY_SECRET = SECRET;
  delete process.env.BSA_PROXY_SECRET_FILE;
  delete process.env.BSA_PUBLIC_URL;
  delete process.env.BSA_TRUSTED_PROXIES;
  b = await muBoot();
});
after(async () => {
  await b.close();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test('M3: sign-in and signed changes work over https although the web server does not send the secret', async () => {
  const warn = mock.method(console, 'warn', () => undefined);
  resetProxyWarning();
  try {
    const https = b.base.replace(/^http:/, 'https:');
    const headers = { 'content-type': 'application/json', origin: https, 'sec-fetch-site': 'same-origin', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' };
    const login = await fetch(`${b.base}/v2/session`, { method: 'POST', headers, body: JSON.stringify({ token: b.owner.token }) });
    assert.equal(login.status, 200, await login.clone().text());
    const cookie = login.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
    const change = await fetch(`${b.base}/v2/mfa/begin`, { method: 'POST', headers: { ...headers, cookie } });
    assert.equal(change.status, 201, await change.text());
    // The log says once (not per request) that the secret is missing.
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /Proxy-Geheimnis \(Kopfzeile X-Backsaide-Proxy\) fehlt/);
    // A foreign page, another port and a page of the same host over another scheme from another site stay refused.
    for (const h of [{ origin: 'https://evil.example' }, { origin: https.replace(/:(\d+)$/, (_m, p: string) => `:${Number(p) + 1}`) }, { origin: https, 'sec-fetch-site': 'same-site' }, { origin: 'null' }]) {
      const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify({ token: b.owner.token }) });
      assert.equal(r.status, 403, JSON.stringify(h));
    }
  } finally {
    warn.mock.restore();
  }
});

test('M3: the Claude sign-in form (OAuth) accepts its own page over https from a browser without Fetch Metadata', async () => {
  const warn = mock.method(console, 'warn', () => undefined);
  try {
    const https = b.base.replace(/^http:/, 'https:');
    const post = (headers: Record<string, string>) => fetch(`${b.base}/oauth/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: 'req=unknown' });
    // Past the origin check: the (unknown) request has expired, it is not refused as foreign.
    const own = await post({ origin: https, 'x-forwarded-proto': 'https' });
    assert.equal(own.status, 400, await own.text());
    // A foreign page or another port stays refused; Fetch Metadata still decides on its own when it is sent.
    for (const h of [{ origin: 'https://evil.example' }, { origin: https.replace(/:(\d+)$/, (_m, p: string) => `:${Number(p) + 1}`) }, { origin: https, 'sec-fetch-site': 'same-site' }]) {
      const r = await post(h);
      assert.equal(r.status, 403, JSON.stringify(h));
      assert.match(await r.text(), /anderen Seite/);
    }
  } finally {
    warn.mock.restore();
  }
});

test('M3: without the secret a forged X-Forwarded-For does not move the count of wrong tries to another address', async () => {
  const warn = mock.method(console, 'warn', () => undefined);
  try {
    const left: (number | null)[] = [];
    for (const xff of ['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4']) {
      const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff }, body: JSON.stringify({ token: 'bsa_wrong' }) });
      assert.equal(r.status, 401);
      left.push(((await r.json()) as { attemptsLeft?: number }).attemptsLeft ?? null);
    }
    // Every try counts for the real sender (this machine): the warning comes after the third, whatever address was forged.
    assert.deepEqual(left, [null, null, 2, 1]);
    assert.equal(b.service.attemptsLeft('198.51.100.4'), null, 'the forged address got nothing');
  } finally {
    warn.mock.restore();
  }
});

test('M3: the warning about a missing or wrong secret is throttled', () => {
  resetProxyWarning();
  const lines: string[] = [];
  const log = (m: string): void => void lines.push(m);
  assert.equal(warnProxySecret('fehlt', 1000, log), true);
  assert.equal(warnProxySecret('falsch', 1000 + PROXY_WARN_EVERY_MS - 1, log), false);
  assert.equal(warnProxySecret('falsch', 1000 + PROXY_WARN_EVERY_MS, log), true);
  assert.equal(lines.length, 2);
  assert.match(lines[1] as string, /ist falsch/);
  resetProxyWarning();
});
