import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { noteToEnml, noteToPlainText, parseNote, toCsv, toXlsxTable, type BaseResult } from '../src/index.js';

/**
 * Independent review 6.8b (core). Tests named "R68B-n" reproduce a finding and FAIL on the 6.8.0 candidate; tests named
 * "control" check that an attack is blocked and pass. The time limits are generous (linear code needs a few ms).
 */

const ms = (f: () => unknown): number => {
  const t = performance.now();
  f();
  return performance.now() - t;
};

// ---------------------------------------------------------------------------------------------- R68B-1

test('R68B-1a: parseNote (ENEX, DOCX, text export) is linear on a heading line with a long run of spaces', () => {
  const t = ms(() => parseNote(`# a${' '.repeat(20_000)}b`));
  assert.ok(t < 1000, `20 kB heading line took ${Math.round(t)} ms (HEADING regex, markdown.ts:51, backtracks quadratically)`);
});

test('R68B-1b: parseNote is linear on a table row followed by a line of spaces (table separator check)', () => {
  const t = ms(() => parseNote(`| a | b |\n|-${' '.repeat(20_000)}x`));
  assert.ok(t < 1000, `20 kB separator line took ${Math.round(t)} ms (TABLE_SEP regex, markdown.ts:55)`);
});

test('R68B-1c: parseNote is linear on web addresses that end in a long run of punctuation', () => {
  const text = Array.from({ length: 100 }, () => `https://x${'.'.repeat(2090)}a `).join('');
  const t = ms(() => parseNote(text));
  assert.ok(t < 1000, `${text.length} chars of addresses took ${Math.round(t)} ms (PUNCT_TAIL /[...]+$/, markdown.ts:293, ~24 ms per address)`);
});

test('R68B-1d: the 6.7c regex audit also covers the new export parser (export/markdown.ts)', () => {
  const audit = readFileSync(join(import.meta.dirname, 'regex-audit.ts'), 'utf8');
  assert.match(audit, /join\(root, 'export'/,'core/test/regex-audit.ts auditedFiles() does not include src/export/*.ts (attacker text from every note)');
});

// ---------------------------------------------------------------------------------------------- controls

test('control: ENML has no script, event attribute or javascript: link; CDATA-breaking text stays text', () => {
  const md = '<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](data:text/html,1) <img src=x onerror=alert(1)> ]]> &amp;\n\n![a](javascript:1)';
  const enml = noteToEnml(md, { resource: () => null });
  assert.ok(!/<script|<[^>]*\son\w+=|href="javascript|href="data|<img/i.test(enml), enml);
  assert.ok(enml.includes('&lt;script&gt;'));
});

test('control: plain text export keeps text and is linear on "[" and "`" runs', () => {
  assert.ok(ms(() => noteToPlainText('['.repeat(200_000), {})) < 1000);
  const ticks: string[] = [];
  for (let r = 1500; r >= 1; r--) ticks.push('`'.repeat(r));
  assert.ok(ms(() => parseNote(ticks.join(' '))) < 1000);
});

const result = (cells: string[]): BaseResult => ({
  view: { name: 'V', type: 'table' },
  columns: cells.map((_, i) => ({ id: `c${i}`, label: i === 0 ? '=HYPERLINK("http://x")' : `c${i}` })),
  rows: [{ path: 'a.md', cells: cells.map((s) => ({ t: 'text', text: s, v: s })) }],
  total: 1,
} as unknown as BaseResult);

test('control: CSV neutralises formulas in header and cells; XLSX writes no <f> element', () => {
  const r = result(['=1+1', '+A1', '-2', '@SUM(A1)', '\t=1', ' =1']);
  const csv = toCsv(r);
  for (const line of csv.split(/\r?\n/)) for (const cell of line.split(',')) assert.ok(!/^"?[=+\-@\t\r]/.test(cell.trimStart()) || /^"?'/.test(cell), `cell ${cell}`);
  const xlsx = new TextDecoder('latin1').decode(toXlsxTable(r, 'T'));
  assert.ok(!xlsx.includes('<f>') && !xlsx.includes('<f '), 'no formula element');
});
