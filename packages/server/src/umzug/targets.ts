import {
  LinkResolver, ansichtToBase, baseOf, canvasOutline, embedKindOf, exportJsonCanvas, fieldOf, importJsonCanvas, noteName, parseFrontMatter, parsePinnwand, toCsv, toMarkdown,
  type BaseResult, type CanvasDoc, type NoteMeta, type PropertyValue,
} from '@backsaide/core';
import type { FileMeta } from '../vault/files.js';
import type { StoredNote } from '../storage/notes.js';
import type { ExportSet } from './collect.js';
import { PathSet, linkTarget, relativePath, safePath, safeSegment } from './paths.js';
import { rewriteMarkdown, type WikiRef } from './rewrite.js';

/**
 * The package layouts of the 6.8 exports, one per target, each after the target's own public documentation (sources in
 * docs/ENTWICKLUNG.md, section "Exporte und Umzug"). A plan is a list of entries; texts are made only when the stream
 * writes them, attachment bytes are read then too. Links are resolved like viewing, among the exported (readable) notes
 * only: a link to a hidden note is written exactly like a link to a missing one.
 *
 * - markdown: the notes as they are, own formats (.pinnwand, .ansicht) kept, attachments under "Anhänge/".
 * - obsidian: a vault folder; .pinnwand → .canvas (JSON Canvas 1.0), .ansicht → .base, attachments under "Anhänge/".
 * - logseq:   pages/ and journals/ (daily notes YYYY-MM-DD → journals/YYYY_MM_DD.md), assets/, every block a "- "
 *             bullet, properties as `key:: value` in the first block, folders as namespaces only where names clash.
 * - notion:   Markdown pages in their folders, views as CSV (Notion turns a CSV into a database), relative links.
 * - joplin:   "Markdown + front matter" directory: folders become notebooks, title/created/updated/tags in front matter.
 */

export type Target = 'markdown' | 'obsidian' | 'logseq' | 'notion' | 'joplin' | 'enex';
export const TARGETS: readonly Target[] = ['markdown', 'obsidian', 'logseq', 'notion', 'joplin', 'enex'];

export interface PackEntry {
  path: string;
  text?: () => string;
  file?: FileMeta;
}

export interface PackContext {
  set: ExportSet;
  /** The result of a view (.ansicht or .base text) with the person's rights, or null when it could not be computed. */
  view(note: StoredNote): BaseResult | null;
  /** The index metadata of a note (tags), when the export runs on the server. */
  meta?(note: StoredNote): NoteMeta | null;
  now: Date;
  version: string;
}

type Kind = 'md' | 'pinnwand' | 'ansicht' | 'base' | 'canvas' | 'other';

export function kindOf(path: string): Kind {
  const m = /\.(md|pinnwand|ansicht|base|canvas)$/i.exec(path);
  return m ? (m[1]?.toLowerCase() as Kind) : 'other';
}

const stem = (path: string): string => baseOf(path).replace(/\.[^.]+$/, '');
const dirOfPath = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const README = 'LIES-MICH.txt';

/** Unique attachment names (a second file with a taken name gets part of its hash). */
export function attachmentNames(files: Pick<FileMeta, 'hash' | 'name'>[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const sorted = [...files].sort((a, b) => a.hash.localeCompare(b.hash));
  const wanted = new Map(sorted.map((f) => [f.hash, safeSegment(f.name, 'Datei')] as const));
  // Names as uploaded come first; a second file with a taken name gets a suffix that no other file uses or wants
  // (review 6.8x, R68X-5: "a-<hash>.png" can also be a real file name).
  const reserved = new Set([...wanted.values()].map((n) => n.toLowerCase()));
  for (const f of sorted) {
    let name = wanted.get(f.hash) as string;
    if (taken.has(name.toLowerCase())) {
      const dot = name.lastIndexOf('.');
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : '';
      let n = 0;
      do {
        name = `${stem}-${f.hash.slice(0, 8)}${n > 0 ? `-${n}` : ''}${ext}`;
        n++;
      } while (taken.has(name.toLowerCase()) || reserved.has(name.toLowerCase()));
    }
    taken.add(name.toLowerCase());
    out.set(f.hash, name);
  }
  return out;
}

/** Everything the layouts share: the resolver over exported notes, attachments by hash and by name. */
class Shared {
  readonly resolver: LinkResolver;
  readonly byHash = new Map<string, FileMeta>();
  readonly byName = new Map<string, FileMeta>();
  readonly names: Map<string, string>;

  constructor(readonly ctx: PackContext, readonly attachDir: string) {
    this.resolver = new LinkResolver(ctx.set.notes.map((n) => n.path));
    this.names = attachmentNames(ctx.set.files);
    for (const f of [...ctx.set.files].sort((a, b) => a.hash.localeCompare(b.hash))) {
      this.byHash.set(f.hash, f);
      if (!this.byName.has(f.name.toLowerCase())) this.byName.set(f.name.toLowerCase(), f);
    }
  }

  attachPath(f: FileMeta): string {
    return `${this.attachDir}/${this.names.get(f.hash) ?? f.hash}`;
  }

  /** The attachment an embed or link names (by file name), or null. */
  fileOf(target: string): FileMeta | null {
    if (embedKindOf(target) === 'note') return null;
    return this.byName.get(baseOf(target.replace(/\\/g, '/')).toLowerCase()) ?? null;
  }

  attachmentEntries(): PackEntry[] {
    return this.ctx.set.files.map((f) => ({ path: this.attachPath(f), file: f }));
  }
}

/** Display text of a wiki link as the reading view shows it. */
function label(w: WikiRef): string {
  if (w.display !== null && w.display !== '' && !(w.embed && /^\d{1,4}(x\d{1,4})?$/.test(w.display))) return w.display;
  if (w.target === '') return w.subpath.replace(/^#\^?/, '');
  return `${w.target}${w.subpath ? ` > ${w.subpath.replace(/^#\^?/, '').replace(/#/g, ' > ')}` : ''}`;
}

/** Escapes text for a Markdown link label. */
const mdLabel = (s: string): string => s.replace(/([\\[\]])/g, '\\$1');

function readme(ctx: PackContext, title: string, lines: string[]): PackEntry {
  return {
    path: README,
    text: () => [
      `backsAIde: ${title}`, '='.repeat(11 + title.length), '',
      `Tresor: ${ctx.set.vaultName}${ctx.set.folder ? `, Ordner: ${ctx.set.folder}` : ''}`,
      `Erstellt: ${ctx.now.toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}`,
      `Programmversion: ${ctx.version}`,
      `Notizen: ${ctx.set.notes.length}, Anhänge: ${ctx.set.files.length}`, '',
      ...lines, '',
      'Die Datei enthält nur, was du lesen darfst. Sie ist NICHT verschlüsselt: bewahre sie sicher auf und lösche sie,',
      'wenn du sie nicht mehr brauchst.', '',
    ].join('\r\n'),
  };
}

/** A board as a JSON Canvas whose file cards point at the exported paths (or stay as written when not exported). */
function canvasFor(text: string, path: string, s: Shared, newPath: (p: string) => string | null): string {
  let doc: CanvasDoc;
  try {
    doc = /\.canvas$/i.test(path) ? importJsonCanvas(text) : parsePinnwand(text);
  } catch {
    return text;
  }
  for (const n of doc.nodes) {
    const file = fieldOf(n, 'datei');
    if (typeof file !== 'string' || file === '') continue;
    const note = s.resolver.resolve(`/${file}`, path);
    const att = note ? null : s.fileOf(file);
    const to = note ? newPath(note) : att ? s.attachPath(att) : null;
    if (to) n.fields = n.fields.map(([k, v]) => [k, k === 'datei' ? to : v]);
  }
  return exportJsonCanvas(doc);
}

/** A board as a readable Markdown outline (for targets without boards). */
function boardOutline(n: StoredNote): string {
  try {
    const doc = /\.canvas$/i.test(n.path) ? importJsonCanvas(n.content) : parsePinnwand(n.content);
    return `# ${stem(n.path)}\n\n${canvasOutline(doc)}\n`;
  } catch {
    return `# ${stem(n.path)}\n\n(Die Pinnwand ließ sich nicht lesen.)\n`;
  }
}

function viewMarkdown(n: StoredNote, ctx: PackContext): string {
  const r = ctx.view(n);
  return `# ${stem(n.path)}\n\n${r ? toMarkdown(r) : '(Die Ansicht ließ sich nicht berechnen.)\n'}`;
}

// ---------------------------------------------------------------------------------------------- Markdown, Obsidian

function planVault(ctx: PackContext, obsidian: boolean): PackEntry[] {
  const s = new Shared(ctx, 'Anhänge');
  const paths = new PathSet([README, s.attachDir]);
  const map = new Map<string, string>();
  for (const n of ctx.set.notes) {
    let p = safePath(n.path);
    if (p.split('/')[0]?.toLowerCase() === s.attachDir.toLowerCase()) p = `Notizen/${p}`;
    if (obsidian) p = p.replace(/\.pinnwand$/i, '.canvas').replace(/\.ansicht$/i, '.base');
    map.set(n.path, paths.claim(p));
  }
  const newPath = (p: string): string | null => map.get(p) ?? null;
  const entries: PackEntry[] = [
    readme(ctx, obsidian ? 'Umzug nach Obsidian' : 'Export als Markdown', obsidian
      ? ['Entpacke die ZIP-Datei und öffne den Ordner in Obsidian mit „Ordner als Tresor öffnen“.', 'Pinnwände sind JSON-Canvas-Dateien (.canvas), Ansichten Bases (.base), Anhänge liegen im Ordner „Anhänge“.']
      : ['Jede Notiz ist eine Markdown-Datei (.md) in ihrem Ordner, Pinnwände (.pinnwand) und Ansichten (.ansicht)', 'bleiben in den eigenen Formaten von backsAIde. Anhänge liegen im Ordner „Anhänge“.']),
  ];
  for (const n of ctx.set.notes) {
    const at = map.get(n.path) as string;
    const kind = kindOf(n.path);
    entries.push({
      path: at,
      text: () => {
        if (obsidian && (kind === 'pinnwand' || kind === 'canvas')) return canvasFor(n.content, n.path, s, newPath);
        if (obsidian && kind === 'ansicht') {
          try {
            return ansichtToBase(n.content);
          } catch {
            return '';
          }
        }
        if (kind !== 'md') return n.content;
        return rewriteMarkdown(n.content, {
          wiki: (w) => {
            const file = s.fileOf(w.target);
            if (file && !s.resolver.resolve(w.target, n.path)) {
              const name = s.names.get(file.hash) as string;
              return name === baseOf(w.target) ? null : `${w.embed ? '!' : ''}[[${name}${w.subpath}${w.display !== null ? `|${w.display}` : ''}]]`;
            }
            if (!obsidian) return null;
            const to = w.target === '' ? null : s.resolver.resolve(w.target, n.path);
            const kindTo = to ? kindOf(to) : 'md';
            if (!to || (kindTo !== 'pinnwand' && kindTo !== 'ansicht')) return null;
            return `${w.embed ? '!' : ''}[[${map.get(to)}${w.subpath}${w.display !== null ? `|${w.display}` : ''}]]`;
          },
          attachment: (a) => {
            const f = s.byHash.get(a.hash);
            return f ? `${a.embed ? '!' : ''}[${a.text}](${linkTarget(relativePath(at, s.attachPath(f)))})` : null;
          },
        });
      },
    });
  }
  return [...entries, ...s.attachmentEntries()];
}

// ---------------------------------------------------------------------------------------------- Logseq

const DAILY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The journal title Logseq shows by default (`:journal/page-title-format "MMM do, yyyy"`), e.g. "Nov 19th, 2026". */
export function logseqJournalTitle(y: string, m: string, d: string): string {
  const day = Number(d);
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  return `${MONTHS[Number(m) - 1] ?? m} ${day}${suffix}, ${y}`;
}

/** File name of a page in the `:triple-lowbar` format: `/` becomes `___`, other unsafe characters percent-encoded. */
export function logseqFileName(page: string): string {
  const enc = page.split('/').map((part) => part.replace(/[<>:"\\|?*%\u0000-\u001f]|^\.|\.$/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)).join('___');
  return safeSegment(`${enc}.md`);
}

/** A property value as Logseq writes it (one line, lists comma-separated). */
function logseqValue(v: PropertyValue): string {
  if (Array.isArray(v)) return v.map(logseqValue).filter((x) => x !== '').join(', ');
  return v === null ? '' : String(v).replace(/[\r\n]+/g, ' ').trim();
}

/** Markdown as a Logseq outline: every block a `- ` bullet, lists keep their nesting (tabs), continuation lines indented. */
export function toLogseqOutline(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  // `[\s\S]*`: with `.*` a `\r` at the end backtracked over the spaces (review 6.8b, R68B-1).
  const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+([\s\S]*)$/;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (line.trim() === '') {
      i++;
      continue;
    }
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const mark = fence[1] as string;
      out.push(`- ${line.trim()}`);
      i++;
      while (i < lines.length) {
        const l = lines[i] as string;
        out.push(`  ${l}`);
        i++;
        if (l.trim().startsWith(mark[0]?.repeat(mark.length) ?? mark) && l.trim().replace(/[`~]/g, '') === '') break;
      }
      continue;
    }
    if (LIST.test(line)) {
      while (i < lines.length && (lines[i] as string).trim() !== '') {
        const l = lines[i] as string;
        const m = LIST.exec(l);
        if (m) {
          const ws = m[1] ?? '';
          const level = (ws.match(/\t/g)?.length ?? 0) + Math.floor(ws.replace(/\t/g, '').length / 2);
          out.push(`${'\t'.repeat(level)}- ${m[3] ?? ''}`);
        } else out.push(`${'\t'.repeat(Math.max(0, Math.floor(l.length - l.trimStart().length) / 2))}  ${l.trim()}`);
        i++;
      }
      continue;
    }
    // A paragraph, heading, quote or table: one block, its further lines indented under the bullet.
    const block: string[] = [];
    while (i < lines.length && (lines[i] as string).trim() !== '' && !(block.length > 0 && (LIST.test(lines[i] as string) || /^ {0,3}(`{3,}|~{3,})/.test(lines[i] as string) || /^#{1,6}\s/.test(lines[i] as string)))) {
      block.push(lines[i] as string);
      i++;
      if (/^#{1,6}\s/.test(block[0] as string)) break;
    }
    out.push(`- ${block[0]}`, ...block.slice(1).map((l) => `  ${l}`));
  }
  return out.join('\n');
}

function planLogseq(ctx: PackContext): PackEntry[] {
  const s = new Shared(ctx, 'assets');
  // Page names: the note's name; folders become a namespace only where two notes share a name (any case).
  const count = new Map<string, number>();
  for (const n of ctx.set.notes) count.set(stem(n.path).toLowerCase(), (count.get(stem(n.path).toLowerCase()) ?? 0) + 1);
  const page = new Map<string, { title: string; file: string }>();
  const files = new PathSet([README]);
  for (const n of ctx.set.notes) {
    const name = stem(n.path);
    const d = DAILY.exec(name);
    if (d && kindOf(n.path) === 'md' && count.get(name.toLowerCase()) === 1) {
      page.set(n.path, { title: logseqJournalTitle(d[1] as string, d[2] as string, d[3] as string), file: files.claim(`journals/${d[1]}_${d[2]}_${d[3]}.md`) });
      continue;
    }
    const kindSuffix = kindOf(n.path) === 'pinnwand' || kindOf(n.path) === 'canvas' ? ' (Pinnwand)' : kindOf(n.path) === 'ansicht' || kindOf(n.path) === 'base' ? ' (Ansicht)' : '';
    const clash = (count.get(name.toLowerCase()) ?? 0) > 1 || kindSuffix !== '';
    let title = clash ? `${dirOfPath(n.path) ? `${dirOfPath(n.path)}/` : ''}${name}${kindSuffix}` : name;
    title = title.replace(/[\r\n]+/g, ' ');
    // Page names are unique without case in Logseq: a second one gets " (2)" in its title and file name.
    const base = title;
    for (let k = 2; files.has(`pages/${logseqFileName(title)}`); k++) title = `${base} (${k})`;
    page.set(n.path, { title, file: files.claim(`pages/${logseqFileName(title)}`) });
  }
  const entries: PackEntry[] = [readme(ctx, 'Umzug nach Logseq', [
    'Entpacke die ZIP-Datei in einen leeren Ordner und wähle ihn in Logseq mit „Add a graph“ (Ordner öffnen).',
    'Tagesnotizen (Name JJJJ-MM-TT) liegen in „journals“, alle anderen Seiten in „pages“, Anhänge in „assets“.',
    'Eigenschaften stehen als „name:: wert“ im ersten Block. Gleichnamige Notizen tragen ihren Ordner im Seitennamen.',
  ])];
  for (const n of ctx.set.notes) {
    const p = page.get(n.path) as { title: string; file: string };
    entries.push({
      path: p.file,
      text: () => {
        const kind = kindOf(n.path);
        if (kind === 'pinnwand' || kind === 'canvas') return toLogseqOutline(boardOutline(n));
        if (kind === 'ansicht' || kind === 'base') return toLogseqOutline(viewMarkdown(n, ctx));
        const fm = parseFrontMatter(n.content);
        const props: string[] = [];
        const name = stem(n.path);
        if (p.title !== name && !p.file.startsWith('journals/')) props.push(`title:: ${p.title}`);
        if (fm.present && fm.ok) {
          for (const [k, v] of Object.entries(fm.properties)) {
            const key = k.trim().toLowerCase().replace(/\s+/g, '-');
            if (!/^[\p{L}\p{N}_-]{1,100}$/u.test(key) || key === 'title') continue;
            const val = logseqValue(v);
            if (val !== '') props.push(`${key === 'aliases' ? 'alias' : key}:: ${val}`);
          }
        }
        const body = fm.present && fm.ok ? n.content.slice(fm.bodyStart) : n.content;
        const rewritten = rewriteMarkdown(body, {
          wiki: (w) => {
            const file = s.fileOf(w.target);
            const to = w.target === '' ? n.path : s.resolver.resolve(w.target, n.path);
            if (file && !to) return `${w.embed ? '!' : ''}[${mdLabel(label(w))}](../${linkTarget(s.attachPath(file))})`;
            if (!to) return w.embed ? `[[${w.target}]]` : null;
            const title = page.get(to)?.title ?? w.target;
            if (w.embed) return `{{embed [[${title}]]}}`;
            return `[[${title}]]`;
          },
          attachment: (a) => {
            const f = s.byHash.get(a.hash);
            return f ? `${a.embed ? '!' : ''}[${a.text}](../${linkTarget(s.attachPath(f))})` : null;
          },
        });
        const outline = toLogseqOutline(rewritten);
        return `${props.length ? `${props.join('\n')}\n\n` : ''}${outline}\n`;
      },
    });
  }
  return [...entries, ...s.attachmentEntries()];
}

// ---------------------------------------------------------------------------------------------- Notion, Joplin

/** Properties as a short list at the top (targets without a property block in Markdown). */
function propLines(props: Record<string, PropertyValue>): string {
  const lines = Object.entries(props).map(([k, v]) => `- **${mdLabel(k)}:** ${mdLabel(logseqValue(v))}`);
  return lines.length ? `${lines.join('\n')}\n\n` : '';
}

function yamlString(s: string): string {
  return JSON.stringify(s);
}

/** Joplin's date form in front matter (`1970-01-01 00:00:00Z`, interop_with_frontmatter). */
const joplinDate = (iso: string): string => iso.replace('T', ' ').replace(/\.\d{3}Z$/, 'Z');

function planPages(ctx: PackContext, joplin: boolean): PackEntry[] {
  const s = new Shared(ctx, 'Anhänge');
  const paths = new PathSet([README, s.attachDir]);
  const map = new Map<string, string>();
  for (const n of ctx.set.notes) {
    const kind = kindOf(n.path);
    let p = safePath(n.path).replace(/\.(pinnwand|canvas|base|ansicht)$/i, () => (kind === 'ansicht' || kind === 'base' ? (joplin ? ' (Ansicht).md' : '.csv') : ' (Pinnwand).md'));
    if (kind === 'other') p = `${p}.md`;
    if (p.split('/')[0]?.toLowerCase() === s.attachDir.toLowerCase()) p = `Notizen/${p}`;
    map.set(n.path, paths.claim(p));
  }
  const entries: PackEntry[] = [readme(ctx, joplin ? 'Umzug nach Joplin' : 'Umzug nach Notion', joplin
    ? ['Entpacke die ZIP-Datei. In Joplin: Datei, Importieren, „MD - Markdown + Front Matter (Directory)“ und den', 'entpackten Ordner wählen. Ordner werden Notizbücher; Titel, Datum und Tags stehen im Kopf jeder Notiz.']
    : ['In Notion: Einstellungen, Importieren, „Text und Markdown“ oder „ZIP“, diese ZIP-Datei wählen (Ordner bleiben', 'erhalten). Ansichten liegen als CSV-Dateien bei; Notion macht aus jeder eine Datenbank.'])];
  for (const n of ctx.set.notes) {
    const at = map.get(n.path) as string;
    const kind = kindOf(n.path);
    entries.push({
      path: at,
      text: () => {
        if (kind === 'ansicht' || kind === 'base') {
          if (!joplin) {
            const r = ctx.view(n);
            return r ? toCsv(r) : 'Hinweis\r\n"Die Ansicht ließ sich nicht berechnen."\r\n';
          }
          return frontJoplin(n, {}) + viewMarkdown(n, ctx);
        }
        if (kind === 'pinnwand' || kind === 'canvas') return (joplin ? frontJoplin(n, {}) : '') + boardOutline(n);
        const fm = parseFrontMatter(n.content);
        const body = fm.present && fm.ok ? n.content.slice(fm.bodyStart) : n.content;
        const rewritten = rewriteMarkdown(body, {
          wiki: (w) => {
            const file = s.fileOf(w.target);
            const to = w.target === '' ? null : s.resolver.resolve(w.target, n.path);
            if (file && !to) return `${w.embed && embedKindOf(w.target) === 'image' ? '!' : ''}[${mdLabel(label(w))}](${linkTarget(relativePath(at, s.attachPath(file)))})`;
            if (!to) return mdLabel(label(w));
            return `[${mdLabel(label(w))}](${linkTarget(relativePath(at, map.get(to) as string))})`;
          },
          attachment: (a) => {
            const f = s.byHash.get(a.hash);
            return f ? `${a.embed ? '!' : ''}[${a.text}](${linkTarget(relativePath(at, s.attachPath(f)))})` : null;
          },
        });
        const props = fm.present && fm.ok ? fm.properties : {};
        if (joplin) {
          const { tags, ...rest } = props;
          return `${frontJoplin(n, { tags })}${propLines(rest)}${rewritten.replace(/^\n+/, '')}`;
        }
        const hasTitle = /^\s*#\s/.test(rewritten);
        return `${hasTitle ? '' : `# ${stem(n.path)}\n\n`}${propLines(props)}${rewritten.replace(/^\n+/, '')}`;
      },
    });
  }
  return [...entries, ...s.attachmentEntries()];
}

/** Joplin front matter: the documented fields title, created, updated, tags; an empty line after it. */
function frontJoplin(n: StoredNote, extra: { tags?: PropertyValue | undefined }): string {
  const tags = Array.isArray(extra.tags) ? extra.tags : typeof extra.tags === 'string' ? extra.tags.split(/[,\s]+/) : [];
  const clean = tags.map((t) => String(t ?? '').replace(/^#/, '').trim()).filter((t) => t !== '');
  return ['---', `title: ${yamlString(noteName(n.path).replace(/\.(pinnwand|ansicht|base|canvas)$/i, ''))}`, `created: ${joplinDate(n.createdAt)}`, `updated: ${joplinDate(n.updatedAt)}`,
    ...(clean.length ? ['tags:', ...clean.map((t) => `  - ${yamlString(t)}`)] : []), '---', '', ''].join('\n');
}

/** The entries of a ZIP package (every target except ENEX, which is one XML file). */
export function plan(target: Exclude<Target, 'enex'>, ctx: PackContext): PackEntry[] {
  switch (target) {
    case 'markdown':
      return planVault(ctx, false);
    case 'obsidian':
      return planVault(ctx, true);
    case 'logseq':
      return planLogseq(ctx);
    case 'notion':
      return planPages(ctx, false);
    case 'joplin':
      return planPages(ctx, true);
  }
}
