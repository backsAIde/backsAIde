import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatDate, insertCapture, parseDate, parseDuration, periodicDate, periodicPath, renderFormat, renderTemplate, uniquePath,
  type Ask, type AskRequest, type TemplateContext,
} from '../src/index.js';

/**
 * 6.6: Moment formats, Obsidian's template variables, the safe Templater subset and QuickAdd's format syntax. Expected
 * results come from the official documentation (quoted where it gives an example: Obsidian help, Templater, QuickAdd,
 * Moment); the comparison with a running Obsidian is a step of the owner (docs/versionen/6.6.0.md).
 */

const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date => new Date(y, mo - 1, d, h, mi, s);
const never: Ask = async () => {
  throw new Error('no question expected');
};
const ctx = (over: Partial<TemplateContext> = {}): TemplateContext => ({ title: 'Meine Notiz', path: 'Ordner/Unter/Meine Notiz.md', now: at(2026, 11, 19, 9, 45, 7), ...over });

test('Moment tokens: documented examples', () => {
  // Templater docs: "dddd Do MMMM YYYY HH:mm:ss" gives "Thursday 7th January 2021 17:20:43".
  assert.equal(formatDate(at(2021, 1, 7, 17, 20, 43), 'dddd Do MMMM YYYY HH:mm:ss'), 'Thursday 7th January 2021 17:20:43');
  // QuickAdd docs: "MMMM Do, YYYY" -> "July 8th, 2026"; "[Week] w" -> "Week 28"; "YYYY-MM-DD_HH-mm"; "HH.mm".
  assert.equal(formatDate(at(2026, 7, 8), 'MMMM Do, YYYY'), 'July 8th, 2026');
  assert.equal(formatDate(at(2026, 7, 8), '[Week] w'), 'Week 28');
  assert.equal(formatDate(at(2026, 7, 8, 9, 42), 'YYYY-MM-DD_HH-mm'), '2026-07-08_09-42');
  assert.equal(formatDate(at(2026, 7, 8, 14, 5), 'HH.mm'), '14.05');
  assert.equal(formatDate(at(2026, 7, 8), 'GGGG-[W]WW'), '2026-W28');
  // "gggg.MM.[Wk]w" on the start of the week of 1 June 2023 (28 May): "2023.05.Wk22".
  assert.equal(formatDate(at(2023, 5, 28), 'gggg.MM.[Wk]w'), '2023.05.Wk22');
  // Obsidian, unique note creator: 09:45 on 1 January 2024 gives "202401010945".
  assert.equal(formatDate(at(2024, 1, 1, 9, 45), 'YYYYMMDDHHmm'), '202401010945');
  // Obsidian, daily notes: "YYYY/MMMM/YYYY-MMM-DD" gives "2023/January/2023-Jan-01".
  assert.equal(formatDate(at(2023, 1, 1), 'YYYY/MMMM/YYYY-MMM-DD'), '2023/January/2023-Jan-01');
});

test('Moment tokens: the whole table on one date (en and de)', () => {
  const d = at(2026, 11, 19, 21, 5, 9);
  const en: [string, string][] = [
    ['YYYY YY Y', '2026 26 2026'], ['Q Qo', '4 4th'], ['M Mo MM MMM MMMM', '11 11th 11 Nov November'],
    ['D Do DD', '19 19th 19'], ['DDD DDDo DDDD', '323 323rd 323'], ['d do dd ddd dddd', '4 4th Th Thu Thursday'],
    ['e E', '4 4'], ['w wo ww', '47 47th 47'], ['W Wo WW', '47 47th 47'], ['gg gggg GG GGGG', '26 2026 26 2026'],
    ['A a', 'PM pm'], ['H HH h hh k kk', '21 21 9 09 21 21'], ['m mm s ss', '5 05 9 09'], ['S SS SSS', '0 00 000'],
    ['[today] dddd', 'today Thursday'], ['\\YYYY-MM', 'YYYY-11'], ['LT', '9:05 PM'], ['L', '11/19/2026'], ['LL', 'November 19, 2026'],
    ['LLLL', 'Thursday, November 19, 2026 9:05 PM'], ['l', '11/19/2026'], ['ll', 'Nov 19, 2026'], ['llll', 'Thu, Nov 19, 2026 9:05 PM'],
    ['Hmm hmm', '2105 905'],
  ];
  for (const [f, want] of en) assert.equal(formatDate(d, f), want, f);
  const de: [string, string][] = [
    ['dddd, Do MMMM YYYY', 'Donnerstag, 19. November 2026'], ['ddd dd MMM', 'Do. Do Nov.'], ['L LT', '19.11.2026 21:05'],
    ['LL', '19. November 2026'], ['e w', '3 47'], ['MMMM', 'November'],
  ];
  for (const [f, want] of de) assert.equal(formatDate(d, f, 'de'), want, f);
  assert.equal(formatDate(at(2026, 3, 1), 'MMMM', 'de'), 'März');
  // Week years at the turn of the year: 1 January 2021 is in ISO week 53 of 2020, but in week 1 of 2021 (en).
  assert.equal(formatDate(at(2021, 1, 1), 'GGGG-[W]WW gggg-[w]ww'), '2020-W53 2021-w01');
  assert.equal(formatDate(at(2027, 1, 1), 'GGGG-[W]WW'), '2026-W53');
  assert.equal(formatDate(at(2024, 12, 30), 'GGGG-[W]WW'), '2025-W01');
  assert.equal(formatDate(at(2026, 1, 1, 0, 0), 'h A k'), '12 AM 24');
  assert.equal(formatDate(new Date(Number.NaN), 'YYYY'), 'Invalid date');
});

test('parseDate: strict round trip, also with names, weeks and folders', () => {
  const cases: [string, string][] = [
    ['2026-11-19', 'YYYY-MM-DD'], ['2023/January/2023-Jan-01', 'YYYY/MMMM/YYYY-MMM-DD'], ['19.11.2026', 'DD.MM.YYYY'],
    ['Thursday 19th November 2026', 'dddd Do MMMM YYYY'], ['202401010945', 'YYYYMMDDHHmm'], ['2026-W47', 'GGGG-[W]WW'],
    ['2026-w47', 'gggg-[w]ww'], ['9:05 PM', 'h:mm A'],
  ];
  for (const [s, f] of cases) {
    const d = parseDate(s, f);
    assert.ok(d, `${s} / ${f}`);
    assert.equal(formatDate(d, f), s);
  }
  assert.equal(parseDate('2026-02-30', 'YYYY-MM-DD'), null);
  assert.equal(parseDate('Friday 19th November 2026', 'dddd Do MMMM YYYY'), null);
  assert.equal(parseDate('2026-11-19x', 'YYYY-MM-DD'), null);
  assert.equal(parseDate('Notiz', 'YYYY-MM-DD'), null);
  // Review 6.6, R66-1: two numbers of variable width without a separator are refused (no exponential backtracking).
  for (const f of ['xx', 'YD', 'DM', 'Hm']) assert.equal(parseDate('12345', f), null, f);
  const t0 = Date.now();
  assert.equal(parseDate(`${'1'.repeat(150)}a`, 'x'.repeat(40)), null);
  assert.ok(Date.now() - t0 < 200);
  assert.equal(formatDate(parseDate('5 11', 'D M') ?? new Date(0), 'DD.MM'), '05.11');
  assert.equal(formatDate(parseDate('Donnerstag, 19. November 2026', 'dddd, Do MMMM YYYY', 'de') ?? new Date(0), 'YYYY-MM-DD'), '2026-11-19');
});

test('ISO 8601 durations (Templater offsets)', () => {
  assert.deepEqual(parseDuration('P1D'), { months: 0, days: 1, ms: 0 });
  assert.deepEqual(parseDuration('P-1M'), { months: -1, days: 0, ms: 0 });
  assert.deepEqual(parseDuration('P1Y2M1W3DT4H5M6S'), { months: 14, days: 10, ms: (4 * 3600 + 5 * 60 + 6) * 1000 });
  assert.deepEqual(parseDuration('-P1D'), { months: 0, days: -1, ms: 0 });
  assert.equal(parseDuration('1 day'), null);
});

test('core variables: title, date, time, formats, offsets, yesterday/tomorrow, weekdays', async () => {
  const r = await renderTemplate('# {{title}}\n{{date}} {{time}} {{date:dddd}} {{time:HH:mm:ss}} {{ DATE : YYYY }} {{date+1d:YYYY-MM-DD}} {{date-1M:YYYY-MM}} {{yesterday}} {{tomorrow}} {{monday:DD.MM}} {{sunday:DD.MM}}', ctx(), never);
  assert.equal(r.text, '# Meine Notiz\n2026-11-19 09:45 Thursday 09:45:07 2026 2026-11-20 2026-10 2026-11-18 2026-11-20 16.11 15.11');
  assert.deepEqual(r.warnings, []);
  // Own default formats (settings) and the date of a daily note (time of day: now).
  const d = await renderTemplate('{{date}} {{time}}', ctx({ date: at(2026, 12, 24), dateFormat: 'DD.MM.YYYY', timeFormat: 'H:mm' }), never);
  assert.equal(d.text, '24.12.2026 9:45');
  // Unknown double braces are text (Handlebars-like notes are common).
  assert.equal((await renderTemplate('{{unknown}} {{ title', ctx(), never)).text, '{{unknown}} {{ title');
  // German locale: Monday first.
  assert.equal((await renderTemplate('{{monday:dd DD}} {{date:dddd}}', ctx({ locale: 'de' }), never)).text, 'Mo 16 Donnerstag');
});

test('no recursive expansion: titles, answers and dates are never read as templates', async () => {
  const evil = '{{date}} <% tp.system.prompt("x") %> {{title}}';
  const r = await renderTemplate('A {{title}} B <% tp.file.title %>', ctx({ title: evil }), never);
  assert.equal(r.text, `A ${evil} B ${evil}`);
  const answered = await renderTemplate('<% tp.system.prompt("Name") %>', ctx(), async () => '{{time}}<% tp.date.now() %>');
  assert.equal(answered.text, '{{time}}<% tp.date.now() %>');
  // In the front matter a value cannot add properties.
  const fm = await renderTemplate('---\nname: <% tp.system.prompt("n") %>\ntitle: "{{title}}"\n---\nText <% tp.system.prompt("n") %>', ctx({ title: 'A' }), async () => 'x\nadmin: true');
  assert.equal(fm.text, '---\nname: x admin: true\ntitle: "A"\n---\nText x\nadmin: true');
});

test('Templater safe subset: dates, file, prompts, suggester, whitespace control, cursor', async () => {
  const c = ctx({ now: at(2021, 4, 9, 10, 0) });
  // Docs: tp.date.now("YYYY-MM-DD", -1) gives the day before.
  const t = async (src: string, ask: Ask = never, over: Partial<TemplateContext> = {}): Promise<string> => (await renderTemplate(src, { ...c, ...over }, ask)).text;
  assert.equal(await t('<% tp.date.now("YYYY-MM-DD", -1) %>'), '2021-04-08');
  assert.equal(await t('<% tp.date.now() %>|<% tp.date.now("Do MMMM") %>|<% tp.date.now("YYYY-MM-DD", 7) %>'), '2021-04-09|9th April|2021-04-16');
  assert.equal(await t('<% tp.date.now("YYYY-MM-DD", "P-1M") %>|<% tp.date.now("YYYY-MM-DD", "P1Y") %>|<% tp.date.now("YYYY-MM-DD", "P1D") %>'), '2021-03-09|2022-04-09|2021-04-10');
  assert.equal(await t('<% tp.date.now("YYYY-MM-DD", "P-1M") %>', never, { now: at(2026, 3, 31) }), '2026-02-28');
  assert.equal(await t('<% tp.date.now("YYYY-MM-DD", 1, tp.file.title, "YYYY-MM-DD") %>', never, { title: '2026-11-19' }), '2026-11-20');
  assert.equal(await t('<% tp.date.tomorrow() %> <% tp.date.yesterday("DD.MM") %>'), '2021-04-10 08.04');
  // 9 April 2021 is a Friday. Locale en: the week starts on Sunday; de: Monday ("If the locale assigns Monday ... 0 will be Monday").
  assert.equal(await t('<% tp.date.weekday("YYYY-MM-DD", 0) %> <% tp.date.weekday("YYYY-MM-DD", 7) %> <% tp.date.weekday("YYYY-MM-DD", -7) %>'), '2021-04-04 2021-04-11 2021-03-28');
  assert.equal(await t('<% tp.date.weekday("YYYY-MM-DD", 0) %>', never, { locale: 'de' }), '2021-04-05');
  assert.equal(await t('<% tp.file.title %>|<% tp.file.folder() %>|<% tp.file.folder(true) %>|<% tp.file.path(true) %>'), 'Meine Notiz|Unter|Ordner/Unter|Ordner/Unter/Meine Notiz.md');
  assert.equal(await t('<% tp.file.creation_date() %>|<% tp.file.last_modified_date("YYYY") %>', never, { created: at(2020, 1, 2, 3, 4), modified: at(2019, 5, 5) }), '2020-01-02 03:04|2019');
  assert.equal(await t('<% "Hallo " + tp.file.title + " " + (1 + 2) %>'), 'Hallo Meine Notiz 3');
  assert.equal(await t('<%* tR += "x" %>'), '<%* tR += "x" %>');
  // Prompts and choices: the dialog's answer.
  const asked: AskRequest[] = [];
  const ask: Ask = async (q) => {
    asked.push(q);
    return q.kind === 'prompt' ? `Antwort ${asked.length}` : '1';
  };
  assert.equal(await t('<% await tp.system.prompt("Wer?", "niemand") %>/<% tp.system.suggester(["Rot", "Grün"], ["r", "g"]) %>', ask), 'Antwort 1/g');
  assert.deepEqual(asked, [{ kind: 'prompt', label: 'Wer?', initial: 'niemand', multiline: false }, { kind: 'suggest', label: '', items: ['Rot', 'Grün'] }]);
  assert.equal(await t('[<% tp.system.prompt("x") %>]', async () => null), '[]');
  const cancelled = await renderTemplate('a <% tp.system.prompt("x", "", true) %> b', c, async () => null);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.text, '');
  // Whitespace control.
  assert.equal(await t('a\n<%- tp.file.title -%>\nb'), 'aMeine Notizb');
  assert.equal(await t('a  \n\n<%_ tp.file.title _%>   \n b'), 'aMeine Notizb');
  // Cursor.
  const cur = await renderTemplate('ab<% tp.file.cursor() %>cd', c, never);
  assert.equal(cur.text, 'abcd');
  assert.equal(cur.cursor, 2);
});

test('Templater: anything else stays text with a warning, nothing runs', async () => {
  const left = [
    '<% tp.user.hello() %>', '<% process.exit(1) %>', '<% require("fs") %>', '<% globalThis.x = 1 %>', '<% (() => 1)() %>',
    '<% tp.file.title.split(" ")[1] %>', '<% `${1+1}` %>', '<% tp.date.now(; %>', '<% tp.constructor.constructor("return 1")() %>',
    '<% tp.system.clipboard() %>', '<% tp.file.create_new("x") %>', '<% tp.date.now(1) %>', '<% new Date() %>', '<% x; y %>',
  ];
  for (const src of left) {
    const r = await renderTemplate(src, ctx(), never);
    assert.equal(r.text, src, src);
    assert.equal(r.warnings.length, 1, src);
  }
  const unclosed = await renderTemplate('Text <% tp.file.title', ctx(), never);
  assert.equal(unclosed.text, 'Text <% tp.file.title');
  // Core templates only (Obsidian's own plugin): <% %> untouched, no warning.
  const core = await renderTemplate('{{title}} <% tp.file.title %>', ctx(), never, { templater: false });
  assert.deepEqual([core.text, core.warnings.length], ['Meine Notiz <% tp.file.title %>', 0]);
});

test('Templater fuzz: random tag bodies never execute code and never throw', async () => {
  const g = globalThis as Record<string, unknown>;
  delete g.__bsaPwned;
  const origEval = globalThis.eval;
  let evals = 0;
  globalThis.eval = ((x: string) => {
    evals++;
    return origEval(x);
  }) as typeof eval;
  const parts = ['tp', '.', 'date', 'now', 'file', 'title', 'system', 'prompt', '(', ')', '"', "'", '`', '${', '}', '[', ']', ',', '+', '-', '=', '=>', ';', '*', '_',
    'globalThis', '__bsaPwned', '1', 'constructor', 'Function', 'eval', 'require', 'import(', 'await', ' ', '\n', 'P1D', '"YYYY"', 'this', '%', '<', '>', '{{', '}}'];
  let seed = 4242;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let n = 0; n < 3000; n++) {
    let body = '';
    const len = 1 + Math.floor(rnd() * 12);
    for (let k = 0; k < len; k++) body += parts[Math.floor(rnd() * parts.length)];
    const src = `x <%${rnd() < 0.2 ? '*' : ''} ${body} %> y {{${body}}}`;
    const r = await renderTemplate(src, ctx(), async () => 'a');
    assert.equal(typeof r.text, 'string');
  }
  for (const attack of ['<% globalThis.__bsaPwned = 1 %>', '<%* globalThis.__bsaPwned = 1 %>', '<% tp.constructor.constructor("globalThis.__bsaPwned=1")() %>', '<% eval("globalThis.__bsaPwned=1") %>', '<% Function("globalThis.__bsaPwned=1")() %>']) {
    await renderTemplate(attack, ctx(), never);
  }
  globalThis.eval = origEval;
  assert.equal(g.__bsaPwned, undefined);
  assert.equal(evals, 0);
  // And the interpreter's source has no way to run code at all.
  const src = readFileSync(join(import.meta.dirname, '../src/template.ts'), 'utf8').replace(/\/\*\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const bad of [/\beval\s*\(/, /new\s+Function/, /\bFunction\s*\(/, /node:vm|\bvm\./, /\bimport\s*\(/, /\brequire\s*\(/]) assert.doesNotMatch(src, bad);
});

test('daily, weekly and unique note paths', () => {
  const day = at(2026, 11, 19);
  assert.equal(periodicPath(day, { format: 'YYYY-MM-DD', folder: '', template: '' }), '2026-11-19.md');
  assert.equal(periodicPath(day, { format: 'YYYY/MM/YYYY-MM-DD', folder: '/Journal/', template: '' }), 'Journal/2026/11/2026-11-19.md');
  assert.equal(periodicPath(day, { format: 'gggg-[W]ww', folder: 'Wochen', template: '' }), 'Wochen/2026-W47.md');
  assert.equal(periodicPath(day, { format: '[..]/YYYY', folder: '', template: '' }), null);
  assert.equal(periodicPath(day, { format: '[a:b]', folder: '', template: '' }), null);
  const s = { format: 'YYYY/MM/YYYY-MM-DD', folder: 'Journal', template: '' };
  assert.equal(periodicDate('Journal/2026/11/2026-11-19.md', s)?.getTime(), day.getTime());
  assert.equal(periodicDate('Journal/2026/11/Notiz.md', s), null);
  assert.equal(periodicDate('Anders/2026/11/2026-11-19.md', s), null);
  const taken = new Set(['202401010945.md', '202401010946.md']);
  assert.equal(uniquePath(at(2024, 1, 1, 9, 45), { format: 'YYYYMMDDHHmm', folder: '', template: '' }, (p) => taken.has(p)), '202401010947.md');
});

test('QuickAdd format syntax', async () => {
  const now = at(2026, 7, 8, 9, 42);
  const q: string[] = [];
  const ask: Ask = async (r) => {
    q.push(r.kind === 'prompt' ? `p:${r.label}` : `s:${r.items.join('/')}`);
    return r.kind === 'prompt' ? (r.label === 'Wann' ? 'morgen' : `<${r.label}>`) : '1';
  };
  // Docs: "- {{DATE:HH:mm}} {{VALUE}}" with "Called the bank" gives "- 09:42 Called the bank".
  assert.equal((await renderFormat('- {{DATE:HH:mm}} {{VALUE}}', { now, value: 'Called the bank' }, never)).text, '- 09:42 Called the bank');
  const r = await renderFormat('{{VALUE}} {{NAME}} {{VALUE:Ort}} {{VALUE:Ort}} {{VALUE:rot,grün}} {{DATE}} {{DATE+3}} {{DATE:DD.MM+-1}} {{TIME}} {{TIME:HH.mm}} {{VDATE:Wann,YYYY-MM-DD}} {{LINKCURRENT}} {{FILENAMECURRENT}} {{TITLE}} {{RANDOM:4}}', { now, current: 'A/Heute.md', title: 'Neu', random: () => 0 }, ask);
  assert.equal(r.text, '<Wert> <Wert> <Ort> <Ort> grün 2026-07-08 2026-07-11 07.07 09:42 09.42 2026-07-09 [[Heute]] Heute Neu aaaa');
  assert.deepEqual(q, ['p:Wert', 'p:Ort', 's:rot/grün', 'p:Wann']);
  const mac = await renderFormat('{{MACRO:x}} {{CLIPBOARD}} {{other}}', { now }, never);
  assert.equal(mac.text, '{{MACRO:x}} {{CLIPBOARD}} {{other}}');
  assert.equal(mac.warnings.length, 2);
  assert.equal((await renderFormat('{{VALUE}}', { now }, async () => null)).cancelled, true);
  // An answer is never read again.
  assert.equal((await renderFormat('{{VALUE}}', { now }, async () => '{{DATE}}')).text, '{{DATE}}');
});

test('capture: top (below the properties), bottom, after a line or at the end of a heading section', () => {
  const note = '---\ntags: [a]\n---\n# Log\n\n- eins\n\n## Ideen\n- x\n\n# Ende\n';
  assert.equal(insertCapture(note, '- neu', 'top'), '---\ntags: [a]\n---\n- neu\n# Log\n\n- eins\n\n## Ideen\n- x\n\n# Ende\n');
  assert.equal(insertCapture(note, '- neu', 'bottom'), `${note}- neu\n`);
  assert.equal(insertCapture('ohne Umbruch', 'x', 'bottom'), 'ohne Umbruch\nx\n');
  assert.equal(insertCapture(note, '- neu', 'after', '# Log'), '---\ntags: [a]\n---\n# Log\n\n- eins\n\n## Ideen\n- x\n- neu\n\n# Ende\n');
  assert.equal(insertCapture(note, '- neu', 'after', '## Ideen'), '---\ntags: [a]\n---\n# Log\n\n- eins\n\n## Ideen\n- x\n- neu\n\n# Ende\n');
  assert.equal(insertCapture(note, '- neu', 'after', '- eins'), '---\ntags: [a]\n---\n# Log\n\n- eins\n- neu\n\n## Ideen\n- x\n\n# Ende\n');
  assert.equal(insertCapture('Text\n', '- neu', 'after', '## Eingang'), '## Eingang\n- neu\nText\n');
});
