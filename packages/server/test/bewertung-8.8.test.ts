import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATING_CHOICES } from '@backsaide/core';
import { RATING_FIRST_MS, RATING_LATER_MS, nextRating, ratingDue, ratingText } from '../src/bewertung.js';
import { boot } from './support/collab-boot.js';

/**
 * 8.8.0: the rating prompt. Due three days after the account was made; "Später" waits 14 days and counts only while due;
 * "Jetzt bewerten" and "Nicht mehr anzeigen" are final, stored alike, and a later "Später" (another device) cannot undo them. Kept with the person on
 * the server (one choice for all devices), in the Art. 15 information; Claude keys neither see nor set it.
 */

const made = '2026-12-01T10:00:00.000Z';
const t0 = Date.parse(made);

test('when the prompt is due, and what each choice does', () => {
  const due = t0 + RATING_FIRST_MS;
  assert.equal(ratingDue(made, undefined, due - 1), false, 'not in the first three days');
  assert.equal(ratingDue(made, undefined, due), true);
  assert.equal(nextRating(made, undefined, 'spaeter', due - 1), null, '"Später" before it is due stores nothing');
  const later = nextRating(made, undefined, 'spaeter', due);
  assert.equal(Date.parse(String(later)), due + RATING_LATER_MS);
  assert.equal(nextRating(made, later ?? undefined, 'spaeter', due + 5), null, 'repeating "Später" stores nothing again');
  assert.equal(ratingDue(made, later ?? undefined, due + RATING_LATER_MS - 1), false, 'quiet for 14 days');
  assert.equal(ratingDue(made, later ?? undefined, due + RATING_LATER_MS), true, 'then again');
  // Both final answers are stored alike: whether the person went to GitHub is not kept.
  assert.equal(nextRating(made, later ?? undefined, 'nie', due), 'fertig');
  assert.equal(nextRating(made, undefined, 'jetzt', due), 'fertig');
  assert.equal(ratingDue(made, 'fertig', due + 10 * RATING_LATER_MS), false, 'never due again');
  for (const c of RATING_CHOICES) assert.equal(nextRating(made, 'fertig', c, due + 10 * RATING_LATER_MS), null, `${c} after the end stores nothing`);
  assert.equal(ratingDue('kaputt', undefined, t0), false, 'a broken date shows nothing');
  assert.equal(ratingDue(made, 'kaputt', t0), false);
  assert.equal(ratingText(undefined), 'noch nicht gefragt');
  assert.equal(ratingText('fertig'), 'beantwortet, wird nicht mehr gefragt');
  assert.equal(ratingText('2026-12-20T08:00:00.000Z'), 'später, frühestens ab 2026-12-20');
  for (const broken of [null, 5, {}]) assert.equal(ratingText(broken), 'noch nicht gefragt', 'a damaged value never breaks the information');
});

test('the routes: per person, one choice for all devices, checked input, in the information, no Claude keys', async () => {
  const b = await boot();
  try {
    const anna = await b.member('Anna');
    assert.deepEqual((await b.call(anna, 'GET', '/v3/me/bewertung')).body, { due: false }, 'a new person is not asked yet');
    // Three days later (the account date moved back instead of the clock).
    const old = new Date(Date.now() - RATING_FIRST_MS - 1000).toISOString();
    await b.service.users.directory.update((s) => {
      const u = s.users.find((x) => x.id === anna.userId);
      if (u) u.createdAt = old;
    });
    assert.deepEqual((await b.call(anna, 'GET', '/v3/me/bewertung')).body, { due: true });
    assert.deepEqual((await b.call(b.owner, 'GET', '/v3/me/bewertung')).body, { due: false }, 'the owner is a different person');

    for (const bad of [{}, { wahl: 'ja' }, { wahl: 1 }, { wahl: 'nie ' }]) {
      const r = await b.call(anna, 'POST', '/v3/me/bewertung', bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    assert.equal(b.service.users.user(anna.userId)?.bewertung, undefined, 'nothing kept from bad input');

    assert.equal((await b.call(anna, 'POST', '/v3/me/bewertung', { wahl: 'spaeter' })).status, 200);
    assert.deepEqual((await b.call(anna, 'GET', '/v3/me/bewertung')).body, { due: false });
    const waiting = b.service.users.user(anna.userId)?.bewertung;
    assert.match(String(waiting), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await b.call(anna, 'POST', '/v3/me/bewertung', { wahl: 'spaeter' })).status, 200);
    assert.equal(b.service.users.user(anna.userId)?.bewertung, waiting, 'a repeated "Später" while not due changes nothing');
    assert.equal((await b.call(anna, 'POST', '/v3/me/bewertung', { wahl: 'nie' })).status, 200);
    assert.equal((await b.call(anna, 'POST', '/v3/me/bewertung', { wahl: 'spaeter' })).status, 200);
    assert.equal(b.service.users.user(anna.userId)?.bewertung, 'fertig', 'a "Später" from a second device does not undo it');

    // Two devices at the same moment: "Nicht mehr anzeigen" on one, "Später" on the other. The final answer stays.
    const ben = await b.member('Ben');
    await b.service.users.directory.update((st) => {
      const u = st.users.find((x) => x.id === ben.userId);
      if (u) u.createdAt = old;
    });
    await Promise.all([b.call(ben, 'POST', '/v3/me/bewertung', { wahl: 'nie' }), b.call(ben, 'POST', '/v3/me/bewertung', { wahl: 'spaeter' })]);
    assert.equal(b.service.users.user(ben.userId)?.bewertung, 'fertig', 'a "Später" at the same moment does not undo it');
    await Promise.all([b.service.users.setRating(ben.userId, 'spaeter'), b.service.users.setRating(ben.userId, 'spaeter')]);
    assert.equal(b.service.users.user(ben.userId)?.bewertung, 'fertig');

    const info = (await b.service.personalData(anna.userId, false)) as { bewertung?: string };
    assert.equal(info.bewertung, 'beantwortet, wird nicht mehr gefragt', 'in the Art. 15 information');

    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const cc = { token: claude.token, device: '', userId: b.owner.userId };
    for (const [m, p] of [['GET', '/v3/me/bewertung'], ['POST', '/v3/me/bewertung']] as const) {
      const r = await b.call(cc, m, p, m === 'POST' ? { wahl: 'nie' } : undefined);
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.equal(r.body.error, 'mcp_key');
    }
    assert.equal(b.service.users.user(b.owner.userId)?.bewertung, undefined, 'Claude set nothing');
    assert.equal((await b.call(null, 'GET', '/v3/me/bewertung')).status, 401);
  } finally {
    await b.close();
  }
});
