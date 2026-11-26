import { cleanCssClass, extractMeta, formatDate, parseFrontMatter, sanitizeCss } from '@backsaide/core';
import type { Snippet } from './workstate.js';

/**
 * Small pure helpers of 6.5: the line comparison of the file recovery ("show changes"), the text side of the note
 * composer (extract a selection), unlinked mentions, CSS snippets and `cssclasses`.
 */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

/** Line comparison (longest common subsequence; long texts compare only their changed middle part). */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  let pre = 0;
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
  let suf = 0;
  while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
  const xs = x.slice(pre, x.length - suf);
  const ys = y.slice(pre, y.length - suf);
  const out: DiffLine[] = x.slice(0, pre).map((text) => ({ kind: 'same', text }));
  if (xs.length * ys.length > 4_000_000) {
    // Too large to compare line by line in the page: all old lines out, all new lines in.
    out.push(...xs.map((text) => ({ kind: 'del' as const, text })), ...ys.map((text) => ({ kind: 'add' as const, text })));
  } else {
    const n = xs.length;
    const m = ys.length;
    const t = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * (m + 1) + j] = xs[i] === ys[j] ? (t[(i + 1) * (m + 1) + j + 1] as number) + 1 : Math.max(t[(i + 1) * (m + 1) + j] as number, t[i * (m + 1) + j + 1] as number);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (xs[i] === ys[j]) {
        out.push({ kind: 'same', text: xs[i] as string });
        i++;
        j++;
      } else if ((t[(i + 1) * (m + 1) + j] as number) >= (t[i * (m + 1) + j + 1] as number)) out.push({ kind: 'del', text: xs[i++] as string });
      else out.push({ kind: 'add', text: ys[j++] as string });
    }
    while (i < n) out.push({ kind: 'del', text: xs[i++] as string });
    while (j < m) out.push({ kind: 'add', text: ys[j++] as string });
  }
  out.push(...x.slice(x.length - suf).map((text) => ({ kind: 'same' as const, text })));
  return out;
}

/** What stays in the note after "extract selection" (Obsidian's setting: a link, an embed, or nothing). */
export type ExtractLeave = 'link' | 'embed' | 'none';

export function extractedText(text: string, from: number, to: number, linkTarget: string, leave: ExtractLeave): string {
  const put = leave === 'link' ? `[[${linkTarget}]]` : leave === 'embed' ? `![[${linkTarget}]]` : '';
  return text.slice(0, from) + put + text.slice(to);
}

/** The content of the new note of an extract or a "merge into a new note", with an optional template. */
export function composed(content: string, template: string | null, vars: { fromTitle: string; newTitle: string; date: Date }): string {
  if (!template) return content;
  // One pass with replacer functions (review 6.5c, R65C-9): `$&` or `$'` in the text stay text, and a title holding
  // `{{content}}` is never filled in again.
  const hasContent = /\{\{content\}\}/.test(template);
  const fill = template.replace(/\{\{(fromTitle|newTitle|content|date)(?::([^}]*))?\}\}/g, (_all: string, name: string, f: string | undefined) => {
    if (name === 'fromTitle') return vars.fromTitle;
    if (name === 'newTitle') return vars.newTitle;
    if (name === 'content') return content;
    return formatDate(vars.date, f ?? 'YYYY-MM-DD');
  });
  return hasContent ? fill : `${fill.replace(/\s*$/, '')}\n\n${content}`;
}

/**
 * Unlinked mentions in a note: names (and aliases) of other notes that appear as whole words in the text but are not
 * linked from it. Text in code, comments and links does not count.
 */
export function unlinkedMentions(path: string, text: string, others: readonly { path: string; aliases: string[] }[], linked: ReadonlySet<string>): { path: string; name: string; count: number }[] {
  const body = text.slice(parseFrontMatter(text).bodyStart).replace(/```[\s\S]*?```|`[^`\n]*`|%%[\s\S]*?%%|!?\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\)/g, ' ').toLowerCase();
  const out: { path: string; name: string; count: number }[] = [];
  for (const o of others) {
    if (o.path === path || linked.has(o.path)) continue;
    const names = [(o.path.split('/').pop() ?? o.path).replace(/\.md$/i, ''), ...o.aliases];
    for (const name of names) {
      const n = name.trim().toLowerCase();
      if (n.length < 3) continue;
      const re = new RegExp(`(^|[^\\p{L}\\p{N}_])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}_])`, 'gu');
      const count = body.match(re)?.length ?? 0;
      if (count > 0) {
        out.push({ path: o.path, name, count });
        break;
      }
    }
    if (out.length >= 100) break;
  }
  return out.sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
}

/** Turns the first unlinked mention of `name` in the body into a link `[[target|name as written]]` or `[[name]]`. */
export function linkMention(text: string, name: string, target: string): string {
  const start = parseFrontMatter(text).bodyStart;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}_\\[])(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=$|[^\\p{L}\\p{N}_\\]])`, 'iu');
  const body = text.slice(start);
  const m = re.exec(body);
  if (!m) return text;
  const at = start + m.index + (m[1]?.length ?? 0);
  const written = m[2] ?? name;
  const link = written.toLowerCase() === target.toLowerCase() ? `[[${written}]]` : `[[${target}|${written}]]`;
  return text.slice(0, at) + link + text.slice(at + written.length);
}

/** The CSS of the switched-on snippets, each sanitised again in the page (the server did it too). */
export function snippetCss(list: readonly Snippet[]): string {
  // The name stays out of the page CSS altogether (review 6.5, R65-5): a comment with it could be closed by the name.
  return list.filter((s) => s.on).map((s, i) => `/* snippet ${i + 1} */\n${sanitizeCss(s.css).css}`).join('\n');
}

/**
 * Class names a note asks for with `cssclasses` (and the old `cssclass`), cleaned; names the app itself uses for its
 * layout are left out, so a shared note cannot dress itself up as a dialog or cover the page.
 */
export function noteClasses(text: string, internal: ReadonlySet<string>): string[] {
  const props = extractMeta(text).properties;
  const raw: unknown[] = [];
  for (const [k, v] of Object.entries(props)) if (k.toLowerCase() === 'cssclasses' || k.toLowerCase() === 'cssclass') raw.push(...(Array.isArray(v) ? v : [v]));
  const out: string[] = [];
  for (const r of raw) for (const part of String(r ?? '').split(/[\s,]+/)) {
    const c = cleanCssClass(part);
    if (c && !internal.has(c) && !out.includes(c)) out.push(c);
  }
  return out.slice(0, 20);
}

let internalCache: { n: number; set: Set<string> } | null = null;

/** Every class name the app's own stylesheet uses (read once from the page's stylesheets). */
export function internalClasses(): Set<string> {
  const sheets = typeof document === 'undefined' ? 0 : document.styleSheets.length;
  if (internalCache?.n === sheets) return internalCache.set;
  const set = new Set<string>(['note', 'reading', 'overlay', 'dialog', 'menu', 'modal', 'shell', 'ws']);
  if (typeof document !== 'undefined') {
    for (const sheet of [...document.styleSheets]) {
      // The person's own snippets define the classes notes may ask for: they do not count as the app's.
      if ((sheet.ownerNode as Element | null)?.id === 'bsa-snippets') continue;
      try {
        for (const rule of [...sheet.cssRules]) for (const m of rule.cssText.matchAll(/\.(-?[A-Za-z_][A-Za-z0-9_-]*)/g)) if (m[1]) set.add(m[1]);
      } catch {
        /* a stylesheet that cannot be read */
      }
    }
  }
  internalCache = { n: sheets, set };
  return set;
}
