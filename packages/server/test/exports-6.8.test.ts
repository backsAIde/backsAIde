import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { EMPTY_PINNWAND, emptyAnsicht } from '@backsaide/core';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';
import { EXPORT_LIMITS } from '../src/umzug/stream.js';
import { PathSet, linkTarget, relativePath, safePath, safeSegment } from '../src/umzug/paths.js';
import { logseqFileName, logseqJournalTitle, toLogseqOutline } from '../src/umzug/targets.js';
import { parseXml, elements, textOf, type XmlNode } from '../../core/test/support/xmltree.js';

/**
 * Exports and "Umzug" on the server (6.8): every target's package structure after its documentation, folder exports,
 * the Ansicht formats of POST /base, limits, and the rights: a member who may not read a folder, a single note or an
 * attachment gets none of it in any export, and a link to a hidden note comes out exactly like a link to a missing one.
 */

let b: MuBooted;
let bea: Client;
let v = '';
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');
// A real 1×1 PNG (the export reads the type from the bytes), with a marker after the end chunk.
const png = (marker: string): Uint8Array => new Uint8Array([...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), ...Buffer.from(marker)]);
const FOTO = png('OFFENESBILD');
const SECRET_PIC = png('GEHEIMBILD');
const FOLDER_PIC = png('ORDNERBILD');

const BOARD = JSON.stringify({ format: 'backsaide-pinnwand', version: 1, karten: [{ id: 'k1', art: 'text', text: 'Idee', x: 0, y: 0, breite: 200, hoehe: 80 }, { id: 'k2', art: 'datei', datei: 'Projekt/Start.md', x: 300, y: 0, breite: 200, hoehe: 80 }], verbindungen: [{ id: 'e1', von: 'k1', nach: 'k2' }] });
const VIEW = JSON.stringify({ format: 'backsaide-ansicht', version: 1, ansichten: [{ art: 'tabelle', name: 'Alle', spalten: ['file.name', 'status'] }] });

const NOTES: Record<string, string> = {
  'Projekt/Start.md': `---\nstatus: offen\ntags: [projekt, umzug]\naliases: [Anfang]\n---\n# Start\n\nSiehe [[2026-11-19]] und [[Projekt/Zweiter|den zweiten]].\nA [[Lohn]]\nA [[Fehlt]]\nB ![[Lohn]]\nB ![[Fehlt]]\n\n![Foto](bsa:${sha(FOTO)})\n\n![[foto.png]]\n\n- [ ] offen\n- [x] erledigt\n  - tiefer\n\n\`[[Lohn]] im Code\`\n`,
  'Projekt/Zweiter.md': 'Zweite Notiz mit #tag und [[Start]].\n',
  '2026-11-19.md': '- Tagesnotiz\n',
  'Brett.pinnwand': BOARD,
  'Alle.ansicht': VIEW,
  'Daten.base': 'views:\n  - type: table\n    name: Daten\n    order: [file.name, status]\n',
  'Geheim/Lohn.md': `---\nstatus: STRENG-GEHEIM\n---\nSTRENG-GEHEIM Gehalt ![[geheimfoto.png]] ![x](bsa:${sha(SECRET_PIC)})\n`,
  'Geheim/Brett.pinnwand': BOARD.replace('Idee', 'STRENG-GEHEIM'),
  'Einzeln.md': 'STRENG-GEHEIM einzeln\n',
};

before(async () => {
  b = await muBoot();
  bea = await b.member('Bea');
  v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, bea.userId, 'editor');
  for (const [name, data, folder] of [['foto.png', FOTO, 'Projekt'], ['geheimfoto.png', SECRET_PIC, ''], ['ordner.png', FOLDER_PIC, 'Geheim']] as const) {
    const r = await b.raw(b.owner, 'PUT', `/v3/vaults/${v}/files/${sha(data)}?folder=${encodeURIComponent(folder)}`, data, { 'x-file-name': encodeURIComponent(name) });
    assert.equal(r.status, 200, name);
  }
  for (const [p, c] of Object.entries(NOTES)) assert.ok((await b.service.notes.write(null, v, p, c, null)).ok, p);
  await b.service.vaults.setRule(v, bea.userId, { folder: 'Geheim' }, 'none');
  await b.service.vaults.setRule(v, bea.userId, { noteId: b.service.vaults.store(v).get('Einzeln.md')?.id ?? '' }, 'none');
});
after(async () => {
  await b.close();
});

type Pack = Map<string, Uint8Array>;
const TARGETS = ['markdown', 'obsidian', 'logseq', 'notion', 'joplin'] as const;

async function pack(c: Client, q: string): Promise<{ status: number; files: Pack; head: Headers; raw: Uint8Array }> {
  const r = await b.raw(c, 'GET', `/v3/vaults/${v}/export${q}`);
  if (r.status !== 200 || /enex/.test(r.headers.get('content-type') ?? '')) return { status: r.status, files: new Map(), head: r.headers, raw: r.bytes };
  return { status: r.status, files: new Map(Object.entries(unzipSync(r.bytes))), head: r.headers, raw: r.bytes };
}
const text = (p: Pack, name: string): string => {
  const f = p.get(name);
  assert.ok(f, `missing ${name}; have ${[...p.keys()].join(', ')}`);
  return strFromU8(f);
};
const everything = (p: Pack): string => [...p.entries()].map(([k, d]) => `${k}\n${Buffer.from(d).toString('latin1')}`).join('\n');

function noLeak(all: string, label: string): void {
  for (const secret of ['STRENG-GEHEIM', 'GEHEIMBILD', 'ORDNERBILD', 'geheimfoto', 'ordner.png', 'Einzeln', 'Lohn.md', 'Geheim/']) assert.ok(!all.includes(secret), `${label}: ${secret} leaked`);
}

/** The lines naming the hidden note and the missing one must be the same once the names are swapped. */
function sameAsMissing(t: string, label: string): void {
  const lines = t.split('\n');
  for (const prefix of ['A ', 'B ']) {
    const hidden = lines.find((l) => l.includes(`${prefix}`) && /Lohn/.test(l) && !/Code/.test(l));
    const missing = lines.find((l) => l.includes(`${prefix}`) && /Fehlt/.test(l));
    assert.ok(hidden && missing, `${label}: lines ${prefix}`);
    assert.equal(hidden.replace(/Lohn/g, 'X'), missing.replace(/Fehlt/g, 'X'), `${label}: ${prefix}hidden like missing`);
  }
}

test('markdown: the vault as notes in their folders, own formats kept, attachments, links to attachments relative', async () => {
  const p = await pack(b.owner, '');
  assert.equal(p.status, 200);
  assert.match(p.head.get('content-disposition') ?? '', /filename\*=UTF-8''backsAIde-Export-Team-\d{4}-\d{2}-\d{2}\.zip/);
  for (const n of ['LIES-MICH.txt', 'Projekt/Start.md', 'Brett.pinnwand', 'Alle.ansicht', 'Daten.base', 'Anhänge/foto.png', 'Geheim/Lohn.md']) assert.ok(p.files.has(n), n);
  assert.match(text(p.files, 'Projekt/Start.md'), /!\[Foto\]\(\.\.\/Anh%C3%A4nge\/foto\.png\)/);
  assert.equal(text(p.files, 'Brett.pinnwand'), BOARD);
});

test('obsidian: .pinnwand becomes JSON Canvas, .ansicht becomes .base, links follow, attachments by name', async () => {
  const p = await pack(b.owner, '?target=obsidian');
  assert.equal(p.status, 200);
  for (const n of ['Brett.canvas', 'Alle.base', 'Daten.base', 'Projekt/Start.md', 'Anhänge/foto.png']) assert.ok(p.files.has(n), n);
  assert.ok(!p.files.has('Brett.pinnwand') && !p.files.has('Alle.ansicht'));
  const canvas = JSON.parse(text(p.files, 'Brett.canvas')) as { nodes: { type: string; file?: string; text?: string }[]; edges: { fromNode: string; toNode: string }[] };
  assert.deepEqual(canvas.nodes.map((n) => n.type), ['text', 'file']);
  assert.equal(canvas.nodes[1]?.file, 'Projekt/Start.md');
  assert.equal(canvas.edges[0]?.toNode, 'k2');
  assert.match(text(p.files, 'Alle.base'), /^views:\n {2}- type: "table"\n {4}name: "Alle"/);
  assert.match(text(p.files, 'Projekt/Start.md'), /!\[\[foto\.png\]\]/);
});

test('logseq: pages and journals, properties in the first block, bullets, assets, journal links by title', async () => {
  const p = await pack(b.owner, '?target=logseq');
  assert.equal(p.status, 200);
  assert.ok(p.files.has('journals/2026_11_19.md'));
  assert.ok(p.files.has('pages/Start.md') && p.files.has('pages/Zweiter.md') && p.files.has('assets/foto.png'));
  assert.ok(p.files.has('pages/Brett (Pinnwand).md') && p.files.has('pages/Geheim___Brett (Pinnwand).md'), [...p.files.keys()].join());
  const start = text(p.files, 'pages/Start.md');
  const [props, ...rest] = start.split('\n\n');
  assert.equal(props, 'status:: offen\ntags:: projekt, umzug\nalias:: Anfang');
  const body = rest.join('\n\n');
  assert.ok(body.split('\n').every((l) => l === '' || /^\t*- |^\t* {2}/.test(l)), body);
  assert.match(body, /\[\[Nov 19th, 2026\]\]/);
  assert.match(body, /\[\[Zweiter\]\]/);
  assert.match(body, /!\[Foto\]\(\.\.\/assets\/foto\.png\)/);
  assert.match(body, /\t- tiefer/);
  assert.match(text(p.files, 'journals/2026_11_19.md'), /^- Tagesnotiz/);
});

test('notion: Markdown pages with relative links, views as CSV with the person\'s rows, attachments beside', async () => {
  const p = await pack(b.owner, '?target=notion');
  assert.equal(p.status, 200);
  assert.ok(p.files.has('Alle.csv') && p.files.has('Daten.csv') && p.files.has('Brett (Pinnwand).md'));
  const start = text(p.files, 'Projekt/Start.md');
  assert.match(start, /\[den zweiten\]\(Zweiter\.md\)/);
  assert.match(start, /\[2026-11-19\]\(\.\.\/2026-11-19\.md\)/);
  assert.match(start, /- \*\*status:\*\* offen/);
  assert.match(text(p.files, 'Alle.csv'), /^file name,status\r\n/);
  assert.match(text(p.files, 'Alle.csv'), /Lohn.md,STRENG-GEHEIM/, 'the owner sees the hidden row');
});

test('joplin: front matter with the documented fields, folders kept, relative links', async () => {
  const p = await pack(b.owner, '?target=joplin');
  assert.equal(p.status, 200);
  const start = text(p.files, 'Projekt/Start.md');
  assert.match(start, /^---\ntitle: "Start"\ncreated: \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z\nupdated: \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z\ntags:\n {2}- "projekt"\n {2}- "umzug"\n---\n\n/);
  assert.match(start, /\[den zweiten\]\(Zweiter\.md\)/);
  assert.ok(p.files.has('Alle (Ansicht).md'));
});

/** Checks an ENEX document against the content models of evernote-export3.dtd (element order and required parts). */
function checkEnex(root: XmlNode): XmlNode[] {
  assert.equal(root.name, 'en-export');
  const notes = root.children.filter((c): c is XmlNode => typeof c !== 'string');
  const order = ['title', 'content', 'created', 'updated', 'tag', 'note-attributes', 'resource'];
  for (const n of notes) {
    assert.equal(n.name, 'note');
    const kids = n.children.filter((c): c is XmlNode => typeof c !== 'string').map((c) => c.name);
    assert.equal(kids[0], 'title');
    assert.equal(kids[1], 'content');
    let at = 0;
    for (const k of kids) {
      const i = order.indexOf(k);
      assert.ok(i >= at, `order in note: ${kids.join(',')}`);
      at = i === 4 || i === 6 ? i : i + 1;
    }
    for (const c of n.children) {
      if (typeof c === 'string') continue;
      if (c.name === 'created' || c.name === 'updated') assert.match(textOf(c), /^\d{8}T\d{6}Z$/);
      if (c.name === 'title') assert.ok(textOf(c).length >= 1 && textOf(c).length <= 255 && textOf(c) === textOf(c).trim());
      if (c.name === 'tag') assert.ok(!textOf(c).includes(',') && textOf(c).length <= 100);
      if (c.name === 'resource') {
        const rk = c.children.filter((x): x is XmlNode => typeof x !== 'string').map((x) => x.name);
        assert.deepEqual(rk.slice(0, 2), ['data', 'mime']);
        assert.equal((c.children.find((x) => typeof x !== 'string' && x.name === 'data') as XmlNode).attrs.encoding, 'base64');
      }
    }
  }
  return notes;
}

test('enex: valid against the content models of the ENEX DTD, ENML inside, resources with MD5 hashes the content names', async () => {
  const r = await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?target=enex&folder=Projekt`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /application\/enex\+xml/);
  const xml = strFromU8(r.bytes);
  const { root, doctype } = parseXml(xml);
  assert.match(doctype ?? '', /evernote-export3\.dtd/);
  const notes = checkEnex(root);
  assert.deepEqual(notes.map((n) => textOf(n.children.find((c) => typeof c !== 'string' && c.name === 'title') as XmlNode)).sort(), ['Start', 'Zweiter']);
  const start = notes.find((n) => xml.includes('<title>Start</title>') && n.children.some((c) => typeof c !== 'string' && c.name === 'title' && textOf(c) === 'Start')) as XmlNode;
  const res = elements(start).filter((e) => e.name === 'resource');
  assert.equal(res.length, 1, 'foto.png once (by hash and by name)');
  const data = Buffer.from(textOf(elements(res[0] as XmlNode).find((e) => e.name === 'data') as XmlNode).replace(/\s+/g, ''), 'base64');
  assert.deepEqual(new Uint8Array(data), FOTO);
  const md5 = createHash('md5').update(data).digest('hex');
  const content = textOf(start.children.find((c) => typeof c !== 'string' && c.name === 'content') as XmlNode);
  const enml = parseXml(content);
  assert.equal(enml.root.name, 'en-note');
  assert.ok(elements(enml.root).some((e) => e.name === 'en-media' && e.attrs.hash === md5 && e.attrs.type === 'image/png'));
  assert.deepEqual(elements(start).filter((e) => e.name === 'tag').map(textOf), ['projekt', 'umzug']);
});

test('rights: a member gets nothing hidden from any export path, and hidden links look like missing ones', async () => {
  for (const t of [...TARGETS]) {
    for (const q of [`?target=${t}`, `?target=${t}&folder=Projekt`]) {
      const p = await pack(bea, q);
      assert.equal(p.status, 200, `${t} ${q}`);
      noLeak(everything(p.files), `${t} ${q}`);
      const startName = [...p.files.keys()].find((k) => /Start\.md$/.test(k)) as string;
      sameAsMissing(text(p.files, startName), `${t} ${q}`);
    }
    // The app's JSON form carries the same file.
    const j = await b.raw(bea, 'GET', `/v3/vaults/${v}/export?target=${t}&as=json`);
    assert.equal(j.status, 200);
    const body = JSON.parse(strFromU8(j.bytes)) as { name: string; mime: string; data: string };
    assert.equal(body.mime, 'application/zip');
    noLeak(everything(new Map(Object.entries(unzipSync(new Uint8Array(Buffer.from(body.data, 'base64')))))), `${t} json`);
  }
  const e = await b.raw(bea, 'GET', `/v3/vaults/${v}/export?target=enex`);
  assert.equal(e.status, 200);
  const xml = strFromU8(e.bytes);
  noLeak(xml, 'enex');
  checkEnex(parseXml(xml).root);
  // Views come out with the member's rows only.
  const notion = await pack(bea, '?target=notion');
  assert.ok(!text(notion.files, 'Alle.csv').includes('Lohn'));
  // The owner's export does hold them (the test would pass on an empty export otherwise).
  const own = everything((await pack(b.owner, '?target=obsidian')).files);
  for (const s of ['STRENG-GEHEIM', 'GEHEIMBILD', 'ORDNERBILD', 'Einzeln']) assert.ok(own.includes(s), s);
});

test('rights: a hidden folder answers like a missing one; Claude keys, strangers and bad input are refused', async () => {
  const hidden = await b.raw(bea, 'GET', `/v3/vaults/${v}/export?folder=Geheim`);
  const missing = await b.raw(bea, 'GET', `/v3/vaults/${v}/export?folder=Gibtsnicht`);
  assert.equal(hidden.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(hidden.bytes, missing.bytes);
  assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?folder=Geheim`)).status, 200);
  assert.equal((await b.raw(null, 'GET', `/v3/vaults/${v}/export`)).status, 401);
  const claude = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Claude', mcp: true });
  const cl: Client = { token: claude.body.token as string, device: 'c'.repeat(32), userId: b.owner.userId };
  assert.equal((await b.raw(cl, 'GET', `/v3/vaults/${v}/export?target=obsidian`)).status, 403);
  assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?target=word`)).status, 400);
  for (const f of ['..', 'a/../b', 'a//b', './a']) assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?folder=${encodeURIComponent(f)}`)).status, 400, f);
  // A vault the person is no member of does not exist for them.
  const other = (await b.service.vaults.create('Privat', 'shared', b.owner.userId)).id;
  assert.equal((await b.raw(bea, 'GET', `/v3/vaults/${other}/export`)).status, 404);
  // GET changes nothing: no write route answers to it.
  assert.equal((await b.raw(b.owner, 'POST', `/v3/vaults/${v}/export`)).status, 404);
});

test('limits: busy, too large, too large for the app, and the deadline cuts the stream', async () => {
  const keep = { ...EXPORT_LIMITS };
  try {
    EXPORT_LIMITS.total = 0;
    assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export`)).status, 429);
    EXPORT_LIMITS.total = keep.total;
    EXPORT_LIMITS.bytes = 10;
    assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export`)).status, 507);
    EXPORT_LIMITS.bytes = keep.bytes;
    EXPORT_LIMITS.appBytes = 100;
    assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?as=json`)).status, 413);
    EXPORT_LIMITS.appBytes = keep.appBytes;
    EXPORT_LIMITS.maxMs = -1;
    await assert.rejects(async () => {
      const r = await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export`);
      unzipSync(r.bytes);
    });
    EXPORT_LIMITS.maxMs = keep.maxMs;
    // After all that, nothing is left counted as running.
    assert.equal((await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export`)).status, 200);
  } finally {
    Object.assign(EXPORT_LIMITS, keep);
  }
});

test('Ansicht formats over POST /base: HTML, JSON rows, XLSX, all with the member\'s rows only and no formula', async () => {
  const src = 'views:\n  - type: table\n    name: Alle\n    order: [file.name, status]\n';
  for (const [c, sees] of [[b.owner, true], [bea, false]] as const) {
    const html = await b.raw(c, 'POST', `/v3/vaults/${v}/base`, new TextEncoder().encode(JSON.stringify({ source: src, format: 'html', title: 'Liste <b>' })), { 'content-type': 'application/json' });
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type') ?? '', /^text\/plain/);
    const h = strFromU8(html.bytes);
    assert.ok(h.includes('Liste &lt;b&gt;'));
    assert.equal(h.includes('STRENG-GEHEIM'), sees);
    const rows = await b.call(c, 'POST', `/v3/vaults/${v}/base`, { source: src, format: 'rows' });
    assert.equal(rows.status, 200);
    assert.equal(JSON.stringify(rows.body).includes('STRENG-GEHEIM'), sees);
    const x = await b.call(c, 'POST', `/v3/vaults/${v}/base`, { source: src, format: 'xlsx', maxRows: 5000 });
    assert.equal(x.status, 200);
    const book = unzipSync(new Uint8Array(Buffer.from(x.body.data as string, 'base64')));
    const sheet = strFromU8(book['xl/worksheets/sheet1.xml']!);
    assert.equal(sheet.includes('STRENG-GEHEIM'), sees);
    assert.ok(!/<f[ >]/.test(sheet));
  }
  // Formula-like cell text gets the quote prefix (CSV: apostrophe, XLSX: style) and is never a formula.
  assert.ok((await b.service.notes.write(null, v, 'Formel.md', '---\nstatus: "=HYPERLINK(\\"http://example.org\\")"\n---\n', null)).ok);
  const csv = await b.raw(b.owner, 'POST', `/v3/vaults/${v}/base`, new TextEncoder().encode(JSON.stringify({ source: src, format: 'csv' })), { 'content-type': 'application/json' });
  assert.match(strFromU8(csv.bytes), /'=HYPERLINK/);
  const x = await b.call(b.owner, 'POST', `/v3/vaults/${v}/base`, { source: src, format: 'xlsx' });
  const sheet = strFromU8(unzipSync(new Uint8Array(Buffer.from(x.body.data as string, 'base64')))['xl/worksheets/sheet1.xml']!);
  assert.match(sheet, /s="2"><is><t xml:space="preserve">=HYPERLINK/);
});

test('file names: safe parts, Windows device names, no traversal, unique without case, relative links', () => {
  assert.equal(safeSegment('CON'), '_CON');
  assert.equal(safeSegment('nul.md'), '_nul.md');
  assert.equal(safeSegment('com1.txt'), '_com1.txt');
  assert.equal(safeSegment('..'), '_');
  assert.equal(safeSegment(' .x. '), 'x');
  assert.equal(safeSegment('a<b>c:"d|e?f*'), 'a_b_c_d_e_f_');
  assert.equal(safeSegment('x'.repeat(300) + '.md').length, 120);
  assert.equal(safePath('../../etc/passwd'), '_/_/etc/passwd');
  assert.equal(safePath('a\\..\\b'), 'a/_/b');
  const s = new PathSet(['LIES-MICH.txt']);
  assert.equal(s.claim('lies-mich.txt'), 'lies-mich (2).txt');
  assert.equal(s.claim('A/b.md'), 'A/b.md');
  assert.equal(s.claim('a/B.md'), 'a/B (2).md');
  assert.equal(relativePath('Projekt/Start.md', 'Anhänge/a b.png'), '../Anhänge/a b.png');
  assert.equal(linkTarget('../Anhänge/a b.png'), '../Anh%C3%A4nge/a%20b.png');
  assert.equal(logseqFileName('A/B: c?'), 'A___B%3A c%3F.md');
  assert.equal(logseqJournalTitle('2026', '11', '01'), 'Nov 1st, 2026');
  assert.equal(logseqJournalTitle('2026', '11', '12'), 'Nov 12th, 2026');
  assert.equal(logseqJournalTitle('2026', '11', '23'), 'Nov 23rd, 2026');
  assert.equal(toLogseqOutline('# H\n\nText\nzwei\n\n- a\n  - b\n\n```\ncode\n```'), '- # H\n- Text\n  zwei\n- a\n\t- b\n- ```\n  code\n  ```');
});

test('empty notes and own formats survive every target', async () => {
  assert.ok((await b.service.notes.write(null, v, 'Leer/Leer.md', '', null)).ok);
  assert.ok((await b.service.notes.write(null, v, 'Leer/Brett.pinnwand', EMPTY_PINNWAND, null)).ok);
  assert.ok((await b.service.notes.write(null, v, 'Leer/Sicht.ansicht', emptyAnsicht('Sicht'), null)).ok);
  for (const t of [...TARGETS, 'enex']) {
    const r = await b.raw(b.owner, 'GET', `/v3/vaults/${v}/export?target=${t}&folder=Leer`);
    assert.equal(r.status, 200, t);
    if (t === 'enex') checkEnex(parseXml(strFromU8(r.bytes)).root);
    else assert.ok(Object.keys(unzipSync(r.bytes)).length >= 4, t);
  }
});
