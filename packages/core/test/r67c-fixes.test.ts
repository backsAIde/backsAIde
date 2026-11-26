import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { csvCell, formatDate, inlineFields, parseBase, parseDate, parseDuration, weekOfYear, parseBoard, parseDql, parseFrontMatter, parseTasksQuery, renderTemplate } from '../src/index.js';
import { RISKY, auditedFiles, read, regexLiterals } from './regex-audit.js';

/** Own tests for the fixes of the independent review 6.7c (the review's own tests are review-6.7c-independent). */

const ms = (fn: () => unknown): number => {
  const t0 = Date.now();
  try {
    fn();
  } catch {
    /* only the time counts */
  }
  return Date.now() - t0;
};

test('R67C-1 audit: no native regex in the query, template, date and front matter code has a quantified group or a lazy quantifier', () => {
  const found: string[] = [];
  for (const f of auditedFiles(join(import.meta.dirname, '..', 'src'))) {
    for (const r of regexLiterals(read(f))) {
      // Character classes cannot backtrack: `[*?]` is no quantifier.
      const shape = r.replace(/\[(?:\\.|[^\]\\])*\]/g, 'C');
      if (RISKY.test(shape)) found.push(`${f.split(/[\\/]/).pop()}: ${r}`);
    }
  }
  assert.deepEqual(found, []);
  // The scanner finds the literals at all (a broken scan would pass the check above trivially).
  assert.ok(regexLiterals(read(join(import.meta.dirname, '..', 'src', 'frontmatter.ts'))).length >= 5);
});

test('R67C-1/2 fuzz: long runs of spaces, colons, quotes, brackets and line separators stay fast in every reader', () => {
  const runs = [' ', ':', '"', "'", '[', '(', '#', ' ', ': ', 'a ', '-', '1', '[a:: ', '{{', '<%'];
  for (const r of runs) {
    const long = r.repeat(Math.ceil(60_000 / r.length));
    const bait = `a${long}b`;
    const cases: [string, () => unknown][] = [
      ['parseBase', () => parseBase(bait)],
      ['parseBase key', () => parseBase(`k: ${bait}\nx${long}`)],
      ['front matter', () => parseFrontMatter(`---\nk: ${bait}\n${bait}: 1\n---\n`)],
      ['inline fields', () => inlineFields(`${bait}\n[k:: ${long}`)],
      ['board', () => parseBoard(`---\nkanban-plugin: basic\n---\n## ${bait}\n- ${bait}\n`)],
      ['dql', () => parseDql(`TABLE ${bait.slice(0, 7000)}`)],
      ['tasks', () => parseTasksQuery(`due before ${bait.slice(0, 7000)}\npath includes ${bait.slice(0, 7000)}`, Date.now())],
    ];
    for (const [what, fn] of cases) {
      const t = ms(fn);
      assert.ok(t < 400, `${what} with ${JSON.stringify(r)}: ${t} ms`);
    }
  }
});

test('template date markers with long runs stay fast', async () => {
  for (const r of [' ', ':', ' ', '+1d ']) {
    const long = r.repeat(Math.ceil(20_000 / r.length));
    const t0 = Date.now();
    await renderTemplate(`{{date${long}x}} {{time${long}:${long}}}`, { title: 't', path: 't.md', now: new Date(0) }, async () => '');
    assert.ok(Date.now() - t0 < 400, JSON.stringify(r));
  }
});

test('R67C-2: inline fields keep their meaning after the hand scan', () => {
  assert.deepEqual({ ...inlineFields('Text [a:: 1] und (b c::  zwei ) [kein: x] [d::]\nstatus:: offen\n- [x] e:: f') }, { a: '1', 'b c': 'zwei', d: '', status: 'offen', e: 'f' });
  assert.deepEqual({ ...inlineFields(`[a:: ${'x'.repeat(501)}]`) }, {});
  assert.deepEqual({ ...inlineFields(`[a:: ${' '.repeat(2000)}${'x'.repeat(500)}]`) }, { a: 'x'.repeat(500) });
});

test('R67C-6: front matter with U+2028, U+2029 or U+0085 in a value stays readable', () => {
  for (const ch of [' ', ' ', '\u0085']) {
    const fm = parseFrontMatter(`---\ntitle: a${ch}b\nstatus: open\n---\n`);
    assert.ok(fm.ok, JSON.stringify(ch));
    assert.equal(fm.properties.status, 'open');
  }
});

test('R67C-5: CSV cells: a formula start of the cell is neutralised, cells with separators are quoted', () => {
  // Review 6.8c: a quoted cell is never split by a spreadsheet, so its inside keeps its text (no apostrophe after `;`).
  assert.equal(csvCell('Bericht;=HYPERLINK(A1;A2)'), `"Bericht;=HYPERLINK(A1;A2)"`);
  assert.equal(csvCell('=1+1'), `'=1+1`);
  assert.equal(csvCell('  =1+1'), `'  =1+1`);
  assert.equal(csvCell('=a;b'), `"'=a;b"`);
  assert.equal(csvCell('a, -b'), `"a, -b"`);
  assert.equal(csvCell('a, @x'), `"a, @x"`);
  assert.equal(csvCell('a\t-1'), `"a\t-1"`);
  assert.equal(csvCell('a\n=x'), `"a\n=x"`);
  assert.equal(csvCell('Text'), 'Text');
  assert.equal(csvCell('2-3'), '2-3');
});

test('clean-room date code (6.8): week numbers after ISO 8601 and the locale rule, own tokenizer, ISO durations', () => {
  const at = (y: number, m: number, d: number): Date => new Date(y, m - 1, d, 12);
  // ISO 8601: week 1 holds 4 January; 3 January 2021 (Sunday) is still week 53 of 2020, 31 December 2024 week 1 of 2025.
  assert.deepEqual(weekOfYear(at(2021, 1, 3), 1, 4), { week: 53, year: 2020 });
  assert.deepEqual(weekOfYear(at(2021, 1, 4), 1, 4), { week: 1, year: 2021 });
  assert.deepEqual(weekOfYear(at(2024, 12, 31), 1, 4), { week: 1, year: 2025 });
  assert.deepEqual(weekOfYear(at(2026, 11, 19), 1, 4), { week: 47, year: 2026 });
  // English weeks: start Sunday, the week of 1 January is week 1 (27 December 2020 already belongs to 2021).
  assert.deepEqual(weekOfYear(at(2020, 12, 27), 0, 1), { week: 1, year: 2021 });
  assert.deepEqual(weekOfYear(at(2020, 12, 26), 0, 1), { week: 52, year: 2020 });
  assert.equal(formatDate(at(2021, 1, 3), 'GGGG-[W]WW', 'de'), '2020-W53');
  assert.equal(formatDate(at(2020, 12, 27), 'gggg [week] w', 'en'), '2021 week 1');
  assert.equal(parseDate('2020-W53', 'GGGG-[W]WW', 'de')?.getDate(), 28);
  // Tokenizer: brackets, backslash, longest token, long formats and their short forms.
  assert.equal(formatDate(at(2026, 3, 5), '[YYYY] \\YYYY DDDo MMMM', 'en'), 'YYYY YYYY 64th March');
  assert.equal(formatDate(at(2026, 3, 5), 'L | l | LL | ll', 'de'), '05.03.2026 | 5.3.2026 | 5. März 2026 | 5. März 2026');
  assert.equal(formatDate(at(2026, 3, 5), 'LL | ll', 'en'), 'March 5, 2026 | Mar 5, 2026');
  assert.equal(formatDate(at(2026, 3, 5), '[_ YYYY'), '[_ 2026');
  // Durations: ISO 8601 form, signs, decimal comma, order of designators.
  assert.deepEqual(parseDuration('P1Y2M3W4DT5H6M7S'), { months: 14, days: 25, ms: (5 * 3600 + 6 * 60 + 7) * 1000 });
  assert.deepEqual(parseDuration('-P1D'), { months: 0, days: -1, ms: 0 });
  assert.deepEqual(parseDuration('PT1,5H'), { months: 0, days: 0, ms: 5_400_000 });
  for (const bad of ['P1D1Y', 'P1H', '1D', 'PT1D', 'P1X']) assert.equal(parseDuration(bad), null, bad);
  // Linear: a long format with brackets and backslashes stays fast.
  const t0 = Date.now();
  formatDate(new Date(), '[['.repeat(100) + '\\'.repeat(100));
  assert.ok(Date.now() - t0 < 50);
});
