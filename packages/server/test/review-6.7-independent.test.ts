import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '../src/app/vaults.js';
import { BaseFailure } from '../src/app/bases.js';
import { FAST, boot, destroyPeers } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Independent review of 6.7 (Bases), server side. Each test fails on the reviewed commit because of the finding named
 * in it. The evaluation limit of a base is 1.5 s (DEFAULT_BUDGET.timeMs); "nothing blocks other requests for long".
 */

/**
 * How long anybody else waits while `slow` runs: the server runs in this process, so a 300 ms timer that fires late
 * shows how long the event loop (and with it every other request of every person) was blocked. Then a cheap request of
 * another person is answered.
 */
async function waitOfOthers(b: Awaited<ReturnType<typeof boot>>, slow: () => Promise<unknown>): Promise<{ other: number; slowMs: number }> {
  const t0 = Date.now();
  const running = slow().then(() => Date.now() - t0);
  await new Promise((r) => setTimeout(r, 300));
  const r = await b.call(b.owner, 'GET', '/v3/vaults');
  assert.equal(r.status, 200);
  const other = Date.now() - t0 - 300;
  return { other, slowMs: await running };
}

test('R67-1: one member\'s .base file with a multi-line list freezes the whole server for everybody who opens it', async () => {
  const b = await boot(FAST);
  try {
    const bea = await b.member('Bea');
    const v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
    await b.service.vaults.setMember(v, bea.userId, 'editor');
    // 60 KB written by Bea; the owner's page opens it (and again while it is shown).
    const bomb = 'filters: [\n' + 'a,\n'.repeat(20_000) + ']\n';
    const put = await b.service.notes.write(null, v, 'Bomb.base', bomb, null);
    assert.ok(put.ok);
    const { other, slowMs } = await waitOfOthers(b, () => b.call(b.owner, 'POST', `/v3/vaults/${v}/base`, { path: 'Bomb.base' }));
    assert.ok(slowMs < 2000, `POST /base took ${slowMs} ms (limit 1.5 s); a GET of somebody else waited ${other} ms`);
    assert.ok(other < 1000, `GET /v3/vaults of somebody else waited ${other} ms`);
  } finally {
    await b.close();
  }
});

test('R67-2: one /dql request (under the 8000-character limit) blocks every other request for seconds', async () => {
  const b = await boot(FAST);
  try {
    const bea = await b.member('Bea');
    const v = b.service.vaults.personalOf(bea.userId)?.id ?? '';
    const q = 'TABLE x' + ' AS     '.repeat(990) + '!';
    assert.ok(q.length <= 8000);
    const { other, slowMs } = await waitOfOthers(b, () => b.call(bea, 'POST', `/v3/vaults/${v}/dql`, { q }));
    assert.ok(slowMs < 2000, `POST /dql took ${slowMs} ms (limit 1.5 s); a GET of somebody else waited ${other} ms`);
    assert.ok(other < 1000, `GET /v3/vaults of somebody else waited ${other} ms`);
  } finally {
    await b.close();
  }
});

test('R67-4: a stack overflow in a formula chain becomes a clean BaseFailure, not an internal error (500)', async () => {
  const b = await boot(FAST);
  try {
    const v = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, v, 'A.md', 'x\n', null);
    const lines: string[] = [];
    for (let i = 0; i < 200; i++) {
      let e = i === 199 ? '1' : `formula.f${i + 1}`;
      for (let k = 0; k < 20; k++) e = `if(true, ${e})`;
      lines.push(`  f${i}: '${e}'`);
    }
    const source = `formulas:\n${lines.join('\n')}\nviews:\n  - type: table\n    order: [formula.f0]\n`;
    const P: Principal = { userId: b.owner.userId, keyId: 'k', claude: false };
    let thrown: unknown = null;
    try {
      b.service.bases.run(P, v, { source });
    } catch (e) {
      thrown = e;
    }
    assert.ok(thrown === null || thrown instanceof BaseFailure, `unexpected ${String(thrown)}`);
    const rest = await b.call(b.owner, 'POST', `/v3/vaults/${v}/base`, { source });
    assert.notEqual(rest.status, 500, JSON.stringify(rest.body));
  } finally {
    await b.close();
  }
});
