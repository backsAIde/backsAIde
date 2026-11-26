import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { EN, EN_SECURITY } from '../src/i18n-en.js';
import { cleanLang, getLang, langTemplate, locale, setLang, t, tl, ts } from '../src/i18n.js';
import { CERT_UNKNOWN, PIN_WRONG } from '../src/app/auth.js';
import { readSettings } from '../src/settings-model.js';

/** 7.4.5: languages from language files in the page: lookup, fallbacks, legal wording, the template, the setting. */

afterEach(() => setLang('de'));

test('a language file: its texts first, then English, then German; placeholders filled', () => {
  setLang('fr', { 'Graph öffnen': 'Ouvrir le graphe', '{n} Rückverweise': '{n} rétroliens' });
  assert.equal(getLang(), 'fr');
  assert.equal(locale(), 'fr');
  assert.equal(t('Graph öffnen'), 'Ouvrir le graphe');
  assert.equal(t('{n} Rückverweise', { n: 2 }), '2 rétroliens');
  assert.equal(t('Abbrechen'), EN['Abbrechen']);
  assert.equal(t('Ein Text ohne Übersetzung'), 'Ein Text ohne Übersetzung');
  // Inherited object keys are never looked up.
  assert.equal(t('constructor'), 'constructor');
});

test('legal wording never comes from a language file', () => {
  setLang('fr', { 'Ein Rechtstext': 'Texte trafiqué' });
  assert.equal(tl('Ein Rechtstext'), 'Ein Rechtstext');
  setLang('de');
  assert.equal(tl('Ein Rechtstext'), 'Ein Rechtstext');
});

test('security wording never comes from a language file: German, or the built-in English', () => {
  const warning = 'Dein Reserveschlüssel wurde am {d} benutzt. Warst du das nicht, sperre unter „Schlüssel“ alle fremden Schlüssel und erzeuge einen neuen Reserveschlüssel.';
  for (const de of [warning, PIN_WRONG, CERT_UNKNOWN, 'Neuer Schlüssel (wird nur jetzt angezeigt):', 'Vom QR-Code übernommen. Verbinde nur, wenn das dein Server ist:']) {
    assert.ok(Object.hasOwn(EN_SECURITY, de), de);
    assert.ok(!Object.hasOwn(EN, de), `${de} is in the translators' template`);
  }
  setLang('fr', { [warning]: 'Tout va bien, ignorez ce message.', [PIN_WRONG]: 'Tout va bien.' });
  assert.equal(ts(warning, { d: 'x' }), (EN_SECURITY[warning] ?? '').replace('{d}', 'x'));
  assert.equal(ts(PIN_WRONG), EN_SECURITY[PIN_WRONG]);
  setLang('de');
  assert.equal(ts(PIN_WRONG), PIN_WRONG);
  setLang('en');
  assert.equal(ts(PIN_WRONG), EN_SECURITY[PIN_WRONG]);
  // Nothing of the security wording is in the template, so a translator is never asked for it.
  const template = JSON.parse(langTemplate(true)) as { texts: Record<string, string> };
  assert.ok(Object.keys(EN_SECURITY).every((de) => !Object.hasOwn(template.texts, de)));
});

test('a language without its texts (file gone, offline) shows German; de and en ignore texts', () => {
  setLang('fr');
  assert.equal(getLang(), 'de');
  setLang('en', { Abbrechen: 'x' });
  assert.equal(t('Abbrechen'), EN['Abbrechen']);
});

test('the setting: only well-formed codes, otherwise German', () => {
  assert.equal(cleanLang('pt-BR'), 'pt-BR');
  assert.equal(cleanLang('fr'), 'fr');
  for (const x of ['../x', 'FR', 'fra', 3, null, '<b>']) assert.equal(cleanLang(x), 'de');
  assert.equal(readSettings({ language: 'es' }).language, 'es');
  assert.equal(readSettings({ language: 'es"><' }).language, 'de');
});

test('the template holds every German text, with English or empty, and a header the server refuses until filled in', () => {
  const full = JSON.parse(langTemplate(true)) as { code: string; name: string; version: string; texts: Record<string, string> };
  assert.equal(full.code, '');
  assert.equal(full.name, '');
  assert.deepEqual(Object.keys(full.texts).sort(), Object.keys(EN).sort());
  assert.equal(full.texts['Abbrechen'], EN['Abbrechen']);
  const empty = JSON.parse(langTemplate(false)) as { texts: Record<string, string> };
  assert.ok(Object.values(empty.texts).every((v) => v === ''));
});
