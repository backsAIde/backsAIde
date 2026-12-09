import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { hotp, unbase32 } from '../src/mfa.js';
import { PROBE_ACCESS_DAYS, PROBE_FAILS_PER_HOUR, PROBE_RESET_MS, PROBE_SLACK_MS, PROBE_WARN_MS, probeLockedRoute } from '../src/app/probe.js';
import { boot, type Booted, type Client } from './support/collab-boot.js';

/** 9.1.0 probe server: invitations, locks, reset after idle time, expiry, and nothing of it without BSA_PROBE. */

const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function probeBoot(on = true): Promise<Booted> {
  const b = await boot(undefined, (clock) => ({ probe: on, probeNow: () => clock.t }));
  open.push(b);
  return b;
}

/** Redeems an invitation and signs the new tester in like the page does (pairing code, then the second factor). */
async function tester(b: Booted, name = 'Tina'): Promise<{ c: Client; until: string; app: { code: string } }> {
  const inv = await b.service.probe.create('für Tina');
  const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name, adult: true, rules: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pairing = r.body.pairing as { code: string };
  const paired = await b.call(null, 'POST', '/v2/pair', { code: pairing.code, label: 'Browser Tina' });
  assert.equal(paired.status, 201);
  const user = b.service.users.users().find((u) => u.name === name);
  assert.ok(user);
  const c: Client = { token: paired.body.token as string, device: 'f'.repeat(32), userId: user.id };
  const begin = await b.call(c, 'POST', '/v2/mfa/begin');
  const act = await b.call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(b.clock.t / 30000)) });
  assert.equal(act.status, 200);
  b.clock.t += 30_000;
  return { c, until: r.body.until as string, app: r.body.app as { code: string } };
}

async function notePaths(b: Booted, c: Client): Promise<string[]> {
  const vault = b.service.personalVault(c.userId);
  const r = await b.call(c, 'GET', `/v3/vaults/${vault}/notes`);
  assert.equal(r.status, 200);
  return (r.body.notes as Array<{ path: string }>).map((n) => n.path).sort();
}

async function write(b: Booted, c: Client, path: string, content: string): Promise<number> {
  const vault = b.service.personalVault(c.userId);
  return (await b.call(c, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null })).status;
}

describe('9.1.0 probe server', () => {
  it('the times the owner asked for: warning after 10 minutes, reset 2 minutes later, access 14 days', () => {
    assert.equal(PROBE_WARN_MS, 10 * 60_000);
    assert.equal(PROBE_RESET_MS, 12 * 60_000);
    assert.equal(PROBE_ACCESS_DAYS, 14);
  });

  it('off by default: no probe routes, no probe flag, and nobody is ever reset or removed', async () => {
    const b = await probeBoot(false);
    const h = await b.call(null, 'GET', '/v2/health');
    assert.equal(h.body.probe, undefined);
    const r = await b.call(null, 'POST', '/v3/probe/invite/check', { token: 'x'.repeat(43) });
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'probe_off');
    const m = await b.member('Mia');
    assert.equal(await write(b, m, 'Meins.md', 'bleibt'), 200);
    // Even a (made-up) end of access and a long idle time change nothing while probe mode is off.
    await b.service.users.directory.update((s) => {
      const u = s.users.find((x) => x.id === m.userId);
      if (u) u.probeUntil = new Date(b.clock.t - 1000).toISOString();
    });
    b.clock.t += 24 * 3600_000;
    await b.service.probe.sweep();
    assert.ok(b.service.users.user(m.userId));
    assert.deepEqual(await notePaths(b, m), ['Meins.md']);
    // And without probe mode nothing is locked as a probe feature.
    assert.notEqual((await b.call(m, 'POST', '/v3/vaults', { name: 'Team' })).body.error, 'probe_locked');
  });

  it('an invitation works once, only within its time, and wrong links are counted per sender', async () => {
    const b = await probeBoot();
    assert.equal((await b.call(null, 'GET', '/v2/health')).body.probe, true);
    const inv = await b.service.probe.create(undefined);
    const ok = await b.call(null, 'POST', '/v3/probe/invite/check', { token: inv.token });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.accessDays, 14);
    // Name, age and rules are required, and checked by the server.
    for (const bad of [{ name: '', adult: true, rules: true }, { name: 'X', adult: false, rules: true }, { name: 'X', adult: true }]) {
      assert.equal((await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, ...bad })).status, 400);
    }
    const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Paul', adult: true, rules: true });
    assert.equal(r.status, 201);
    assert.match((r.body.pairing as { code: string }).code, /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);
    assert.match((r.body.app as { code: string }).code, /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/);
    assert.notEqual((r.body.app as { code: string }).code, (r.body.pairing as { code: string }).code);
    const again = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Paula', adult: true, rules: true });
    assert.equal(again.status, 410);
    assert.equal(again.body.error, 'invite_used');
    // The server keeps only the hash of the link.
    const stored = JSON.stringify(b.service.users.directory.data.probeInvites);
    assert.ok(!stored.includes(inv.token));
    // An expired link.
    const late = await b.service.probe.create('spät');
    b.clock.t += 49 * 3600_000;
    const exp = await b.call(null, 'POST', '/v3/probe/invite/check', { token: late.token });
    assert.equal(exp.status, 410);
    assert.equal(exp.body.error, 'invite_expired');
    // Wrong links: after the limit the sender waits.
    let last = 0;
    for (let i = 0; i <= PROBE_FAILS_PER_HOUR; i++) last = (await b.call(null, 'POST', '/v3/probe/invite/check', { token: `${'A'.repeat(42)}${i % 10}` })).status;
    assert.equal(last, 429);
  });

  it('the tester sees the probe times, can look but not use what reaches outside', async () => {
    const b = await probeBoot();
    const { c, until } = await tester(b);
    const me = await b.call(c, 'GET', '/v3/me');
    assert.deepEqual(me.body.probe, { probe: true, tester: true, warnMs: PROBE_WARN_MS, resetMs: PROBE_RESET_MS, until });
    assert.ok(Math.abs(Date.parse(until) - (b.clock.t - 30_000 + 14 * 24 * 3600_000)) < 60_000);
    // The tester's vault starts with the example content.
    assert.ok((await notePaths(b, c)).includes('Willkommen.md'));
    // Locked in the server, not only on the page.
    for (const [method, path, body] of [
      ['POST', '/v2/tokens', { label: 'Claude', mcp: true }],
      ['POST', '/v3/vaults', { name: 'Team' }],
      ['POST', '/v2/skills', { name: 'x' }],
      ['POST', '/v2/import', {}],
      ['PUT', `/v3/vaults/${b.service.personalVault(c.userId)}/members/${b.owner.userId}`, { role: 'editor' }],
      ['PUT', `/v3/vaults/${b.service.personalVault(c.userId)}/extensions/restricted`, { on: false }],
      ['PUT', '/v3/me/secrets/foo', { value: 'x' }],
    ] as const) {
      const r = await b.call(c, method, path, body);
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.equal(r.body.error, 'probe_locked');
    }
    // Looking stays possible.
    assert.equal((await b.call(c, 'GET', '/v3/me/modules')).status === 403, false);
    // The owner is no tester: the same calls are not locked for them.
    assert.notEqual((await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.error, 'probe_locked');
    // No Claude key for a tester even by another way.
    await assert.rejects(b.service.addToken('Claude', { mcp: true, userId: c.userId }), /probe_locked/);
  });

  it('the lock list covers mail, Claude, cockpit, extensions, skills, import, backups and updates', () => {
    for (const [m, p, mod] of [
      ['POST', '/v3/mail/accounts', 'mail'], ['PUT', '/v3/me/claude', 'claude'], ['POST', '/v3/ext/terminal/start', 'cockpit'],
      ['PUT', '/v3/admin/extensions/settings', undefined], ['POST', '/v2/skills', undefined],
      ['PUT', '/v3/vaults/0123456789abcdef/extensions/restricted', undefined], ['PUT', '/v3/vaults/0123456789abcdef/extensions/wortzahl', undefined],
      ['POST', '/v3/vaults/0123456789abcdef/ext/wortzahl/rpc', undefined], ['POST', '/v3/vaults/0123456789abcdef/ext/wortzahl/cli/run', undefined],
      ['PUT', '/v3/vaults/0123456789abcdef/ext/wortzahl/settings', undefined], ['PUT', '/v3/me/extensions/wortzahl/claude-secrets', undefined],
      ['PUT', '/v3/me/secrets/foo', undefined], ['DELETE', '/v3/me/secrets/foo', undefined],
      ['PUT', '/v3/vaults/0123456789abcdef/members/0123456789abcdef', undefined], ['PUT', '/v3/vaults/0123456789abcdef/rules', undefined], ['POST', '/v2/import', 'umzug'],
      ['POST', '/v2/backup/config', undefined], ['POST', '/v2/update/install', undefined], ['POST', '/v3/me/rechner/register', 'cockpit'],
      ['POST', '/v3/apply/x', 'bewerbungen'],
    ] as const) assert.equal(probeLockedRoute(m, p, mod), true, `${m} ${p}`);
    assert.equal(probeLockedRoute('GET', '/v3/mail/accounts', 'mail'), false);
    assert.equal(probeLockedRoute('PUT', '/v3/vaults/abc/notes', undefined), false);
  });

  it('idle for 12 minutes (+1 minute slack): the tester content goes back to the example; input in time keeps it', async () => {
    const b = await probeBoot();
    const { c } = await tester(b);
    assert.equal(await write(b, c, 'Eigen.md', 'mein Text'), 200);
    // Input after 10 minutes ("Ich bin noch da") keeps everything.
    b.clock.t += PROBE_WARN_MS;
    assert.equal((await b.call(c, 'POST', '/v3/probe/alive')).status, 200);
    b.clock.t += PROBE_RESET_MS;
    await b.service.probe.sweep();
    assert.ok((await notePaths(b, c)).includes('Eigen.md'));
    // Now really idle.
    b.clock.t += PROBE_RESET_MS + PROBE_SLACK_MS;
    await b.service.probe.sweep();
    const paths = await notePaths(b, c);
    assert.ok(!paths.includes('Eigen.md'));
    assert.ok(paths.includes('Willkommen.md'));
    // The access stays.
    assert.ok(b.service.users.user(c.userId));
  });

  it('the owner and members an admin added are never reset or removed, even on a probe server', async () => {
    const b = await probeBoot();
    const m = await b.member('Mia');
    // A member an admin made is no tester: not locked either (review 9.1).
    assert.equal(b.service.probe.isTester(m.userId), false);
    assert.equal(await write(b, m, 'Mia.md', 'bleibt'), 200);
    assert.equal((await b.service.save('Besitzer.md', 'bleibt', null, false)).ok, true);
    await tester(b);
    b.clock.t += 40 * 24 * 3600_000;
    await b.service.probe.sweep();
    await b.service.probe.sweep();
    assert.ok(b.service.users.user(m.userId));
    assert.deepEqual(await notePaths(b, m), ['Mia.md']);
    assert.ok(b.service.vault.get('Besitzer.md'));
    // The tester's access ended after 14 days and the account is gone.
    assert.equal(b.service.users.users().some((u) => u.name === 'Tina'), false);
    // Their used invitation is tidied away with them.
    assert.equal((b.service.users.directory.data.probeInvites ?? []).length, 0);
  });

  it('a failed redeem leaves no account behind and the link stays usable (review 9.1, A)', async () => {
    const b = await probeBoot();
    const inv = await b.service.probe.create('Lea');
    const pairings = b.service.pairings as unknown as { create: (...a: unknown[]) => Promise<unknown> };
    const real = pairings.create.bind(b.service.pairings);
    // The first code (browser) is made by createUser; the second (app) fails.
    let n = 0;
    pairings.create = async (...a: unknown[]) => {
      if (++n === 2) throw new Error('disk full');
      return real(...a);
    };
    const users = b.service.users.users().length;
    const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Lea', adult: true, rules: true });
    assert.notEqual(r.status, 201);
    assert.equal(b.service.users.users().length, users, 'no account left behind');
    pairings.create = real;
    const again = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: inv.token, name: 'Lea', adult: true, rules: true });
    assert.equal(again.status, 201, JSON.stringify(again.body));
  });

  it('one failing tester does not stop the round, and overlapping rounds do not run twice (review 9.1)', async () => {
    const b = await probeBoot();
    await tester(b, 'Anna');
    await tester(b, 'Ben');
    b.clock.t += 15 * 24 * 3600_000;
    const real = b.service.deleteUser.bind(b.service);
    let calls = 0;
    (b.service as unknown as { deleteUser: (id: string) => Promise<unknown> }).deleteUser = async (id: string) => {
      calls++;
      if (b.service.users.user(id)?.name === 'Anna') throw new Error('disk full');
      return real(id);
    };
    await Promise.all([b.service.probe.sweep(), b.service.probe.sweep()]);
    assert.equal(calls, 2, 'one round only, both testers tried');
    assert.ok(b.service.users.users().some((u) => u.name === 'Anna'), 'the failing one stays for the next round');
    assert.equal(b.service.users.users().some((u) => u.name === 'Ben'), false, 'the other one is gone');
  });
});

it('a probe server keeps at most 7 automatic backups, whatever the owner chose', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capBackupKeep, readConfig, writeConfig, KEEP_MAX } = await import('../src/backup.js');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-probe-keep-'));
  try {
    await writeConfig(dir, { keep: 30 });
    assert.equal((await readConfig(dir)).keep, 30);
    capBackupKeep(7);
    assert.equal((await readConfig(dir)).keep, 7);
    await writeConfig(dir, { keep: 3 });
    assert.equal((await readConfig(dir)).keep, 3);
  } finally {
    capBackupKeep(KEEP_MAX);
    await rm(dir, { recursive: true, force: true });
  }
});
