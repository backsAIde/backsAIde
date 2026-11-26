/**
 * Front matter (Obsidian "properties"): the YAML block between two `---` lines at the very start of a note.
 * Only the subset Obsidian's property editor writes and reads is understood: scalars (text, number, boolean, null,
 * date, date and time), block lists (`- a`) and flow lists (`[a, b]`). Nested objects are kept as their raw text,
 * as Obsidian shows them as source only. Nothing here throws on bad input: a broken block yields `ok: false`.
 */

export type PropertyValue = string | number | boolean | null | PropertyValue[];

export interface FrontMatter {
  /** A front matter block exists (even an empty or broken one). */
  present: boolean;
  /** The block could be read. */
  ok: boolean;
  properties: Record<string, PropertyValue>;
  /** Number of lines the block takes, including both `---` lines (0 without front matter). */
  lines: number;
  /** Character offset where the body starts. */
  bodyStart: number;
}

const NONE: FrontMatter = { present: false, ok: true, properties: {}, lines: 0, bodyStart: 0 };
const MAX_KEYS = 500;

/** Splits the front matter off a note. */
export function parseFrontMatter(text: string): FrontMatter {
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  const offset = text.length - src.length;
  if (!/^---[ \t]*\r?\n/.test(src)) return NONE;
  const lines = src.split('\n');
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*\r?$/.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  if (end < 0) return NONE;
  const body = lines.slice(1, end).map((l) => l.replace(/\r$/, ''));
  let bodyStart = offset;
  for (let i = 0; i <= end; i++) bodyStart += (lines[i] ?? '').length + 1;
  bodyStart = Math.min(bodyStart, text.length);
  const parsed = parseYamlSubset(body);
  return { present: true, ok: parsed !== null, properties: parsed ?? {}, lines: end + 1, bodyStart };
}

function parseYamlSubset(lines: string[]): Record<string, PropertyValue> | null {
  const store: Record<string, PropertyValue> = {};
  // Own properties only (also for names like "__proto__"), so no key of a note can touch the object prototype.
  const out = new Proxy(store, { set: (t, k, v: PropertyValue) => (Object.defineProperty(t, k, { value: v, enumerable: true, writable: true, configurable: true }), true) });
  let i = 0;
  let keys = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (/^\s*(#[^\n]*)?$/.test(line)) {
      i++;
      continue;
    }
    const m = /^([^\s#:][^:]*|"[^"]*"|'[^']*'):(?:[ \t]+([^\n]*))?$/.exec(line);
    if (!m || /^\s/.test(line)) return null;
    const key = unquote((m[1] ?? '').trim());
    if (++keys > MAX_KEYS) return null;
    const rest = (m[2] ?? '').trim();
    i++;
    if (rest === '' || rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
      // A block list, a block scalar or a nested mapping follows (indented lines).
      const block: string[] = [];
      while (i < lines.length && (/^\s+\S/.test(lines[i] ?? '') || /^-(\s|$)/.test(lines[i] ?? '') || (lines[i] ?? '').trim() === '')) {
        if ((lines[i] ?? '').trim() === '' && !/^\s+\S/.test(lines[i + 1] ?? '') && !/^-(\s|$)/.test(lines[i + 1] ?? '')) break;
        block.push(lines[i] ?? '');
        i++;
      }
      if (rest.startsWith('|') || rest.startsWith('>')) {
        const texts = block.map((b) => b.trim());
        out[key] = rest.startsWith('|') ? texts.join('\n') : texts.join(' ').trim();
      } else if (block.length === 0) out[key] = null;
      else if (block.every((b) => /^\s*-(\s|$)/.test(b) || b.trim() === '')) {
        out[key] = block.filter((b) => b.trim() !== '').map((b) => scalar(b.replace(/^\s*-\s?/, '').trim()));
      } else out[key] = block.map((b) => b.replace(/^\s{2}/, '')).join('\n');
      continue;
    }
    if (rest.startsWith('[') && rest.endsWith(']')) {
      out[key] = splitFlow(rest.slice(1, -1)).map(scalar);
      continue;
    }
    out[key] = scalar(rest);
  }
  return store;
}

function splitFlow(s: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let depth = 0;
  for (const ch of s) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur.trim());
  return parts;
}

function unquote(s: string): string {
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    const inner = s.slice(1, -1);
    return s.startsWith("'") ? inner.replace(/''/g, "'") : inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
  }
  return s;
}

function scalar(raw: string): PropertyValue {
  const s = withoutComment(raw).trim();
  if (s.startsWith('"') || s.startsWith("'")) return unquote(raw.trim());
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null;
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^[-+]?(\d+(?:\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
  return s;
}

/** Type of a value as Obsidian's property editor names it (dates stay text with a date shape). */
export type PropertyType = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'tags' | 'aliases' | 'unknown';

export function propertyType(name: string, value: PropertyValue): PropertyType {
  const n = name.toLowerCase();
  if (n === 'tags' || n === 'tag') return 'tags';
  if (n === 'aliases' || n === 'alias') return 'aliases';
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(value)) return 'datetime';
    return 'text';
  }
  return 'unknown';
}

/**
 * A value without its trailing ` # comment` (white space, then `#`), in one scan: the regex it replaces backtracked
 * quadratically on long blank runs (review 6.7c audit).
 */
function withoutComment(raw: string): string {
  for (let i = 1; i < raw.length; i++) {
    if (raw.charCodeAt(i) === 35 && /\s/.test(raw[i - 1] ?? '')) {
      let j = i - 1;
      while (j > 0 && /\s/.test(raw[j - 1] ?? '')) j--;
      return raw.slice(0, j);
    }
  }
  return raw;
}
