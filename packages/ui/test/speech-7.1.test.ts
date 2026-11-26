import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickVoice, speakableText, speechChunks } from '../src/app/speech.js';

/**
 * 7.1: reading aloud. The note becomes plain sentences; only voices on the device are used (online voices would send
 * the text to Google or Microsoft).
 */

test('speakable text: properties, marks, links, addresses and code are not read', () => {
  const md = [
    '---',
    'tags: [geheim]',
    'title: X',
    '---',
    '# Überschrift',
    '',
    'Das ist **fett**, *kursiv*, ==markiert== und ~~weg~~ mit `code`.',
    'Siehe [[Plan|den Plan]], [[Ordner/Ziel.md]], [[#Abschnitt]] und [Seite](https://example.com/x?a=1).',
    'Adresse https://example.com/lang/pfad bleibt kurz. Datei snake_case_name bleibt.',
    '![[Bild.png]]',
    '> [!note] Hinweis',
    '> Zitat',
    '- [ ] Aufgabe',
    '1. Erster',
    '',
    '| A | B |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '```js',
    'const geheim = 1;',
    '```',
    '#tag am Ende %%Kommentar%% <span>html</span>',
  ].join('\n');
  const s = speakableText(md);
  for (const bad of ['tags', 'geheim', '**', '==', '[[', ']]', 'https', '`', '![', '|', '- [ ]', 'const', 'Kommentar', '<span>', '#']) assert.ok(!s.includes(bad), `${bad} in: ${s}`);
  for (const good of ['Überschrift.', 'Das ist fett, kursiv, markiert und weg mit code.', 'den Plan', 'Ordner/Ziel', 'Abschnitt', 'Seite', 'Link bleibt kurz', 'snake_case_name', 'Hinweis', 'Zitat', 'Aufgabe', 'Erster', 'A, B.', '1, 2.', 'Codeblock.', 'tag am Ende', 'html']) assert.ok(s.includes(good), `${good} missing in: ${s}`);
});

test('speakable text: an open code block at the end and an empty note', () => {
  assert.equal(speakableText('Text\n```\nnie zu'), 'Text\nCodeblock.');
  assert.equal(speakableText('---\na: 1\n---\n'), '');
  assert.equal(speakableText('Zeile\r\nzwei'), 'Zeile\nzwei');
});

test('chunks: paragraphs apart, long ones cut after a sentence or a word, nothing lost', () => {
  assert.deepEqual(speechChunks('Eins.\n\nZwei.'), ['Eins.', 'Zwei.']);
  const long = Array.from({ length: 60 }, (_, i) => `Satz Nummer ${i} ist hier.`).join(' ');
  const parts = speechChunks(long, 200);
  assert.ok(parts.every((p) => p.length <= 200 && p.endsWith('.')), parts.join('|'));
  assert.equal(parts.join(' '), long);
  const words = 'wort '.repeat(100).trim();
  assert.equal(speechChunks(words, 50).join(' '), words);
  assert.ok(speechChunks('x'.repeat(130), 50).every((p) => p.length <= 50));
});

test('voice: only local voices, German first, natural and default preferred, none without a local German one', () => {
  const v = (name: string, lang: string, localService: boolean, def = false) => ({ name, lang, localService, default: def });
  const voices = [v('Google Deutsch', 'de-DE', false), v('Microsoft Seraphina Online (Natural)', 'de-DE', false), v('Microsoft Hedda', 'de-DE', true), v('Microsoft Katja Natural', 'de-DE', true), v('Microsoft Zira', 'en-US', true, true)];
  assert.equal(pickVoice(voices)?.name, 'Microsoft Katja Natural');
  assert.equal(pickVoice([v('Microsoft Hedda', 'de_DE', true), v('Stefan', 'de-AT', true, true)])?.name, 'Stefan');
  assert.equal(pickVoice([v('Google Deutsch', 'de-DE', false), v('Zira', 'en-US', true)]), null);
  assert.equal(pickVoice([]), null);
});

test('speakable text stays fast on crafted notes (review 7.1, finding 1)', () => {
  const crafted = {
    emptyLines: '\n'.repeat(1_000_000),
    spaceLines: ' \n'.repeat(500_000),
    spaces: ' '.repeat(1_000_000),
    brackets: '['.repeat(1_000_000),
    wikiOpen: '[['.repeat(500_000),
    angles: '<'.repeat(1_000_000),
    comments: '<!--'.repeat(250_000),
    stars: '*x '.repeat(330_000),
    unders: '_x '.repeat(330_000),
    dollars: '$$x'.repeat(330_000),
    hashes: `# ${'# '.repeat(500_000)}x`,
    pipes: `|${' -|'.repeat(300_000)}`,
    dashes: `${'- '.repeat(500_000)}x`,
  };
  for (const [name, text] of Object.entries(crafted)) {
    const t0 = performance.now();
    speakableText(text);
    const ms = performance.now() - t0;
    assert.ok(ms < 1500, `${name}: ${Math.round(ms)} ms`);
  }
});
