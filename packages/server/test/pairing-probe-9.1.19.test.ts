import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { PAIRING_TTL_MS, PROBE_PAIRING_TTL_MS } from '../src/pairing.js';
import { boot, type Booted } from './support/collab-boot.js';

/** 9.1.19 (owner): pairing codes hold 30 minutes on a probe server (still once only); normal servers keep 10. */

const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function start(probe: boolean): Promise<Booted> {
  const b = await boot(undefined, (clock) => ({ probe, probeNow: () => clock.t }));
  open.push(b);
  return b;
}

describe('9.1.19 pairing codes on a probe server', () => {
  it('a probe server gives 30 minutes, a normal server 10', async () => {
    assert.equal(PROBE_PAIRING_TTL_MS, 30 * 60_000);
    for (const [probe, ttl] of [[true, PROBE_PAIRING_TTL_MS], [false, PAIRING_TTL_MS]] as const) {
      const b = await start(probe);
      const before = Date.now();
      const r = await b.call(b.owner, 'POST', '/v2/pairings', {});
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const left = (r.body.expiresAt as number) - before;
      assert.ok(left > ttl - 5_000 && left <= ttl + 5_000, `${probe ? 'probe' : 'normal'}: ${left}`);
    }
  });

  it('still once only on a probe server', async () => {
    const b = await start(true);
    const r = await b.call(b.owner, 'POST', '/v2/pairings', {});
    const code = r.body.code as string;
    assert.equal((await b.call(null, 'POST', '/v2/pair', { code, label: 'PC' })).status, 201);
    assert.equal((await b.call(null, 'POST', '/v2/pair', { code, label: 'PC 2' })).status, 401);
  });
});
