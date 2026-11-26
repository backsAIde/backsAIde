import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTemplate } from '@backsaide/core';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import {
  adjacentDaily, applyLinkContent, insertTemplate, linkWrites, mergeProps, monthGrid, notePath, parseDirectLink, templateNotes,
} from '../src/workspace/flows.js';
import { DEFAULT_FLOWS, sanitizeFlows } from '../src/workspace/flows-model.js';
import { readSettings, writeSettings } from '../src/settings-model.js';
import type { NoteRec } from '../src/workspace/source.js';
import { installDom } from './dom.js';

installDom();
const { readShare } = await import('../src/app/App.js');
const { slashCompletions } = await import('../src/engine/editor.js');

const rec = (path: string, content = ''): NoteRec => ({ id: path, path, content, rev: 1, updatedAt: '2026-11-19T10:00:00Z', write: true });
const never = async (): Promise<string | null> => null;

test('template folder lists its notes (none without a folder)', () => {
  const notes = [rec('Vorlagen/Tag.md'), rec('Vorlagen/Sub/Woche.md'), rec('Andere.md'), rec('VorlagenX/Nein.md')];
  assert.deepEqual(templateNotes(notes, 'Vorlagen').map((n) => n.path), ['Vorlagen/Sub/Woche.md', 'Vorlagen/Tag.md']);
  assert.deepEqual(templateNotes(notes, ''), []);
});

test('insert template: properties merged (missing and empty filled, lists joined, note wins), body at the cursor', async () => {
  const note = '---\ntitle: Mein Titel\nstatus:\ntags:\n  - a\n---\nErste Zeile\nZweite';
  const filled = await renderTemplate('---\ntitle: "{{title}}"\nstatus: offen\ntags:\n  - b\n  - a\ncreated: "{{date}}"\n---\n## Neu <% tp.file.cursor() %>Ende\n', { title: 'X', path: 'X.md', now: new Date(2026, 10, 19, 9, 0) }, never);
  const at = note.indexOf('Zweite');
  const r = insertTemplate(note, at, filled);
  assert.equal(r.text, '---\ntitle: Mein Titel\nstatus: offen\ntags:\n  - a\n  - b\ncreated: 2026-11-19\n---\nErste Zeile\n## Neu Ende\nZweite');
  assert.equal(r.text.slice(r.cursor, r.cursor + 4), 'Ende');
  // A cursor inside the properties block is moved below it; a note without properties gets the template's.
  const plain = insertTemplate('Text', 0, filled);
  assert.ok(plain.text.startsWith('---\ntitle: X\n'));
  assert.ok(plain.text.endsWith('## Neu Ende\nText'));
  assert.deepEqual(mergeProps([{ key: 'A', value: 'x', type: 'text' }], [{ key: 'a', value: 'y', type: 'text' }]), [{ key: 'A', value: 'x', type: 'text' }]);
});

test('direct links: parsed like Obsidian URIs; only /open writes nothing', () => {
  const l = parseDirectLink('/new', '?vault=Mein%20Tresor&file=Ordner%2FNotiz&content=Hallo%20Welt&append=true&heading=Log');
  assert.deepEqual(l, { action: 'new', vault: 'Mein Tresor', file: 'Ordner/Notiz', content: 'Hallo Welt', mode: 'append', heading: 'Log', silent: false });
  assert.equal(parseDirectLink('/daily', '?vault=x')?.mode, 'create');
  assert.equal(parseDirectLink('/new', '?overwrite=true&file=a')?.mode, 'overwrite');
  assert.equal(parseDirectLink('/daily', '?overwrite=true')?.mode, 'create');
  assert.equal(parseDirectLink('/v3/vaults', ''), null);
  assert.equal(parseDirectLink('/open/x', ''), null);
  assert.equal(linkWrites(parseDirectLink('/open', '?file=a') ?? ({} as never)), false);
  for (const a of ['/new', '/daily', '/unique']) assert.equal(linkWrites(parseDirectLink(a, '') ?? ({} as never)), true);
  assert.equal(parseDirectLink('/new', `?content=${'x'.repeat(50_000)}`)?.content?.length, 20_000);
  assert.equal(parseDirectLink('/new', '?content=a%00b%1Bc')?.content, 'abc');
});

test('link content: append, prepend below the properties, under a heading (created when missing)', () => {
  assert.equal(applyLinkContent('', 'neu', 'append', null), 'neu\n');
  assert.equal(applyLinkContent('Text\n\n', 'neu', 'append', null), 'Text\n\nneu\n');
  assert.equal(applyLinkContent('---\na: 1\n---\nText', 'neu', 'prepend', null), '---\na: 1\n---\nneu\n\nText');
  assert.equal(applyLinkContent('# Tag\n## Log\n- 1\n\n## Rest\n', '- 2', 'append', 'Log'), '# Tag\n## Log\n- 1\n- 2\n\n## Rest\n');
  assert.equal(applyLinkContent('Text\n', '- 2', 'append', 'Log'), '## Log\n- 2\nText\n');
});

test('note paths from typed names and formats: .md added, no way out of the vault', () => {
  assert.equal(notePath('Idee'), 'Idee.md');
  assert.equal(notePath('Idee', 'Eingang'), 'Eingang/Idee.md');
  assert.equal(notePath('A/B.md'), 'A/B.md');
  for (const bad of ['', '../x', 'a/../b', 'a//b', 'a:b', 'a\u0000b']) assert.equal(notePath(bad), null, bad);
});

test('calendar month: six weeks, today, dots for daily notes, week numbers; previous and next daily note', () => {
  const prefs = { ...DEFAULT_FLOWS, daily: { ...DEFAULT_FLOWS.daily, folder: 'Journal' }, weekly: { ...DEFAULT_FLOWS.weekly, enabled: true } };
  const notes = new Map<string, NoteRec>([
    ['Journal/2026-11-19.md', rec('Journal/2026-11-19.md', 'wort '.repeat(600))],
    ['Journal/2026-11-02.md', rec('Journal/2026-11-02.md', 'kurz')],
    ['2026-W47.md', rec('2026-W47.md')],
  ]);
  const weeks = monthGrid(new Date(2026, 10, 1), new Date(2026, 10, 19), prefs, 'de', (p) => notes.get(p) ?? null);
  assert.equal(weeks.length, 6);
  // November 2026 starts on a Sunday: with Monday first (de) the grid starts on 26 October.
  assert.equal(weeks[0]?.days[0]?.date.getDate(), 26);
  const all = weeks.flatMap((w) => w.days);
  const d19 = all.find((d) => d.inMonth && d.date.getDate() === 19);
  assert.equal(d19?.today, true);
  assert.equal(d19?.dots, 3);
  assert.equal(all.find((d) => d.inMonth && d.date.getDate() === 2)?.dots, 1);
  assert.equal(all.filter((d) => d.dots > 0).length, 2);
  const w47 = weeks.find((w) => w.week === 47);
  assert.ok(w47?.weeklyNote);
  const en = monthGrid(new Date(2026, 10, 1), new Date(2026, 10, 19), prefs, 'en', () => null);
  assert.equal(en[0]?.days[0]?.date.getDate(), 1);
  const paths = ['Journal/2026-11-02.md', 'Journal/2026-11-19.md', 'Journal/2026-10-30.md', 'Journal/Notiz.md'];
  assert.equal(adjacentDaily(paths, new Date(2026, 10, 19), -1, prefs.daily, 'de'), 'Journal/2026-11-02.md');
  assert.equal(adjacentDaily(paths, new Date(2026, 10, 2), -1, prefs.daily, 'de'), 'Journal/2026-10-30.md');
  assert.equal(adjacentDaily(paths, new Date(2026, 10, 2), 1, prefs.daily, 'de'), 'Journal/2026-11-19.md');
  assert.equal(adjacentDaily(paths, new Date(2026, 10, 19), 1, prefs.daily, 'de'), null);
});

test('settings of 6.6: checked on reading, kept on the server with the vault settings, never other keys lost', () => {
  const s = readSettings({ vaults: { a0b1c2d3e4f5a6b7: { flows: { templates: { folder: '/Vorlagen/', dateFormat: 'DD.MM.YYYY' }, daily: { format: '', folder: '../x' }, choices: [{ name: 'Inbox', kind: 'capture', target: 'Eingang', position: 'after', after: '## Neu' }, { name: '' }, 'kaputt'] } } }, extra: 1 });
  const f = s.vaults.a0b1c2d3e4f5a6b7?.flows;
  assert.equal(f?.templates.folder, 'Vorlagen');
  assert.equal(f?.templates.dateFormat, 'DD.MM.YYYY');
  assert.equal(f?.daily.format, 'YYYY-MM-DD');
  assert.equal(f?.daily.folder, '');
  assert.equal(f?.choices.length, 1);
  assert.equal(f?.choices[0]?.position, 'after');
  assert.equal((writeSettings(s) as { extra?: number }).extra, 1);
  assert.deepEqual(sanitizeFlows(null), DEFAULT_FLOWS);
  assert.equal(sanitizeFlows({ choices: Array.from({ length: 50 }, (_, i) => ({ name: `c${i}` })) }).choices.length, 20);
});

test('share from Android: only expected fields, text bounded, pictures by index and type only', () => {
  const r = readShare(JSON.stringify({ kind: 'share', subject: 'Betreff\nzwei', text: 'Hallo', images: [{ index: 0, name: '../a\u0000.png', mime: 'image/png', size: 5 }, { index: 1, name: 'x.svg', mime: 'image/svg+xml', size: 1 }, 'kaputt'], extra: '<script>' }));
  assert.deepEqual(r, { kind: 'capture', text: 'Betreff zwei\n\nHallo', images: [{ index: 0, name: '..a.png', mime: 'image/png', size: 5 }], from: 'share' });
  assert.equal(readShare(''), null);
  assert.equal(readShare('{kaputt'), null);
  assert.equal(readShare(JSON.stringify({ text: 'x'.repeat(200_000) }))?.text.length, 100_000);
  assert.equal(readShare(JSON.stringify({ kind: 'capture' }))?.from, 'capture');
});

test('slash commands: "/" at the line start or after a space lists the commands; running one removes the typed text', () => {
  let ran = '';
  const host = { commands: () => [{ id: 'daily-today', name: 'Tagesnotiz von heute öffnen' }, { id: 'insert-date', name: 'Vorlagen: Aktuelles Datum einfügen' }], runCommand: (id: string) => { ran = id; } };
  const src = slashCompletions(host as never);
  const at = (doc: string) => src(new CompletionContext(EditorState.create({ doc }), doc.length, false));
  assert.equal(at('Text /ta')?.from, 6);
  assert.equal(at('/')?.options.length, 2);
  assert.equal(at('http://x'), null);
  assert.equal(at('a/b'), null);
  assert.equal(at('/a b'), null);
  // Applying removes "/ta" and runs the command.
  const doc = 'Text /ta';
  const res = at(doc);
  const opt = res?.options[0];
  let state = EditorState.create({ doc });
  const view = { dispatch: (tr: { changes: { from: number; to: number; insert: string } }) => { state = state.update({ changes: tr.changes }).state; } };
  (opt?.apply as (v: unknown, c: unknown, f: number, t: number) => void)(view, opt, res?.from ?? 0, doc.length);
  assert.equal(state.doc.toString(), 'Text ');
  assert.equal(ran, 'daily-today');
  assert.equal(slashCompletions({} as never)(new CompletionContext(EditorState.create({ doc: '/' }), 1, false)), null);
});
