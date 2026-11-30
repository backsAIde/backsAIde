import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extBoot } from './support/ext-boot.js';
import { WERKBANK_TEST } from './support/ext-fixtures.js';

/**
 * Security review 8.4.0 (N1): opens sent at the same moment all passed the session count before, because the session
 * was entered only after the awaits of the start (up to 800 ms for run-in). The place is now held from the count on.
 */

const SHELL = `process.stdout.write('READY\\n'); process.stdin.on('data', () => undefined);`;

test('parallel opens never get more sessions than the per-person limit', async () => {
  const one = await extBoot([WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', sweepMs: 50 } });
  try {
    const v = one.vaultOf(one.owner.userId);
    const w = await one.browser(one.owner);
    assert.equal((await one.call(w, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [one.owner.userId] })).status, 200);
    assert.equal((await one.call(w, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, maxPerUser: 2 })).status, 200);
    assert.equal((await one.enable(w, v, 'werkbank-test')).status, 200);
    const answers = await Promise.all(Array.from({ length: 8 }, () => one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})));
    const statuses = answers.map((a) => a.status).sort();
    assert.deepEqual(statuses, [201, 201, 429, 429, 429, 429, 429, 429], JSON.stringify(statuses));
    const sessions = (await one.call(w, 'GET', `/v3/vaults/${v}/ext/werkbank-test/terminal`)).body.sessions as { id: string }[];
    assert.equal(sessions.length, 2);
    // The places are free again afterwards: closing one lets exactly one new one in.
    assert.equal((await one.call(w, 'DELETE', `/v3/ext/terminal/${sessions[0]?.id ?? ''}`)).status < 300, true);
    assert.equal((await one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 201);
    assert.equal((await one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 429);
  } finally {
    await one.close();
  }
});
