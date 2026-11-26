import { parseFrontMatter, type PropertyValue } from '../../frontmatter.js';
import { formatDate } from '../../datefmt.js';

/**
 * Small edits of a note's text for the views of 6.7: one property (table cell, Kanban column), one task's checkbox
 * (Tasks, Dataview TASK). Every edit changes only its own lines, so the server can apply it as a three-way merge or as
 * a Yjs change without touching what others type elsewhere in the note.
 */

const PLAIN = /^[\p{L}\p{N}_][\p{L}\p{N}_ .,/()@+-]*$/u;
/** What frontmatter.ts reads as a number (its `scalar`), and hexadecimal. */
const NUMBERISH = /^([-+]?(\d+(?:\.\d*)?|\.\d+)([eE][-+]?\d+)?|0x[0-9a-fA-F]+)$/;
export const PROPERTY_KEY = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,99}$/u;

/** A scalar as Obsidian's property editor writes it: quoted only when YAML would read it as something else. */
export function yamlScalar(v: PropertyValue): string {
  if (v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : JSON.stringify(String(v));
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return JSON.stringify(v.map((x) => (x === null ? '' : String(x))));
  // Line breaks of every kind (also U+2028, U+2029, U+0085) become a space: YAML reads them as line ends (R67C-6).
  const s = v.replace(/[\r\n\u2028\u2029\u0085]+/g, ' ');
  // Anything the front matter reader would take as a number (also "1e5", "1.", "+3") stays text by quoting (R67-5).
  if (s !== '' && PLAIN.test(s) && !/^(true|false|yes|no|null|~)$/i.test(s) && !NUMBERISH.test(s) && !/: |\s#/.test(s)) return s;
  return JSON.stringify(s);
}

function keyText(key: string): string {
  return /^[\p{L}\p{N}_-]+$/u.test(key) ? key : JSON.stringify(key);
}

function propertyLines(key: string, value: PropertyValue): string[] {
  const k = keyText(key);
  if (Array.isArray(value)) {
    if (value.length === 0) return [`${k}: []`];
    return [`${k}:`, ...value.map((x) => `  - ${yamlScalar(x)}`)];
  }
  return [`${k}: ${yamlScalar(value)}`.trimEnd()];
}

/**
 * Sets (or with `undefined` removes) one property in the front matter, changing only that property's lines; adds a
 * front matter when there is none. Null when the front matter cannot be read (it is left alone then).
 */
export function setNoteProperty(text: string, key: string, value: PropertyValue | undefined): string | null {
  const k = key.trim();
  if (!PROPERTY_KEY.test(k)) return null;
  const fm = parseFrontMatter(text);
  if (!fm.present) {
    if (value === undefined) return text;
    return `---\n${propertyLines(k, value).join('\n')}\n---\n${text}`;
  }
  if (!fm.ok) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const lines = text.slice(bom.length).split(/\r?\n/);
  const end = fm.lines - 1;
  // Find the key's line (as written: plain or quoted) and the lines that belong to it (indented or list items).
  let at = -1;
  for (let i = 1; i < end; i++) {
    const m = /^("([^"]*)"|'([^']*)'|[^\s#:][^:]*):(\s|$)/.exec(lines[i] ?? '');
    if (!m) continue;
    const name = m[2] ?? m[3] ?? (m[1] ?? '').trim();
    if (name === k || (at < 0 && name.toLowerCase() === k.toLowerCase())) {
      at = i;
      if (name === k) break;
    }
  }
  const next = value === undefined ? [] : propertyLines(k, value);
  if (at < 0) {
    if (value === undefined) return text;
    lines.splice(end, 0, ...next);
  } else {
    let stop = at + 1;
    while (stop < end && (/^\s+\S/.test(lines[stop] ?? '') || /^-(\s|$)/.test(lines[stop] ?? ''))) stop++;
    lines.splice(at, stop - at, ...next);
  }
  return bom + lines.join(nl);
}

const TASK_LINE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\].*)$/;

/**
 * Checks or unchecks the task on `line` (0-based) if that line still reads `expected` (else null: the note changed).
 * Like the Tasks plugin, checking a task written in its emoji format adds `✅ YYYY-MM-DD`, unchecking removes it.
 */
export function toggleTask(text: string, line: number, expected: string, done: boolean, now: Date = new Date()): string | null {
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const cur = lines[line];
  if (cur === undefined || cur !== expected) return null;
  const m = TASK_LINE.exec(cur);
  if (!m) return null;
  let rest = m[3] ?? '';
  const tasksFormat = /[📅⏳🛫🔁➕⏫🔼🔽🔺⏬]/u.test(rest);
  if (done) {
    if (tasksFormat && !/✅\s*\d{4}-\d{2}-\d{2}/u.test(rest)) rest = `${rest.trimEnd()} ✅ ${formatDate(now, 'YYYY-MM-DD')}`;
  } else rest = rest.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/u, '');
  lines[line] = `${m[1] ?? ''}${done ? 'x' : ' '}${rest}`;
  return lines.join(nl);
}
