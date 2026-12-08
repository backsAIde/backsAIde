import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseManifest } from '@backsaide/core';
import { countText, statusText } from '../src/wortzahl/logic.js';
import { footnotes } from '../src/fussnoten/logic.js';
import { addMonths } from '../src/aufgaben/dates.js';
import { parseQuery, parseRule, parseTask, runQuery, tasksOf, toggle } from '../src/aufgaben/logic.js';
import { formatTable, tableAt, tableOp } from '../src/tabellen/logic.js';
import { entry } from '../src/agenten-cockpit/server.js';

/** Our own extensions (6.9): their manifests and the logic of each, independent of page and sandbox. */

const SRC = 'packages/extensions/src';

test('every bundled manifest passes the check and asks only for what it uses', () => {
  const ids = readdirSync(SRC).filter((d) => !d.startsWith('_') && statSync(join(SRC, d)).isDirectory());
  assert.deepEqual(ids.sort(), ['agenten-cockpit', 'aufgaben', 'fussnoten', 'tabellen', 'wortzahl']);
  for (const id of ids) {
    const m = parseManifest(JSON.parse(readFileSync(join(SRC, id, 'manifest.json'), 'utf8')), '7.1.0');
    assert.equal(m.id, id);
  }
  const cockpit = parseManifest(JSON.parse(readFileSync(join(SRC, 'agenten-cockpit', 'manifest.json'), 'utf8')));
  // 7.1: the cockpit uses public rights only; it reads notes (active note into the terminal) and writes only below Agenten/.
  assert.deepEqual(cockpit.permissions.filter((p) => p.startsWith('notes:')), ['notes:read:/', 'notes:write:Agenten']);
});

test('word count: header and comments do not count, words with hyphens are one, CJK one each', () => {
  assert.deepEqual(countText('---\ntags: [a, b]\n---\nEin kurzer Satz.'), { words: 3, chars: 16 });
  assert.equal(countText('E-Mail und Rock’n’Roll %%geheim nicht zählen%% 12 3,5').words, 6);
  assert.equal(countText('日本語 text').words, 4);
  assert.equal(statusText({ words: 1, chars: 4 }, false), '1 Wort');
  assert.equal(statusText({ words: 1234, chars: 5678 }, true), '1.234 Wörter, 5.678 Zeichen');
});

test('footnotes: references, definitions with continuation, inline, missing parts, code ignored', () => {
  const t = ['Text[^a] und mehr[^b] und ^[inline] sowie `[^code]`.', '', '```', '[^c]: im Code', '```', '[^a]: Erste', '    weiter', '[^z]: ohne Verweis'].join('\n');
  const f = footnotes(t);
  assert.deepEqual(f.map((x) => [x.id, x.text, x.defined, x.refs.length]), [['a', 'Erste weiter', true, 1], ['b', '', false, 1], ['inline-1', 'inline', true, 1], ['z', 'ohne Verweis', true, 0]]);
});

test('tasks: parse signs, toggle done and open again', () => {
  const t = parseTask('- [ ] Steuer machen 🔁 every month 📅 2026-01-31');
  assert.equal(t?.text, 'Steuer machen');
  assert.equal(t?.due, '2026-01-31');
  assert.equal(t?.recurrence, 'every month');
  assert.equal(toggle('- [ ] Einfach 📅 2026-11-20', '2026-11-19'), '- [x] Einfach 📅 2026-11-20 ✅ 2026-11-19');
  assert.equal(toggle('- [x] Einfach 📅 2026-11-20 ✅ 2026-11-19', '2026-11-19'), '- [ ] Einfach 📅 2026-11-20');
  assert.equal(toggle('kein Aufgabe'), null);
});

test('tasks: recurrence makes the next one, month ends clamp, "when done" counts from today', () => {
  assert.equal(toggle('- [ ] Miete 🔁 every month 📅 2026-01-31', '2026-02-01'), '- [ ] Miete 🔁 every month 📅 2026-02-28\n- [x] Miete 🔁 every month 📅 2026-01-31 ✅ 2026-02-01');
  assert.equal(toggle('  - [ ] Gießen 🔁 alle 3 Tage 🛫 2026-11-18 📅 2026-11-20', '2026-11-25'), '  - [ ] Gießen 🔁 alle 3 Tage 🛫 2026-11-21 📅 2026-11-23\n  - [x] Gießen 🔁 alle 3 Tage 🛫 2026-11-18 📅 2026-11-20 ✅ 2026-11-25');
  assert.equal(toggle('- [ ] Rasen 🔁 every week when done 📅 2026-11-01', '2026-11-19')?.split('\n')[0], '- [ ] Rasen 🔁 every week when done 📅 2026-11-26');
  assert.equal(toggle('- [ ] Bericht 🔁 werktags 📅 2026-11-20', '2026-11-20')?.split('\n')[0], '- [ ] Bericht 🔁 werktags 📅 2026-11-23', 'Friday to Monday');
  assert.equal(toggle('- [ ] Ohne Datum 🔁 jede Woche', '2026-11-19')?.split('\n')[0], '- [ ] Ohne Datum 🔁 jede Woche 📅 2026-11-26');
  // An unknown rule only marks the task done.
  assert.equal(toggle('- [ ] X 🔁 manchmal 📅 2026-11-20', '2026-11-19'), '- [x] X 🔁 manchmal 📅 2026-11-20 ✅ 2026-11-19');
  assert.equal(parseRule('every 2 weeks')?.n, 2);
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
});

test('tasks: own query syntax', () => {
  const all = [...tasksOf('Projekte/a.md', '- [ ] Alt 📅 2026-11-01\n- [ ] Heute 📅 2026-11-19\n- [x] Fertig 📅 2026-11-02\n```\n- [ ] im Code\n```'), ...tasksOf('Privat/b.md', '- [ ] Später 📅 2026-12-24\n- [ ] Ohne')];
  const q = (s: string) => runQuery(all, parseQuery(s, '2026-11-19')).map((t) => t.text);
  assert.deepEqual(q('offen\nfällig bis heute'), ['Alt', 'Heute']);
  assert.deepEqual(q('überfällig\noffen'), ['Alt']);
  assert.deepEqual(q('offen\npfad: privat'), ['Später', 'Ohne']);
  assert.deepEqual(q('ohne fälligkeit'), ['Ohne']);
  assert.deepEqual(q('erledigt'), ['Fertig']);
  assert.deepEqual(q('offen\ngrenze: 1'), ['Alt']);
  assert.deepEqual(parseQuery('offen\nquatsch').errors, ['quatsch']);
});

test('tables: find, align, insert, delete, sort', () => {
  const text = 'Vorher\n| Name | Zahl |\n|:-|-:|\n| Birne | 10 |\n| Apfel | 2 |\nNachher';
  const pos = text.indexOf('Birne');
  const t = tableAt(text, pos);
  assert.ok(t);
  assert.equal(t.row, 0);
  assert.equal(t.col, 0);
  assert.equal(formatTable(t), '| Name  | Zahl |\n| :---- | ---: |\n| Birne |   10 |\n| Apfel |    2 |');
  const sorted = tableOp(text, text.indexOf('10'), 'sortieren-auf');
  assert.match(sorted?.insert ?? '', /Apfel \|    2 \|\n\| Birne \|   10/);
  assert.match(tableOp(text, pos, 'zeile-unten')?.insert ?? '', /Birne \|   10 \|\n\|       \|      \|/);
  assert.equal(tableOp(text, pos, 'spalte-rechts')?.insert.split('\n')[0], '| Name  |     | Zahl |');
  assert.equal(tableOp(text, pos, 'spalte-loeschen')?.insert, '| Zahl |\n| ---: |\n|   10 |\n|    2 |');
  assert.equal(tableOp(text, 2, 'formatieren'), null);
  // Escaped bars and inline code stay inside their cell.
  assert.deepEqual(tableAt('| a \\| b | `x|y` |\n|---|---|\n| 1 | 2 |', 3)?.header, ['a \\| b', '`x|y`']);
});

test('cockpit: a run becomes a quoted section with its state', () => {
  const e = entry({ exitCode: 0, output: 'Zeile 1\nZeile 2', params: { auftrag: 'Fasse zusammen' } }, '2026-11-19 10:00');
  assert.match(e, /## Lauf 2026-11-19 10:00 – fertig/);
  assert.match(e, /> Zeile 1\n> Zeile 2/);
  assert.match(entry({ exitCode: null, timedOut: true, params: {} }, 'x'), /abgebrochen/);
});

// Review 6.9c (R69C-4): page parts run in a Worker. They never touch window or document and only describe their
// interface as HTML; what they describe survives the frame runtime's cleaner and carries the events they listen to.
test('page parts are Worker code: no window, no document; their interfaces are plain HTML with escaped text', async () => {
  for (const id of readdirSync(SRC)) {
    const dir = join(SRC, id);
    if (id.startsWith('_') || !statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && x !== 'server.ts' && x !== 'logic.ts' && x !== 'dates.ts')) {
      const src = readFileSync(join(dir, f), 'utf8');
      assert.doesNotMatch(src, /\b(window|document)\.|@xterm|\.css'/, `${id}/${f}`);
    }
  }
  const { footnotesHtml, revealLine } = await import('../src/fussnoten/view.js');
  const html = footnotesHtml({ path: 'a.md', text: 'Text[^1] <b>\n\n[^1]: Erklärung <script>x</script>\n' });
  assert.match(html, /<li data-action="reveal" data-id="l0"/);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(revealLine('l12'), 12);
  assert.equal(revealLine('x'), null);
  const { compactTableHtml } = await import('../src/tabellen/view.js');
  assert.equal(compactTableHtml({ columns: [{ label: 'A<' }], rows: [{ path: 'p"q.md', cells: ['<i>'] }] }), '<table><thead><tr><th>A&lt;</th></tr></thead><tbody><tr><td title="p&quot;q.md">&lt;i&gt;</td></tr></tbody></table>');
  const v = await import('../src/agenten-cockpit/view.js');
  for (const a of ['new-claude', 'new-shell', 'popout', 'key', 'note', 'take', 'refresh', 'save', 'now', 'form']) assert.ok(v.COCKPIT_HTML.includes(`data-action="${a}"`), a);
  // 9.0.0 (design audit P1.4): the quick start rows are gone; own commands and agents are in the Skills box (z-own).
  for (const id of ['tabs', 'terms', 'z-own', 'z-skills', 'state', 'hint', 'usage']) assert.ok(v.COCKPIT_HTML.includes(`id="${id}"`), id);
  for (const id of ['quick-c', 'quick-s', 'quick-a']) assert.ok(!v.COCKPIT_HTML.includes(`id="${id}"`), id);
});
