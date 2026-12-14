import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './dom.js';

before(() => {
  installDom();
  // The test document has no localStorage; a small in-memory one stands in.
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) },
  });
});

const v = (name: string, lang: string, localService = true, def = false) => ({ name, lang, localService, default: def });

test('9.1.8: the chosen voice reads first; an unknown or online choice falls back to the best local voice', async () => {
  const { pickVoice } = await import('../src/app/speech.js');
  const list = [v('Hedda', 'de-DE', true, true), v('Katja Natural', 'de-DE'), v('Google Deutsch', 'de-DE', false), v('Anna', 'de-AT')];
  assert.equal(pickVoice(list, 'de', 'Anna')?.name, 'Anna');
  assert.equal(pickVoice(list, 'de', 'Google Deutsch')?.name, 'Katja Natural', 'online voices never, even when chosen');
  assert.equal(pickVoice(list, 'de', 'gibt es nicht')?.name, 'Katja Natural');
  assert.equal(pickVoice(list, 'de')?.name, 'Katja Natural');
});

test('9.1.8: the voice choice keeps only a plain name; anything else means automatic', async () => {
  const { chooseVoice, chosenVoice } = await import('../src/app/speech.js');
  chooseVoice('de-de-x-deb-local');
  assert.equal(chosenVoice(), 'de-de-x-deb-local');
  chooseVoice('<b>böse</b>');
  assert.equal(chosenVoice(), '', 'a strange name clears the choice');
  localStorage.setItem('bsa.vorlesestimme', 'x"><script>');
  assert.equal(chosenVoice(), '', 'a tampered stored value is ignored');
  chooseVoice('');
  assert.equal(chosenVoice(), '');
});

test('9.1.8 + 9.1.10: the app uses the engine of the phone, lists offline voices and passes the chosen voice', () => {
  const java = (f: string): string => readFileSync(new URL(`../../android/app/src/main/java/de/backsaide/app/${f}`, import.meta.url), 'utf8');
  const sp = java('Speaker.java');
  assert.match(sp, /tts = new TextToSpeech\(c\.getApplicationContext\(\), this\);/, "9.1.10: the engine the person set on the phone");
  assert.match(sp, /isNetworkConnectionRequired\(\) && !online\) continue/);
  const br = java('Bridge.java');
  assert.match(br, /case "voices":/);
  assert.match(br, /Speaker\.voiceNameOk\(str\(m, "voice"\)\)/);
  assert.match(br, /op\.equals\("voices"\)/, 'the voice list waits for the engine off the store queue');
  const page = readFileSync(new URL('../src/app/settings-page.tsx', import.meta.url), 'utf8');
  assert.match(page, /<VoiceSetting \/>/);
});

test('9.1.9: online voices only with the switch; then they come first; the switch is off by default', async () => {
  const { pickVoice, onlineVoices, allowOnlineVoices } = await import('../src/app/speech.js');
  const list = [v('Hedda', 'de-DE', true, true), v('Google Deutsch', 'de-DE', false)];
  assert.equal(pickVoice(list, 'de', '', false)?.name, 'Hedda');
  assert.equal(pickVoice(list, 'de', '', true)?.name, 'Google Deutsch');
  assert.equal(pickVoice(list, 'de', 'Google Deutsch', false)?.name, 'Hedda', 'a chosen online voice needs the switch');
  assert.equal(onlineVoices(), false);
  allowOnlineVoices(true);
  assert.equal(onlineVoices(), true);
  allowOnlineVoices(false);
  assert.equal(onlineVoices(), false);
  const sp = readFileSync(new URL('../../android/app/src/main/java/de/backsaide/app/Speaker.java', import.meta.url), 'utf8');
  assert.match(sp, /isNetworkConnectionRequired\(\) && !online\) continue/);
  const br = readFileSync(new URL('../../android/app/src/main/java/de/backsaide/app/Bridge.java', import.meta.url), 'utf8');
  assert.match(br, /host\.speak\(text, lang, voice, m\.optBoolean\("online", false\)\)/);
  assert.match(br, /host\.voices\(lang, m\.optBoolean\("online", false\)\)/);
});

test('9.1.11: automatic reads with the voice set on the phone; three-letter language codes count', () => {
  const sp = readFileSync(new URL('../../android/app/src/main/java/de/backsaide/app/Speaker.java', import.meta.url), 'utf8');
  assert.match(sp, /if \(v == null\) v = defaultVoice\(lang, online\);\s*if \(v == null\) for \(Voice c : usable\)/);
  assert.match(sp, /static boolean sameLanguage\(java\.util\.Locale l, String lang\)/);
  assert.match(sp, /getISO3Language\(\)/);
});
