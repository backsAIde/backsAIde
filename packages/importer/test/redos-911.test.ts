import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, strFromU8 } from 'fflate';
import { convertExport, type SourceFile } from '../src/index.js';
import { htmlToMarkdown, parseHtml } from '../src/html.js';
import { convertSimplenote, convertStandardNotes, joplinLinks, safeName } from '../src/containers.js';
import { convertLogseq } from '../src/formats.js';
import { readTar } from '../src/tar.js';
import { buildIndexes, rewriteLinks } from '../src/links.js';

// 9.1.1: Sonar S8786 (super-linear regex) in the importer. Worst-case inputs from the review must finish fast,
// and normal inputs must give exactly the output of 9.1.0 (GOLDEN was recorded with the 9.1.0 code).

const LIMIT_MS = 250;
const fast = (label: string, fn: () => unknown): void => {
  const t0 = performance.now();
  fn();
  const ms = performance.now() - t0;
  if (process.env.SHOW_MS_911) console.log(`${label}: ${ms.toFixed(1)} ms`);
  assert.ok(ms < LIMIT_MS, `${label}: ${ms.toFixed(1)} ms`);
};

function tar(entries: { name: string; data: Uint8Array; type?: string }[]): Uint8Array {
  const out: number[] = [];
  for (const e of entries) {
    const head = new Uint8Array(512);
    head.set(strToU8(e.name).slice(0, 100), 0);
    head.set(strToU8(`${e.data.length.toString(8).padStart(11, '0')}\0`), 124);
    head[156] = (e.type ?? '0').charCodeAt(0);
    head.set(strToU8('ustar\0'), 257);
    out.push(...head, ...e.data, ...new Uint8Array((512 - (e.data.length % 512)) % 512));
  }
  out.push(...new Uint8Array(1024));
  return Uint8Array.from(out);
}

const ID = 'c'.repeat(32);
const ctx = buildIndexes(new Map([['Notizen/Notiz.md', 'Notizen/Notiz.md'], ['Andere Seite.md', 'Andere Seite.md']]), new Map([['bilder/bild.png', { hash: 'h1', name: 'bild.png', image: true }], ['doc.pdf', { hash: 'h2', name: 'doc.pdf', image: false }]]));

const HTML = [
  '<h1>Titel</h1><p>Ein <b>fetter</b> und <i>schiefer</i> Text.</p>',
  '<p><b> fett mit Rand </b>x<i>  a  </i>y</p>',
  '<p>a   <br>b  <br>  c</p><p># kein Titel<br>- keine Liste<br>  + auch nicht<br>12. keine Zahl<br>3) nein<br>> kein Zitat</p>',
  '<pre>\ncode  \n  eingerückt \n\n\t </pre>',
  '<pre>a`b``c</pre>',
  '<table><tr><th>A <br> B</th><th>x</th></tr><tr><td><p>eins</p><p>zwei</p></td><td> a \n b | c </td></tr></table>',
  '<p><a href=\'a>b\' title="x>y">Link</a> 1 < 2 <3 <a-b:c x=1>t</a-b:c> <br/> < x></p>',
  '<div>a<i> </i><i> </i>b</div><p><b>x<i> </i></b>y</p>',
  '<ul><li>eins<br>- zwei</li><li> # drei</li></ul><blockquote><p>1. Zitat<br>+ plus</p></blockquote>',
];
const NAMES = ['Hallo. ', 'a. . .', '...x...', 'Titel ', 'a/b:c', '  ', '. .', 'Notiz #1 [x]', 'Ende...  .', `${'x'.repeat(130)}. `];
const LINES = [
  '[[Notiz]] und ![[bild.png|100]] und [[Andere Seite#Kapitel|Alias]] und [[Notiz^block]]',
  '[[ Notiz # x ]] [[fehlt]] [[a[b]] [[#nur anker]]',
  '[Text](Notizen/Notiz.md) ![x](<bilder/bild.png>) [d](doc.pdf "Titel") [d2](doc.pdf  \'T\'  ) [w](https://x.de)',
  '[a[b](doc.pdf) [](doc.pdf) [x](#anker) [y](Notiz.md#Teil "t")',
  '```\n[[Notiz]]\n```\n[[Notiz]]',
];

function snapshot(): unknown {
  const simple = convertSimplenote({ path: 'simple.json', data: new Uint8Array() }, { activeNotes: [{ content: '# Erste  \nText  \n\n \t', creationDate: '2026-01-01T00:00:00Z', tags: ['a'] }, { content: 'Zweite. . ' }] }, false);
  const standard = convertStandardNotes({ path: 'sn.txt', data: new Uint8Array() }, { items: [{ content_type: 'Note', content: { title: 'T. ', text: 'Inhalt \n\n ' } }, { content_type: 'Note', content: { title: '', text: '  ' } }] });
  const files = (e: { files: SourceFile[] }): string[] => e.files.map((x) => `${x.path}\n${strFromU8(x.data)}`);
  const pax = (body: string): string[] => readTar(tar([{ name: 'PaxHeader', data: strToU8(body), type: 'x' }, { name: 'kurz.txt', data: strToU8('x') }])).map((x) => x.path);
  return {
    html: HTML.map((h) => htmlToMarkdown(h)),
    names: NAMES.map((n) => safeName(n)),
    simple: files(simple),
    standard: files(standard),
    logseq: convertLogseq('title:: Hallo Welt\ntags:: a, b\nleer::   \nx:: "q"\n- TODO Aufgabe', new Map(), new Set(), [], 'a.md'),
    pax: [pax('27 path=lang/name/datei.md\n'), pax('20 mtime=1234567890\n30 path=ordner/mit leer/zeichen.md\n'), pax('19 path=ohne-ende'), pax('11 size=12\n')],
    links: LINES.map((l) => {
      const r = rewriteLinks(l, 'Notizen/Start.md', ctx);
      return [r.text, [...r.changes], r.warnings];
    }),
  };
}

// Output of the 9.1.0 code on the examples above (recorded before the fix).
const GOLDEN: unknown = {"html":["# Titel\n\nEin **fetter** und *schiefer* Text.\n","**fett mit Rand** x *a* y\n","a\nb\n c\n\n\\# kein Titel\n\\- keine Liste\n \\+ auch nicht\n\\12. keine Zahl\n\\3) nein\n\\> kein Zitat\n","```\ncode  \n  eingerückt\n```\n","```\na`b``c\n```\n","| A B | x |\n| --- | --- |\n| eins zwei | a b \\| c |\n","[Link](a>b) 1 \\< 2 \\<3 t\n \\< x>\n","a b\n\n**x** y\n","- eins\n  \\- zwei\n- \\# drei\n\n> \\1. Zitat\n> \\+ plus\n"],"names":["Hallo","a","x","Titel","a-b-c","Unbenannt","Unbenannt","Notiz -1 -x-","Ende","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"],"simple":["simple/Erste.md\n---\ncreated: 2026-01-01\ntags: [\"a\"]\n---\n\n# Erste  \nText\n","simple/Zweite.md\nZweite. .\n"],"standard":["sn/T.md\nInhalt\n","sn/Unbenannt.md\n\n"],"logseq":"---\ntitle: Hallo Welt\ntags: \"a, b\"\n---\n\nleer::   \nx:: \"q\"\n- [ ] Aufgabe","pax":[["lang/name/datei.md"],["ordner/mit leer/zeichen.md"],["kurz.txt"],["kurz.txt"]],"links":[["[[Notiz]] und ![bild.png](bsa:h1) und [[Andere Seite#Kapitel|Alias]] und [[Notiz^block]]",["Einbettungen als Anhang verknüpft","Bildgrößen nicht übernommen"],[]],["[[ Notiz # x ]] [[fehlt]] [[a[b]] [[#nur anker]]",[],[]],["[[Notizen/Notiz|Text]] ![x](bsa:h1) [d](bsa:h2) [d2](bsa:h2) [w](https://x.de)",["Verweise zwischen Notizen als [[Link]] geschrieben","Bilder und Dateien als Anhang verknüpft"],[]],["[a[b](bsa:h2) [doc.pdf](bsa:h2) [x](#anker) [[Notizen/Notiz#Teil|y]]",["Bilder und Dateien als Anhang verknüpft","Verweise zwischen Notizen als [[Link]] geschrieben"],[]],["```\n[[Notiz]]\n```\n[[Notiz]]",[],[]]]};

test('9.1.1 ReDoS fixes: normal input gives exactly the 9.1.0 output', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot())), GOLDEN);
});

test('9.1.1 joplinLinks matches the old regex on random input', () => {
  const old = (s: string): string => s.replace(/(!?)\[([^\]]*)\]\(:\/([0-9a-f]{32})\)/g, (_m, b: string, l: string, id: string) => `<${b}|${l}|${id}>`);
  const alphabet = ['[', ']', '!', 'a', ' ', '\n', `(:/${ID})`, `](:/${ID})`, '(:/xyz)'];
  let seed = 911;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let k = 0; k < 5000; k++) {
    let s = '';
    for (let j = rnd(16); j > 0; j--) s += alphabet[rnd(alphabet.length)];
    assert.equal(joplinLinks(s, (_m, b, l, id) => `<${b}|${l}|${id}>`), old(s), JSON.stringify(s));
  }
  assert.equal(joplinLinks(`Text ![bild](:/${ID}) und [datei](:/${ID})`, (m, b, l, id) => `${b}{${l}:${id.slice(0, 2)}:${m.length}}`), 'Text !{bild:cc:43} und {datei:cc:43}');
});

test('9.1.1 ReDoS: HTML worst cases finish fast', () => {
  fast('tag regex, 10 x "<" + 8191 letters', () => parseHtml(`<${'a'.repeat(8191)}`.repeat(10)));
  // 10,000 elements (80k chars): the old code needed ~0.5 s here and grew quadratically (20,000: 2.1 s). The fixed code
  // is linear, but the converter's normal cost per element (~14 µs) would make 20,000 elements a flaky fit for 250 ms.
  const blanks = '<i> </i>'.repeat(10_000);
  fast('<b> wrap with a long inner blank run', () => htmlToMarkdown(`<p><b>a${blanks}b</b></p>`));
  fast('paragraph / +\\n/ on a long blank run', () => htmlToMarkdown(`<p>a${blanks}b</p>`));
  fast('table cell with a long blank run', () => htmlToMarkdown(`<table><tr><td>a${blanks}b</td></tr></table>`));
  fast('line start escape over many empty lines', () => htmlToMarkdown(`<p>a${'<br>'.repeat(20_000)}x</p>`));
  fast('<pre> with 50k blanks', () => htmlToMarkdown(`<pre>a${' '.repeat(50_000)}b</pre>`));
  fast('<pre> with 50k newlines', () => htmlToMarkdown(`<pre>a${'\n'.repeat(50_000)}b</pre>`));
});

test('9.1.1 ReDoS: container, Logseq and TAR worst cases finish fast', () => {
  fast('safeName with a long ". " run', () => safeName(`a${'. '.repeat(25_000)}b`));
  const content = `a${' '.repeat(50_000)}b`;
  fast('Simplenote content', () => convertSimplenote({ path: 's.json', data: new Uint8Array() }, { activeNotes: [{ content }] }, false));
  fast('Standard Notes text', () => convertStandardNotes({ path: 's.txt', data: new Uint8Array() }, { items: [{ content_type: 'Note', content: { title: 't', text: content } }] }));
  fast('Joplin links on 50k "["', () => joplinLinks('['.repeat(50_000), (m) => m));
  // Found in the independent review: many closers without any "[" (was 1.6 s at 1.5 MB with an unbounded indexOf).
  fast('Joplin links on 40k closers without "["', () => joplinLinks(`](:/${'c'.repeat(32)})`.repeat(40_000), (m) => m));
  fast('Logseq property with U+2028', () => convertLogseq(`a::${' '.repeat(50_000)}x\u2028y`, new Map(), new Set(), [], 'a.md'));
  const jex = tar([{ name: `${'b'.repeat(32)}.md`, data: strToU8(`Notiz\n\n${'['.repeat(50_000)}\n\nid: ${'b'.repeat(32)}\nparent_id: \ntype_: 1`) }]);
  fast('JEX note full of "["', () => convertExport([{ path: 'x.jex', data: jex }]));
  for (const body of ['1'.repeat(60_000), '1 path='.repeat(10_000)]) {
    const t = tar([{ name: 'PaxHeader', data: strToU8(body), type: 'x' }, { name: 'a.txt', data: strToU8('x') }]);
    fast(`PAX header ${body.slice(0, 8)}…`, () => readTar(t));
  }
});

test('9.1.1 ReDoS: link rewriting worst cases finish fast (20 lines of 5000 chars)', () => {
  const lines = (line: string): string => Array.from({ length: 20 }, () => line).join('\n');
  const cases: [string, string][] = [
    ['"[[" runs', '[['.repeat(2500)],
    ['"[" runs', '['.repeat(5000)],
    ['"[[a[" runs', '[[a['.repeat(1250)],
    ['"#" + U+2028 in a wiki link', `[[${'#'.repeat(4990)}\u2028]]`],
    ['blank run in a destination', `[a](a${' '.repeat(4990)}a)`],
  ];
  for (const [label, line] of cases) fast(label, () => rewriteLinks(lines(line), 'a.md', ctx));
});
