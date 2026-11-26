import { parseFrontMatter, propertyType, type PropertyType, type PropertyValue } from '@backsaide/core';

/**
 * The properties editor reads the front matter with the shared parser and writes it back in the form Obsidian's
 * property editor writes: one `key: value` per line, lists as `- item` lines, text quoted only when YAML needs it.
 */

export interface Prop {
  key: string;
  value: PropertyValue;
  type: PropertyType;
}

export function readProps(text: string): { ok: boolean; props: Prop[] } {
  const fm = parseFrontMatter(text);
  if (!fm.present) return { ok: true, props: [] };
  return { ok: fm.ok, props: Object.entries(fm.properties).map(([key, value]) => ({ key, value, type: propertyType(key, value) })) };
}

const PLAIN = /^[\p{L}\p{N}_][\p{L}\p{N}_ .,/()@+-]*$/u;

function scalar(v: PropertyValue): string {
  if (v === null) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return JSON.stringify(v);
  const s = v.replace(/[\r\n]+/g, ' ');
  // Plain text that YAML would read as something else (true, 12, null, a date) or that holds YAML signs gets quotes.
  // Also "1e5", "1." and "+3" would read back as numbers (review 6.7, R67-5).
  if (s !== '' && PLAIN.test(s) && !/^(true|false|yes|no|null|~)$/i.test(s) && !/^([-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?|0x[0-9a-fA-F]+)$/.test(s) && !/: |\s#/.test(s)) return s;
  return JSON.stringify(s);
}

const KEY = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,99}$/u;

export function validKey(k: string): boolean {
  return KEY.test(k.trim());
}

export function serializeProps(props: readonly Prop[]): string {
  const lines: string[] = [];
  for (const p of props) {
    const key = p.key.trim();
    if (!validKey(key)) continue;
    const k = /^[\p{L}\p{N}_-]+$/u.test(key) ? key : JSON.stringify(key);
    if (Array.isArray(p.value)) {
      if (p.value.length === 0) lines.push(`${k}: []`);
      else {
        lines.push(`${k}:`);
        for (const item of p.value) lines.push(`  - ${scalar(item)}`);
      }
    } else lines.push(`${k}: ${scalar(p.value)}`.trimEnd());
  }
  return lines.join('\n');
}

/** Replaces (or adds, or removes when empty) the front matter of a note. */
export function writeProps(text: string, props: readonly Prop[]): string {
  const fm = parseFrontMatter(text);
  const body = fm.present ? text.slice(fm.bodyStart) : text;
  const yaml = serializeProps(props);
  if (!yaml) return body;
  return `---\n${yaml}\n---\n${body}`;
}

/** Turns what was typed into the value of a property of the given type. */
export function parseInput(type: PropertyType, raw: string): PropertyValue {
  const s = raw.trim();
  if (type === 'number') {
    const n = Number(s.replace(',', '.'));
    return s === '' ? null : Number.isFinite(n) ? n : s;
  }
  if (type === 'checkbox') return s === 'true';
  if (type === 'list' || type === 'tags' || type === 'aliases') {
    const items = s.split(',').map((x) => x.trim()).filter(Boolean);
    return type === 'tags' ? items.map((t) => t.replace(/^#/, '')) : items;
  }
  return s === '' ? null : s;
}

export function displayValue(v: PropertyValue): string {
  if (v === null) return '';
  if (Array.isArray(v)) return v.map((x) => (x === null ? '' : String(x))).join(', ');
  return String(v);
}
