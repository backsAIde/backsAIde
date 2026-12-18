import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * 9.1.13 (owner, 18.12.2026): on a probe server no real Claude runs for testers (the agent there is a simulation in the
 * page), uploads are limited per vault, and the Windows symbol stops restarting a Rechner-Agent the server refused.
 */

test('probe server: a tester keeps at most 50 MB of attachments per vault; the server-wide limit stays for the rest', async () => {
  const { randomBytes, createHash } = await import('node:crypto');
  const { hotp, unbase32 } = await import('../src/mfa.js');
  const { PROBE_MAX_FILE, PROBE_MAX_VAULT } = await import('../src/app/probe.js');
  const { boot } = await import('./support/collab-boot.js');
  const b = await boot(undefined, (clock) => ({ probe: true, probeNow: () => clock.t, files: { maxFileBytes: PROBE_MAX_FILE } }));
  try {
    const inv = await b.service.probe.create('für Tina');
    const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Tina', adult: true, rules: true });
    assert.equal(r.status, 201);
    const paired = await b.call(null, 'POST', '/v2/pair', { code: (r.body.pairing as { code: string }).code, label: 'Browser Tina' });
    const user = b.service.users.users().find((u) => u.name === 'Tina')!;
    const c = { token: paired.body.token as string, device: 'f'.repeat(32), userId: user.id };
    const begin = await b.call(c, 'POST', '/v2/mfa/begin');
    assert.equal((await b.call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(b.clock.t / 30000)) })).status, 200);
    b.clock.t += 30_000;
    const vault = b.service.personalVault(user.id);
    const put = async (who: typeof c | null, v: string, bytes: Buffer): Promise<number> => {
      const hash = createHash('sha256').update(bytes).digest('hex');
      const res = await fetch(`${b.base}/v3/vaults/${v}/files/${hash}`, { method: 'PUT', headers: { ...b.headers(who), 'content-type': 'application/octet-stream', 'x-file-name': 'a.bin' }, body: new Uint8Array(bytes) });
      return res.status;
    };
    const n = PROBE_MAX_VAULT / PROBE_MAX_FILE;
    assert.equal(n, 10);
    for (let i = 0; i < n; i++) assert.equal(await put(c, vault, randomBytes(PROBE_MAX_FILE)), 200, `file ${i}`);
    assert.equal(await put(c, vault, randomBytes(1024)), 507, 'the eleventh file is over the vault limit');
    // The owner of the probe server is not a tester: the server-wide limit (2 GB) is still far away.
    assert.equal(await put(b.owner, b.service.personalVault(b.owner.userId), randomBytes(1024)), 200);
  } finally {
    await b.close();
  }
});

test('probe server: Claude, cockpit sessions and computers stay locked for testers; limits; new rules version', async () => {
  const { probeLockedRoute, PROBE_MAX_TOTAL, PROBE_MAX_FILE, PROBE_MAX_VAULT, PROBE_RULES_VERSION } = await import('../src/app/probe.js');
  for (const p of ['/v3/vaults/v1/ext/agenten-cockpit/terminal', '/v3/ext/terminal', '/v3/rechner/pair', '/v3/me/rechner/werkzeuge', '/v3/me/claude/connect', '/v3/me/mcp/rules']) {
    assert.equal(probeLockedRoute('POST', p), true, p);
  }
  assert.equal(probeLockedRoute('POST', '/v3/vaults/v1/notes', 'claude'), true);
  assert.equal(PROBE_MAX_TOTAL, 2 * 1024 * 1024 * 1024);
  assert.equal(PROBE_MAX_VAULT, 50 * 1024 * 1024);
  assert.equal(PROBE_MAX_FILE, 5 * 1024 * 1024);
  assert.equal(PROBE_RULES_VERSION, '9.1.13');
});

test('Rechner-Agent: an end that needs a new pairing answers exit code 3, and the symbol does not start it again', async () => {
  const { RECHNER_EXIT_PAIR, refusalOf } = await import('../src/rechner/agent.js');
  assert.equal(RECHNER_EXIT_PAIR, 3);
  // Security review 9.1.13: only a clear refusal of the key by the server; a proxy page, "set up the factor first" or
  // anything else is tried again later.
  for (const e of ['unauthorized', 'totp_required', 'not_a_rechner']) assert.equal(refusalOf(JSON.stringify({ error: e })), e);
  for (const t of ['{"error":"mfa_setup_required"}', '{"error":"cross_origin"}', '<html>403 Forbidden</html>', '', '{"error":7}']) assert.equal(refusalOf(t), null, t);
  const agent = (await readFile(new URL('../src/rechner/agent.ts', import.meta.url), 'utf8')).replace(/\s+/g, ' ');
  assert.match(agent, /why === 'beendet' \? 0 : agent\.pairNeeded \? RECHNER_EXIT_PAIR : 1/);
  // Only ends a new pairing helps: key refused or revoked; not another server (foreign network: its own warning, tried
  // again), a second agent or versions apart.
  assert.equal((agent.match(/this\.fatal\([^;]*, true\);/g) ?? []).length, 2);
  assert.match(agent, /code === 4409\) return this\.fatal\('[^']*'\);/);
  assert.match(agent, /'other_server'\) return this\.fatal\(AUSWEIS_FAIL\);/);
  const cs = (await readFile(new URL('../rechner-windows/RechnerApp.cs', import.meta.url), 'utf8')).replace(/\s+/g, ' ');
  assert.match(cs, /const int ExitPair = 3;/);
  assert.match(cs, /ExitCodeOf\(agent\) == ExitPair\) \{ needsPair = true;/);
  // "Neu starten" and a new pairing (RestartAgent) clear the stop; it is checked before the restart counter.
  assert.match(cs, /needsPair = false; StartAgent\(\);/);
  assert.ok(cs.indexOf('if (needsPair) {') < cs.indexOf('fails++;'));
});
