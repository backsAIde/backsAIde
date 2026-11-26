import assert from 'node:assert/strict';
import { mkdir, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { MAX_PACK_BYTES, MAX_PACK_ENTRIES, MAX_PACK_FILES, MAX_VALUE, checkEntry, checkPack, type PackCheck } from '../src/langpacks.js';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * 7.4.5: language files of the interface. They are a way to put text in front of every person of the server, so the
 * server lets through plain text only, of a sensible length, with the placeholders of the German text, and only an
 * admin installs or removes one.
 */

const pack = (texts: Record<string, unknown>, head: Record<string, unknown> = {}): Record<string, unknown> => ({ code: 'fr', name: 'Français', version: '1.0', texts, ...head });
const check = (texts: Record<string, unknown>, head: Record<string, unknown> = {}): PackCheck => {
  const p = pack(texts, head);
  return checkPack(p, Buffer.byteLength(JSON.stringify(p)));
};
const problems = (r: PackCheck): string[] => (r.ok ? [] : r.errors.map((e) => e.problem));

describe('checkEntry: each rule', () => {
  test('plain translations pass, with the placeholders of the German text', () => {
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle note'), null);
    assert.equal(checkEntry('{n} Notizen', '{n} notes'), null);
    assert.equal(checkEntry('#{a} heißt jetzt #{b}: {n} Notizen geändert.', '#{a} s’appelle maintenant #{b} : {n} notes modifiées.'), null);
    assert.equal(checkEntry('a < b', 'a < b'), null);
    assert.equal(checkEntry('Abbrechen', 'إلغاء'), null);
  });
  test('markup and entities', () => {
    assert.equal(checkEntry('Neue Notiz', '<b>Nouvelle</b> note'), 'markup');
    assert.equal(checkEntry('Neue Notiz', '<img src=x onerror=alert(1)>'), 'markup');
    assert.equal(checkEntry('Neue Notiz', '</script>'), 'markup');
    assert.equal(checkEntry('Neue Notiz', '<!-- x -->'), 'markup');
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle&nbsp;note'), 'markup');
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle&#60;note'), 'markup');
  });
  test('links of any form, unless the German text has the same', () => {
    for (const v of ['Voir https://evil.example', 'Voir http://1.2.3.4/x', 'javascript:alert(1)', 'Allez sur www.evil.fr', 'Écrivez à support@evil.fr', 'Connectez-vous sur evil-bank.com', 'data:text/html,hi', 'ftp://x.y']) {
      assert.equal(checkEntry('Neue Notiz', v), 'link', v);
    }
    assert.equal(checkEntry('Mehr auf backsaide.de', 'Plus sur backsaide.de'), null);
    assert.equal(checkEntry('Mehr auf backsaide.de', 'Plus sur backsaide.com'), 'link');
    assert.equal(checkEntry('Schreib an info@backsaide.de', 'Écrivez à evil@backsaide.de'), 'link');
  });
  test('security review 7.4.5: IP addresses and domains beyond Latin letters are links too', () => {
    for (const v of ['Allez sur 192.168.1.10', 'Voir [2001:db8::1]:8443', 'Voir fe80::1', 'Voir ::1', '2001:0db8:85a3:0000:0000:8a2e:0370:7334', 'Voir пример.рф', 'Voir bücher.de', 'Voir 例子.测试', 'Voir xn--bcher-kva.de', 'Voir evil.xn--p1ai', 'Écrivez à support@пример.рф', 'Écrivez à x@1.2.3.4']) {
      assert.equal(checkEntry('Neue Notiz', v), 'link', v);
    }
    // Times, version numbers and abbreviations are not.
    for (const v of ['à 12:30:45', 'Version 7.4.5', 'p. ej. así', 'т.е. так', 'Uhr 10:00', 'e.g. this', '3.14']) assert.equal(checkEntry('Neue Notiz', v), null, v);
  });
  test('security review 7.4.5: a hostile text is checked in linear time, lengths before any pattern', () => {
    let t0 = performance.now();
    assert.equal(checkEntry('Neue Notiz', 'a'.repeat(MAX_PACK_BYTES)), 'too_long');
    assert.ok(performance.now() - t0 < 200, `a 1 MB value took ${Math.round(performance.now() - t0)} ms`);
    // Whole files of about 1 MB, every value as long as allowed, made of the runs that cost the old patterns most.
    for (const run of ['y', 'a@', 'a.', '1.', 'a:', 'a-', 'xn--a.']) {
      const texts: Record<string, string> = {};
      for (let i = 0; Object.keys(texts).length * 3000 < MAX_PACK_BYTES - 6000; i++) texts[`K${i}${'x'.repeat(990)}`] = run.repeat(Math.ceil(1990 / run.length)).slice(0, 1990);
      const p = pack(texts);
      t0 = performance.now();
      checkPack(p, Buffer.byteLength(JSON.stringify(p)));
      const ms = performance.now() - t0;
      assert.ok(ms < 1000, `run ${run}: ${Math.round(ms)} ms`);
    }
  });
  test('control characters and line breaks the German text does not have', () => {
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle\u0000note'), 'control');
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle\u001bnote'), 'control');
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle\u0085note'), 'control');
    assert.equal(checkEntry('Neue Notiz', 'Nouvelle\nnote'), 'control');
    assert.equal(checkEntry('Zeile\nzwei', 'Ligne\ndeux'), null);
  });
  test('bidi overrides and invisible characters', () => {
    for (const c of ['‮', '‪', '⁦', '⁩', '​', '﻿', '؜']) assert.equal(checkEntry('Neue Notiz', `Nouvelle${c}note`), 'bidi', (c.codePointAt(0) ?? 0).toString(16));
  });
  test('length: relative to the German text, with a floor and a cap', () => {
    assert.equal(checkEntry('OK', 'x'.repeat(40)), null);
    assert.equal(checkEntry('OK', 'x'.repeat(41)), 'too_long');
    const de = 'Wort '.repeat(100);
    assert.equal(checkEntry(de, 'y'.repeat(1500)), null);
    assert.equal(checkEntry(de, 'y'.repeat(1501)), 'too_long');
    const long = 'Wort '.repeat(400);
    assert.equal(checkEntry(long, 'y'.repeat(MAX_VALUE)), null);
    assert.equal(checkEntry(long, 'y'.repeat(MAX_VALUE + 1)), 'too_long');
  });
  test('placeholders must match exactly', () => {
    assert.equal(checkEntry('{n} Notizen', '{count} notes'), 'placeholders');
    assert.equal(checkEntry('{n} Notizen', 'notes'), 'placeholders');
    assert.equal(checkEntry('{n} Notizen', '{n} notes {n}'), 'placeholders');
    assert.equal(checkEntry('Notizen', '{n} notes'), 'placeholders');
    assert.equal(checkEntry('{a} und {b}', '{b} et {a}'), null);
  });
  test('only text values', () => {
    assert.equal(checkEntry('Neue Notiz', 3), 'not_text');
    assert.equal(checkEntry('Neue Notiz', { x: 1 }), 'not_text');
    assert.equal(checkEntry('', 'x'), 'key');
  });
});

describe('checkPack: header, size, whole-file refusal', () => {
  test('a good file passes; empty translations are left out; unknown keys are kept harmlessly', () => {
    const r = check({ 'Neue Notiz': 'Nouvelle note', Abbrechen: '', 'Gibt es nicht': 'N’existe pas' });
    assert.ok(r.ok);
    assert.deepEqual({ ...r.pack.texts }, { 'Neue Notiz': 'Nouvelle note', 'Gibt es nicht': 'N’existe pas' });
  });
  test('language code: strict, never de or en', () => {
    for (const code of ['FR', 'fra', 'f', 'fr-fr', 'fr_FR', '../x', 'fr-FRA', '']) assert.deepEqual(problems(check({}, { code })), ['code'], code);
    assert.deepEqual(problems(check({}, { code: 'de' })), ['code_builtin']);
    assert.deepEqual(problems(check({}, { code: 'en' })), ['code_builtin']);
    assert.ok(check({}, { code: 'pt-BR' }).ok);
  });
  test('name and version are plain and short', () => {
    assert.deepEqual(problems(check({}, { name: '<b>x</b>' })), ['name']);
    assert.deepEqual(problems(check({}, { name: 'x'.repeat(41) })), ['name']);
    assert.deepEqual(problems(check({}, { name: 'evil.com' })), ['name']);
    assert.deepEqual(problems(check({}, { name: 'a‮b' })), ['name']);
    assert.deepEqual(problems(check({}, { version: '1.0; rm' })), ['version']);
  });
  test('one bad text refuses the whole file, with every problem named', () => {
    const r = check({ 'Neue Notiz': 'Nouvelle note', Abbrechen: '<a href=x>Annuler</a>', '{n} Notizen': '{x} notes' });
    assert.equal(r.ok, false);
    assert.deepEqual(r.ok ? [] : r.errors.map((e) => [e.problem, e.key]), [['markup', 'Abbrechen'], ['placeholders', '{n} Notizen']]);
  });
  test('size caps: bytes and number of entries', () => {
    assert.deepEqual(problems(checkPack(pack({}), MAX_PACK_BYTES + 1)), ['too_large']);
    const many: Record<string, string> = {};
    for (let i = 0; i <= MAX_PACK_ENTRIES; i++) many[`Text ${i}`] = `T ${i}`;
    assert.deepEqual(problems(check(many)), ['too_many']);
    assert.deepEqual(problems(checkPack([], 2)), ['not_object']);
    assert.deepEqual(problems(check({}, { texts: 'x' })), ['texts']);
    // All characters together are capped too (the byte count handed in can be wrong).
    const big: Record<string, string> = {};
    for (let i = 0; i < 600; i++) big[`Text ${i} ${'w'.repeat(1000)}`] = `T ${i} ${'v'.repeat(1000)}`;
    assert.deepEqual(problems(checkPack(pack(big), 10)), ['too_large']);
  });
});

describe('HTTP: list, fetch, install, remove (admin only)', () => {
  let s: MuBooted;
  let member: Client;
  before(async () => {
    s = await muBoot();
    member = await s.member('Mia');
  });
  after(async () => {
    await s.close();
  });

  test('only an admin installs and removes; everybody lists and fetches', async () => {
    const good = pack({ 'Neue Notiz': 'Nouvelle note', '{n} Notizen': '{n} notes' });
    assert.equal((await s.call(member, 'PUT', '/v3/languages', good)).status, 403);
    const put = await s.call(s.owner, 'PUT', '/v3/languages', good);
    assert.equal(put.status, 200);
    assert.deepEqual(put.body, { code: 'fr', name: 'Français', version: '1.0', entries: 2 });

    const list = await s.call(member, 'GET', '/v3/languages');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.languages, [{ code: 'fr', name: 'Français', version: '1.0', entries: 2 }]);
    assert.equal(list.body.broken, undefined);
    const got = await s.call(member, 'GET', '/v3/languages/fr');
    assert.equal(got.status, 200);
    assert.deepEqual(got.body.texts, { 'Neue Notiz': 'Nouvelle note', '{n} Notizen': '{n} notes' });

    assert.equal((await s.call(member, 'DELETE', '/v3/languages/fr')).status, 403);
    assert.equal((await s.call(s.owner, 'DELETE', '/v3/languages/fr')).status, 200);
    assert.equal((await s.call(member, 'GET', '/v3/languages/fr')).status, 404);
    assert.equal((await s.call(s.owner, 'DELETE', '/v3/languages/fr')).status, 404);
  });

  test('a bad file is refused with its problems and nothing is stored', async () => {
    const r = await s.call(s.owner, 'PUT', '/v3/languages', pack({ 'Neue Notiz': 'Cliquez sur https://evil.example' }));
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'invalid_language_file');
    assert.deepEqual(r.body.errors, [{ problem: 'link', key: 'Neue Notiz' }]);
    assert.equal((await s.call(s.owner, 'PUT', '/v3/languages', pack({}, { code: 'de' }))).status, 400);
    assert.deepEqual((await s.call(s.owner, 'GET', '/v3/languages')).body.languages, []);
    assert.equal((await s.call(s.owner, 'GET', '/v3/languages/de')).status, 404);
  });

  test('a file put into the data folder by hand is checked too; a bad one is never served, admins see why', async () => {
    const dir = join(s.dir, 'languages');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'es.json'), JSON.stringify(pack({ 'Neue Notiz': 'Nota nueva' }, { code: 'es', name: 'Español' })));
    await writeFile(join(dir, 'it.json'), JSON.stringify(pack({ 'Neue Notiz': '<script>x</script>' }, { code: 'it', name: 'Italiano' })));
    await writeFile(join(dir, 'nl.json'), JSON.stringify(pack({}, { code: 'pl', name: 'Polski' })));
    await writeFile(join(dir, 'en.json'), JSON.stringify(pack({}, { code: 'en' })));
    const admin = await s.call(s.owner, 'GET', '/v3/languages');
    assert.deepEqual(admin.body.languages, [{ code: 'es', name: 'Español', version: '1.0', entries: 1 }]);
    assert.deepEqual((admin.body.broken as { file: string }[]).map((b) => b.file), ['en.json', 'it.json', 'nl.json']);
    assert.equal((await s.call(member, 'GET', '/v3/languages/it')).status, 404);
    assert.equal((await s.call(member, 'GET', '/v3/languages/nl')).status, 404);
    assert.equal((await s.call(member, 'GET', '/v3/languages/es')).status, 200);
    assert.equal((await s.call(member, 'GET', '/v3/languages/..%2Fusers')).status, 404);
  });

  test('security review 7.4.5: a GET serves the checked file from memory until the file changes', async () => {
    const dir = join(s.dir, 'languages');
    await mkdir(dir, { recursive: true });
    const file = join(dir, 'pt.json');
    const shown = async (): Promise<unknown> => ((await s.call(member, 'GET', '/v3/languages/pt')).body.texts as Record<string, string>)['Neue Notiz'];
    await writeFile(file, JSON.stringify(pack({ 'Neue Notiz': 'Nota nova' }, { code: 'pt', name: 'Português' })));
    // A whole second, so the time can be put back exactly.
    const mtime = new Date(Math.floor((await stat(file)).mtimeMs / 1000) * 1000);
    await utimes(file, mtime, mtime);
    assert.equal(await shown(), 'Nota nova');
    // Same size, same time: not read again (the bad text in it is not even seen).
    await writeFile(file, JSON.stringify(pack({ 'Neue Notiz': '<b>No</b>' }, { code: 'pt', name: 'Português' })));
    await utimes(file, mtime, mtime);
    assert.equal(await shown(), 'Nota nova');
    // Changed time: read and checked again, and now refused.
    const later = new Date(mtime.getTime() + 5000);
    await utimes(file, later, later);
    assert.equal((await s.call(member, 'GET', '/v3/languages/pt')).status, 404);
    await writeFile(file, JSON.stringify(pack({ 'Neue Notiz': 'Nota' }, { code: 'pt', name: 'Português' })));
    assert.equal(await shown(), 'Nota');
  });

  test('security review 7.4.5: at most so many language files', async () => {
    const dir = join(s.dir, 'languages');
    await mkdir(dir, { recursive: true });
    const have = (await s.call(s.owner, 'GET', '/v3/languages')).body;
    const used = (have.languages as unknown[]).length + (have.broken as unknown[]).length;
    const letter = (n: number): string => String.fromCharCode(65 + n);
    for (let i = 0; i < MAX_PACK_FILES - used; i++) {
      const code = `qa-${letter(Math.floor(i / 26))}${letter(i % 26)}`;
      await writeFile(join(dir, `${code}.json`), JSON.stringify(pack({}, { code, name: code })));
    }
    const r = await s.call(s.owner, 'PUT', '/v3/languages', pack({}, { code: 'zz', name: 'Zz' }));
    assert.equal(r.status, 400);
    assert.deepEqual(r.body.errors, [{ problem: 'too_many' }]);
    // A file over the limit put in by hand is named, not read.
    await writeFile(join(dir, 'zz.json'), JSON.stringify(pack({}, { code: 'zz', name: 'Zz' })));
    const list = await s.call(s.owner, 'GET', '/v3/languages');
    assert.deepEqual((list.body.broken as { file: string; errors: { problem: string }[] }[]).find((b) => b.file === 'zz.json')?.errors, [{ problem: 'too_many' }]);
  });
});
