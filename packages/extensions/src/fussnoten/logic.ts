/**
 * Footnotes of a note (Markdown footnote syntax: references `[^name]` in the text, definitions `[^name]: text` at the
 * start of a line, continued by indented lines; inline footnotes `^[text]`). Code blocks and inline code do not count.
 */
export interface Footnote {
  id: string;
  /** Line of the definition (0-based), or of the first reference when there is no definition. */
  line: number;
  text: string;
  refs: number[];
  defined: boolean;
  inline: boolean;
}

export function footnotes(text: string): Footnote[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const defs = new Map<string, { line: number; text: string }>();
  const refs = new Map<string, number[]>();
  const inline: Footnote[] = [];
  let fence: string | null = null;
  let current: string | null = null;
  lines.forEach((raw, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (f) {
      if (fence === null) fence = f[1]?.[0] ?? '`';
      else if (raw.trim().startsWith(fence)) fence = null;
      current = null;
      return;
    }
    if (fence !== null) return;
    const def = /^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(raw);
    if (def) {
      current = def[1] ?? '';
      if (!defs.has(current)) defs.set(current, { line: i, text: def[2] ?? '' });
      return;
    }
    if (current !== null && /^( {2,}|\t)\S/.test(raw)) {
      const d = defs.get(current);
      if (d) d.text = `${d.text} ${raw.trim()}`.trim();
      return;
    }
    current = null;
    const line = raw.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
    for (const m of line.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
      const id = m[1] ?? '';
      refs.set(id, [...(refs.get(id) ?? []), i]);
    }
    for (const m of line.matchAll(/\^\[([^\]]*)\]/g)) inline.push({ id: `inline-${inline.length + 1}`, line: i, text: m[1] ?? '', refs: [i], defined: true, inline: true });
  });
  const ids = [...new Set([...refs.keys(), ...defs.keys()])];
  const out: Footnote[] = ids.map((id) => {
    const d = defs.get(id);
    const r = refs.get(id) ?? [];
    return { id, line: d?.line ?? r[0] ?? 0, text: d?.text ?? '', refs: r, defined: d !== undefined, inline: false };
  });
  const order = (f: Footnote): number => f.refs[0] ?? f.line;
  return [...out, ...inline].sort((a, b) => order(a) - order(b));
}
