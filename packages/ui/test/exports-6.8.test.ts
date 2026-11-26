import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { LinkResolver } from '@backsaide/core';
import { installDom, tick } from './dom.js';

/**
 * Exports in the page (6.8): note formats (Markdown, text, HTML, DOCX) from what the person sees, hidden like missing,
 * pictures only from readable attachments; the app path through the bridge (`saveFile`, `request` with `as=json`);
 * the export dialog and the Umzug section. The page is the Android app here (a fake bridge answers like the Java side).
 */

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const H_OK = 'a'.repeat(64);
const H_HIDDEN = 'b'.repeat(64);

interface Saved { name: string; mime: string; bytes: Buffer }
const saved: Saved[] = [];
const requests: string[] = [];
let answer: (path: string) => { status: number; body: string } = () => ({ status: 404, body: '{}' });

before(() => {
  installDom();
  const w = window as unknown as Record<string, unknown>;
  const bridge = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(msg: string) {
      const m = JSON.parse(msg) as Record<string, unknown>;
      let reply: Record<string, unknown> = {};
      if (m.op === 'saveFile') {
        saved.push({ name: String(m.name), mime: String(m.mime), bytes: Buffer.from(String(m.data), 'base64') });
        reply = { status: 200 };
      } else if (m.op === 'request') {
        requests.push(String(m.path));
        reply = answer(String(m.path));
      }
      setTimeout(() => bridge.onmessage?.({ data: JSON.stringify({ ...reply, id: m.id }) }), 0);
    },
  };
  w.bsaBridge = bridge;
  (globalThis as Record<string, unknown>).window = w;
  // Attachments: only the readable one answers (the server gives 404 for hidden ones).
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith(`/files/${H_OK}`)) return new Response(PNG, { status: 200 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
});

/** A workspace with only the notes the person may read (as the page holds it). */
function fakeWs(notes: Record<string, string>) {
  const map = new Map(Object.entries(notes).map(([path, content]) => [path, { path, content, id: '1'.repeat(16), rev: 1, write: true }]));
  const resolver = new LinkResolver(map.keys());
  return {
    notes: map,
    view: { resolve: (t: string, from: string) => resolver.resolve(t, from) },
    source: { vault: { id: 'c'.repeat(16), name: 'Team' }, fileUrl: (h: string) => `/v3/vaults/${'c'.repeat(16)}/files/${h}` },
    changeVersion: 0,
  };
}

const NOTE = `# Kopf\n\nOffen [[Offen]] und versteckt [[Lohn]] und fehlt [[Fehlt]].\n\n![[Offen]]\n\n![[Lohn]]\n\n![[Fehlt]]\n\n![Bild](bsa:${H_OK})\n\n![Geheim](bsa:${H_HIDDEN})\n\n![[geheim.png]]\n`;
const FILES = [{ hash: H_OK, name: 'bild.png', mime: 'image/png', inline: true, size: PNG.length }];

test('note exports: Markdown as stored, text and DOCX with readable embeds only, hidden exactly like missing', async () => {
  const { exportNote } = await import('../src/export/note.js');
  const ws = fakeWs({ 'Projekt/Start.md': NOTE, 'Offen.md': 'Offener Inhalt' });
  saved.length = 0;
  const wsAny = ws as unknown as Parameters<typeof exportNote>[0];
  assert.equal(await exportNote(wsAny, 'Projekt/Start.md', FILES, 'md'), true);
  assert.equal(saved[0]?.name, 'Start.md');
  assert.equal(saved[0]?.bytes.toString(), NOTE);
  assert.equal(await exportNote(wsAny, 'Projekt/Start.md', FILES, 'txt'), true);
  const txt = saved[1]?.bytes.toString() ?? '';
  assert.match(txt, /Offener Inhalt/);
  assert.equal(txt.includes('Lohn') && txt.split('\n').filter((l) => l === 'Lohn').length, 1);
  assert.deepEqual(txt.split('\n').filter((l) => l === 'Lohn' || l === 'Fehlt'), ['Lohn', 'Fehlt']);
  assert.equal(await exportNote(wsAny, 'Projekt/Start.md', FILES, 'docx'), true);
  const docx = saved[2];
  assert.equal(docx?.name, 'Start.docx');
  assert.equal(docx?.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const parts = unzipSync(new Uint8Array(docx?.bytes ?? []));
  assert.ok(parts['word/media/image1.png'], 'the readable picture is inside');
  assert.equal(Object.keys(parts).filter((k) => k.startsWith('word/media/')).length, 1, 'the hidden picture is not');
  const doc = strFromU8(parts['word/document.xml']!);
  assert.match(doc, /Offener Inhalt/);
});

test('note export HTML: the reading view, pictures inlined, nothing that loads from the server, hidden like missing', async () => {
  const { noteHtml } = await import('../src/export/note.js');
  const ws = fakeWs({ 'Projekt/Start.md': `${NOTE}\n<script>alert(1)</script> [x](javascript:alert(1))\n`, 'Offen.md': 'Offener Inhalt' });
  const html = await noteHtml(ws as unknown as Parameters<typeof noteHtml>[0], 'Projekt/Start.md', FILES);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:/);
  assert.match(html, /Offener Inhalt/);
  assert.match(html, /src="data:image\/png;base64,/);
  assert.ok(!/src="\/v3\//.test(html), 'no address of the server');
  assert.ok(!/<script>/i.test(html) && !/href="javascript:/i.test(html));
  assert.ok(!/data-link=/.test(html));
  // The hidden note and the missing one: same markup apart from the name.
  const pick = (name: string): string => (html.match(new RegExp(`<a class="internal unresolved"[^>]*>${name}</a>`, 'g')) ?? []).join('|').replace(new RegExp(name, 'g'), 'X');
  assert.ok(pick('Lohn') !== '' && pick('Lohn') === pick('Fehlt'));
});

test('server exports in the app: as=json through the bridge, then the system save dialog', async () => {
  const { serverExport, exportPath } = await import('../src/export/server.js');
  assert.equal(exportPath('v1', 'markdown'), '/v3/vaults/v1/export');
  assert.equal(exportPath('v1', 'logseq', 'A/B', true), '/v3/vaults/v1/export?target=logseq&folder=A%2FB&as=json');
  saved.length = 0;
  answer = (p) => (p.includes('as=json') ? { status: 200, body: JSON.stringify({ name: 'backsAIde-obsidian-Team.zip', mime: 'application/zip', data: Buffer.from('PK-zip').toString('base64') }) } : { status: 404, body: '{}' });
  assert.equal(await serverExport('v1', 'obsidian'), 'saved');
  assert.equal(requests.at(-1), '/v3/vaults/v1/export?target=obsidian&as=json');
  assert.deepEqual([saved[0]?.name, saved[0]?.mime, saved[0]?.bytes.toString()], ['backsAIde-obsidian-Team.zip', 'application/zip', 'PK-zip']);
  answer = () => ({ status: 413, body: JSON.stringify({ error: 'export_too_large_for_app' }) });
  assert.deepEqual(await serverExport('v1', 'enex'), { error: 'export_too_large_for_app' });
});

test('dialog and Umzug section: German texts, every format listed, problems shown', async () => {
  const { render, h } = await import('preact');
  const { ExportDialog, exportProblem } = await import('../src/export/ExportDialog.js');
  const { UmzugSection } = await import('../src/export/UmzugSection.js');
  const root = document.createElement('div');
  document.body.appendChild(root);
  const ws = fakeWs({ 'Projekt/Start.md': NOTE });
  const said: string[] = [];
  render(h(ExportDialog, { ws: ws as never, what: { kind: 'note', path: 'Projekt/Start.md' }, files: FILES, onPdf: () => undefined, say: (s: string) => said.push(s), onClose: () => undefined }), root);
  await tick();
  assert.deepEqual([...root.querySelectorAll('[data-export-format]')].map((b) => b.getAttribute('data-export-format')), ['md', 'txt', 'html', 'pdf', 'docx']);
  assert.match(root.textContent ?? '', /„Start“ exportieren/);
  render(h(ExportDialog, { ws: ws as never, what: { kind: 'folder', path: 'Projekt' }, files: FILES, onPdf: () => undefined, say: (s: string) => said.push(s), onClose: () => undefined }), root);
  await tick();
  assert.deepEqual([...root.querySelectorAll('[data-export-format]')].map((b) => b.getAttribute('data-export-format')), ['markdown', 'obsidian', 'logseq', 'notion', 'joplin', 'enex']);
  answer = () => ({ status: 429, body: JSON.stringify({ error: 'export_busy' }) });
  (root.querySelector('[data-export-format="logseq"]') as HTMLElement).click();
  for (let i = 0; i < 20 && said.length === 0; i++) await tick(5);
  assert.deepEqual(said, ['Gerade läuft schon ein Export. Bitte gleich noch einmal versuchen.']);
  render(h(UmzugSection, { vault: { id: 'v1', name: 'Team' } }), root);
  await tick();
  assert.match(root.textContent ?? '', /Umzug in anderes Programm/);
  assert.equal(root.querySelectorAll('[data-umzug-target] option').length, 6);
  assert.match(exportProblem('not_found'), /keine Notizen, die du lesen darfst/);
  render(null, root);
});
