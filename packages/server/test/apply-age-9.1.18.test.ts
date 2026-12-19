import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, describe, it } from 'node:test';
import { AGE_TEXT, AGE_TEXT_PROBE, consentHash } from '../src/app/applications.js';
import { boot, type Booted } from './support/collab-boot.js';

/**
 * 9.1.18 (owner, 19.12.2026): on a probe server the request for an invitation asked for 16, the trial access behind it
 * for 18. Both now ask for the same age, the server keeps the exact wording it showed, and a normal server stays at 16.
 */

const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function start(probe: boolean): Promise<Booted> {
  const b = await boot(undefined, (clock) => ({ probe, probeNow: () => clock.t }));
  open.push(b);
  b.service.applications.setSettings({ enabled: true });
  return b;
}

const ageOf = (s: string): number => Number(/\b(\d{2})\b/.exec(s)?.[1]);

describe('9.1.18 one age for the invitation request and the trial access', () => {
  it('a probe server shows the 18 box, a normal server the 16 box', async () => {
    const probe = (await (await start(true)).call(null, 'GET', '/v3/apply')).body.consent as { age: { de: string; en: string } };
    assert.deepEqual(probe.age, { de: AGE_TEXT_PROBE.de, en: AGE_TEXT_PROBE.en });
    const normal = (await (await start(false)).call(null, 'GET', '/v3/apply')).body.consent as { age: { de: string; en: string } };
    assert.deepEqual(normal.age, { de: AGE_TEXT.de, en: AGE_TEXT.en });
  });

  it('the request on a probe server asks for the same age as the trial access page', () => {
    // The trial access box lives in the page (probe.tsx); the request box in the server: both must name the same age.
    const page = readFileSync(new URL('../../ui/src/app/probe.tsx', import.meta.url), 'utf8');
    const box = /Ich bin mindestens (\d{2}) Jahre alt\./.exec(page);
    assert.ok(box, 'the trial access page has its age box');
    assert.equal(ageOf(AGE_TEXT_PROBE.de), Number(box[1]));
    assert.equal(ageOf(AGE_TEXT_PROBE.en), Number(box[1]));
    assert.equal(ageOf(AGE_TEXT.de), 16);
  });

  it('the stored consent keeps the exact age wording, and the admin list names it', async () => {
    const b = await start(true);
    const sent = await b.call(null, 'POST', '/v3/apply', { name: 'Ida', consent: true, age16: true, consentHash: consentHash('de') });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const row = b.service.applications.list().open.find((a) => a.name === 'Ida');
    assert.equal(row?.consent?.age, true);
    assert.equal(row?.consent?.ageText, AGE_TEXT_PROBE.de);
  });

  it('without the age box the request is refused on both kinds of server', async () => {
    for (const probe of [true, false]) {
      const b = await start(probe);
      const r = await b.call(null, 'POST', '/v3/apply', { name: 'Ole', consent: true, consentHash: consentHash('de') });
      assert.equal(r.body.error, 'age');
    }
  });
});
