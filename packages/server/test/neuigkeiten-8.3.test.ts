import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { NEUIGKEITEN } from '../src/neuigkeiten.generated.js';
import { NEWS_BASELINE, NEWS_LAST_RELEASE, compareVersions, unseenNews, type NewsEntry } from '../src/neuigkeiten.js';
import { EDITION } from '../src/edition.js';
import { INTERN, VERSION } from '../src/version.generated.js';
import { boot } from './support/collab-boot.js';

/**
 * 8.3.0: "Was ist neu". Every person sees the notes of each version newer than the one they confirmed, once; new people
 * see nothing older than their creation; people from before 8.3.0 (no stored value) see everything after 8.2.5. The
 * state lives with the user on the server; Claude keys can neither read nor mark it.
 */

const note = (version: string, kind: NewsEntry['kind'] = ['features']): NewsEntry => ({ version, date: '2026-11-28', kind, de: [`Neu in ${version}`], en: [`New in ${version}`] });
const NOTES = [note('8.3.0', ['features', 'security']), note('8.4.0'), note('8.5.0', ['security']), note('9.0.0')];

type Item = { version: string; kind: string[]; items: string[] };
const unseenOf = (body: Record<string, unknown>): Item[] => body.unseen as Item[];

test('versions compare numerically, not as text', () => {
  assert.ok(compareVersions('8.10.0', '8.9.9') > 0);
  assert.equal(compareVersions('8.3.0', '8.3.0'), 0);
  assert.ok(compareVersions('8.2.5', '8.3.0') < 0);
  // Missing value: everything after the baseline, nothing newer than the running version.
  assert.deepEqual(unseenNews(NOTES, undefined, '8.4.0', 'de').map((e) => e.version), ['8.4.0', '8.3.0']);
  assert.equal(NEWS_BASELINE, '8.2.5');
});

test('the embedded notes match docs/neuigkeiten (npm run build:ui embeds them)', async () => {
  const dir = new URL('../../../docs/neuigkeiten/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  assert.equal(NEUIGKEITEN.length, files.length);
  for (const f of files) {
    const e = JSON.parse(await readFile(new URL(f, dir), 'utf8')) as NewsEntry & { de_ja?: string[]; en_ja?: string[]; de_std?: string[]; en_std?: string[] };
    // 8.4.0: the J/A build adds its own points (de_ja/en_ja) after the common ones and labels the version "x.y.z J/A".
    // 9.1.7: de_std/en_std only in the standard build; an internal build (INTERN) labels its own version "x.y.z I".
    const ja = EDITION === 'ja' && e.de_ja !== undefined;
    const intern = INTERN && e.version === VERSION;
    const de = EDITION === 'ja' ? [...e.de, ...(e.de_ja ?? [])] : [...e.de, ...(e.de_std ?? [])];
    const en = EDITION === 'ja' ? [...e.en, ...(e.en_ja ?? [])] : [...e.en, ...(e.en_std ?? [])];
    const want = { version: e.version, ...(ja || intern ? { label: `${e.version}${intern ? ' I' : ''}${EDITION === 'ja' ? ' J/A' : ''}` } : {}), date: e.date, kind: e.kind, de, en };
    assert.deepEqual(NEUIGKEITEN.find((x) => x.version === e.version), want);
    assert.ok(de.length > 0 && en.length > 0, `${e.version}: no points for this edition`);
  }
  const v830 = NEUIGKEITEN.find((x) => x.version === '8.3.0');
  assert.deepEqual(v830?.kind, ['features', 'security']);
  assert.equal(v830?.de.length, v830?.en.length);
});

test('new person sees nothing, old person sees the current version once, skipped versions newest first, de/en, Claude refused', async () => {
  const b = await boot();
  try {
    b.service.users.news = { current: '8.3.0', notes: NOTES };
    // A person created now starts at the running version: nothing old.
    const fresh = await b.member('Neu');
    assert.equal(b.service.users.user(fresh.userId)?.neuigkeiten, '8.3.0');
    const r0 = await b.call(fresh, 'GET', '/v3/me/neuigkeiten');
    assert.equal(r0.status, 200);
    assert.equal(r0.body.current, '8.3.0');
    assert.deepEqual(r0.body.unseen, []);

    // A person from 8.2.x has no value: they see 8.3.0 once (not newer notes than the running version).
    const old = await b.member('Alt');
    await b.service.users.directory.update((s) => {
      const u = s.users.find((x) => x.id === old.userId);
      if (u) delete u.neuigkeiten;
    });
    const r1 = await b.call(old, 'GET', '/v3/me/neuigkeiten?lang=de');
    assert.deepEqual(unseenOf(r1.body), [{ version: '8.3.0', date: '2026-11-28', kind: ['features', 'security'], items: ['Neu in 8.3.0'] }]);
    assert.equal((await b.call(old, 'GET', '/v3/me/neuigkeiten')).status, 200, 'shown again until confirmed');
    assert.equal(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten')).body).length, 1);
    const seen = await b.call(old, 'POST', '/v3/me/neuigkeiten/gesehen');
    assert.equal(seen.status, 200);
    assert.equal(b.service.users.user(old.userId)?.neuigkeiten, '8.3.0');
    assert.deepEqual(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten')).body), []);

    // Update to 9.0.0 with 8.4.0 and 8.5.0 skipped: all three, newest first, in one answer; English on request.
    b.service.users.news = { current: '9.0.0', notes: NOTES };
    const r2 = await b.call(old, 'GET', '/v3/me/neuigkeiten?lang=en');
    assert.deepEqual(unseenOf(r2.body).map((e) => e.version), ['9.0.0', '8.5.0', '8.4.0']);
    assert.deepEqual(unseenOf(r2.body).map((e) => e.items[0]), ['New in 9.0.0', 'New in 8.5.0', 'New in 8.4.0']);
    assert.deepEqual(unseenOf(r2.body)[1]?.kind, ['security']);
    // Installed language files (here French) get English; the person's own setting counts without ?lang=.
    assert.equal(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten?lang=fr')).body)[0]?.items[0], 'New in 9.0.0');
    await b.service.users.setSettings(old.userId, { language: 'en' });
    assert.equal(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten')).body)[0]?.items[0], 'New in 9.0.0');
    await b.service.users.setSettings(old.userId, { language: 'de' });
    assert.equal(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten')).body)[0]?.items[0], 'Neu in 9.0.0');
    // The fresh person also sees the three versions after theirs, and confirming one person leaves the other alone.
    assert.equal((await b.call(old, 'POST', '/v3/me/neuigkeiten/gesehen')).status, 200);
    assert.deepEqual(unseenOf((await b.call(fresh, 'GET', '/v3/me/neuigkeiten')).body).map((e) => e.version), ['9.0.0', '8.5.0', '8.4.0']);
    assert.deepEqual(unseenOf((await b.call(old, 'GET', '/v3/me/neuigkeiten')).body), []);

    // All notes (Menu, About): every version up to the running one, newest first.
    const all = await b.call(fresh, 'GET', '/v3/neuigkeiten?lang=de');
    assert.equal(all.status, 200);
    assert.deepEqual((all.body.notes as Item[]).map((e) => e.version), ['9.0.0', '8.5.0', '8.4.0', '8.3.0']);

    // A Claude key (of the owner, who has no second factor in this test): neither read nor mark.
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const cc = { token: claude.token, device: '', userId: b.owner.userId };
    const ownerSeen = b.service.users.user(b.owner.userId)?.neuigkeiten;
    assert.equal(ownerSeen, VERSION, 'the owner of a new server starts at the version it was set up with');
    for (const [m, p] of [['GET', '/v3/me/neuigkeiten'], ['POST', '/v3/me/neuigkeiten/gesehen'], ['GET', '/v3/neuigkeiten']] as const) {
      const r = await b.call(cc, m, p);
      assert.equal(r.status, 403, `${m} ${p} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, 'mcp_key');
    }
    assert.equal(b.service.users.user(b.owner.userId)?.neuigkeiten, ownerSeen, 'Claude marked nothing');
    // Without a key: nothing.
    assert.equal((await b.call(null, 'GET', '/v3/me/neuigkeiten')).status, 401);
  } finally {
    await b.close();
  }
});

test('9.0.0: whoever confirmed an internal build (8.6 to 8.8) sees everything since the last release once', () => {
  const notes = ['8.5.0', '8.5.1', '8.6.0', '8.7.0', '8.8.0', '9.0.0'].map((v) => note(v));
  const shown = (seen: string | undefined): string[] => unseenNews(notes, seen, '9.0.0', 'de').map((e) => e.version);
  assert.equal(NEWS_LAST_RELEASE, '8.5.1');
  for (const seen of ['8.6.0', '8.7.0', '8.8.0']) assert.deepEqual(shown(seen), ['9.0.0', '8.8.0', '8.7.0', '8.6.0'], seen);
  // From the last release: the same list; confirmed 9.0.0: nothing; older: as before.
  assert.deepEqual(shown('8.5.1'), ['9.0.0', '8.8.0', '8.7.0', '8.6.0']);
  assert.deepEqual(shown('9.0.0'), []);
  assert.deepEqual(shown('8.5.0'), ['9.0.0', '8.8.0', '8.7.0', '8.6.0', '8.5.1']);
  // A later version keeps the normal rule.
  assert.deepEqual(unseenNews([...notes, note('9.1.0')], '9.0.0', '9.1.0', 'de').map((e) => e.version), ['9.1.0']);
});
