import { createHash } from 'node:crypto';
import { decodeEntities, htmlToMarkdown, htmlText, type Resolver } from './html.js';
import { readTar } from './tar.js';
import { ImportError, type Format, type SourceFile } from './types.js';
import { baseOf, cleanPath, dirOf, extOf, stripExt } from './paths.js';

/**
 * Formats in which one file holds many notes (Evernote, Roam, Simplenote, Standard Notes, Joplin JEX) or where the
 * notes need their own conversion (Google Keep, Notion, single HTML files). Each converter returns ordinary virtual files
 * (Markdown notes and attachments next to them); the normal pipeline then handles links, names and the report.
 */

export interface Expanded {
  format: Format;
  files: SourceFile[];
  /** Messages for the report line of the source file. */
  messages: string[];
  /** Set when nothing was taken over from this source file. */
  skipped?: string;
}

const MAX_TEXT = 400 * 1024 * 1024;
const utf8 = (d: Uint8Array): string => new TextDecoder('utf-8').decode(d).replace(/^﻿/, '');
const md5 = (d: Uint8Array): string => createHash('md5').update(d).digest('hex');

export const safeName = (s: string, fallback = 'Unbenannt'): string => {
  // 9.1.1: lookbehind in the last replace, so the trailing run is tried only from its start (ReDoS on long titles).
  const t = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\/:*?"<>|#^[\]]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/(?<![. ])[. ]+$/, '');
  return (t === '' ? fallback : t).slice(0, 120).trim() || fallback;
};

/** Gives every virtual path a unique spelling (also by case only). */
class Names {
  private readonly seen = new Set<string>();
  take(dir: string, name: string, ext: string): string {
    for (let n = 1; ; n++) {
      const p = `${dir === '' ? '' : `${dir}/`}${name}${n === 1 ? '' : ` (${n})`}${ext}`;
      if (!this.seen.has(p.toLowerCase())) {
        this.seen.add(p.toLowerCase());
        return p;
      }
    }
  }
}

const day = (ms: number | undefined): string | null => (ms === undefined || !Number.isFinite(ms) || ms <= 0 || ms > 8.64e15 ? null : new Date(ms).toISOString().slice(0, 10));

function frontMatter(o: { created?: number | undefined; updated?: number | undefined; tags?: string[] | undefined; source?: string | undefined; extra?: Record<string, string> | undefined }): string {
  const lines: string[] = [];
  const c = day(o.created);
  const u = day(o.updated);
  if (c) lines.push(`created: ${c}`);
  if (u) lines.push(`updated: ${u}`);
  const tags = [...new Set((o.tags ?? []).map((t) => t.trim().replace(/\s+/g, '-')).filter((t) => t !== ''))];
  if (tags.length > 0) lines.push(`tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]`);
  if (o.source && /^https?:\/\//i.test(o.source)) lines.push(`source: ${JSON.stringify(o.source)}`);
  for (const [k, v] of Object.entries(o.extra ?? {})) lines.push(`${k}: ${JSON.stringify(v)}`);
  return lines.length === 0 ? '' : `---\n${lines.join('\n')}\n---\n\n`;
}

const enc = (s: string): string => s.split('/').map(encodeURIComponent).join('/');
const te = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---------------------------------------------------------------- Evernote (ENEX)

function between(s: string, open: string, close: string, from = 0): { text: string; end: number } | null {
  const a = s.indexOf(open, from);
  if (a < 0) return null;
  const b = s.indexOf(close, a + open.length);
  if (b < 0) return null;
  return { text: s.slice(a + open.length, b), end: b + close.length };
}

const enexTime = (s: string | undefined): number | undefined => {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/.exec((s ?? '').trim());
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : undefined;
};

export function convertEnex(f: SourceFile): Expanded {
  if (f.data.length > MAX_TEXT) throw new ImportError('Die ENEX-Datei ist über 400 MB. Bitte in Evernote einzelne Notizbücher exportieren.');
  const s = utf8(f.data);
  if (!/<en-export[\s>]/.test(s.slice(0, 4096))) throw new ImportError('Keine gültige ENEX-Datei (kein en-export).');
  const book = safeName(stripExt(baseOf(f.path)), 'Evernote');
  const names = new Names();
  const files: SourceFile[] = [];
  const messages: string[] = [];
  let pos = 0;
  let count = 0;
  let encrypted = 0;
  let unresolved = 0;
  for (;;) {
    const a = s.indexOf('<note>', pos);
    if (a < 0) break;
    const b = s.indexOf('</note>', a);
    if (b < 0) throw new ImportError('ENEX-Datei ist abgeschnitten (</note> fehlt).');
    pos = b + 7;
    count++;
    const chunk = s.slice(a, b);
    const title = decodeEntities(between(chunk, '<title>', '</title>')?.text ?? '').trim();
    const stem = safeName(title);
    const notePath = names.take(book, stem, '.md');
    const noteDir = dirOf(notePath);
    const attDir = `${noteDir}/${stem}.Anhänge`;
    const res = new Map<string, { rel: string; name: string; mime: string }>();
    let rp = 0;
    for (;;) {
      const ra = chunk.indexOf('<resource>', rp);
      if (ra < 0) break;
      const rb = chunk.indexOf('</resource>', ra);
      if (rb < 0) break;
      rp = rb + 11;
      const r = chunk.slice(ra, rb);
      const d0 = r.indexOf('<data');
      const d1 = r.indexOf('>', d0);
      const d2 = r.indexOf('</data>', d1);
      if (d0 < 0 || d1 < 0 || d2 < 0) continue;
      const data = new Uint8Array(Buffer.from(r.slice(d1 + 1, d2), 'base64'));
      if (data.length === 0) continue;
      const mime = decodeEntities(between(r, '<mime>', '</mime>')?.text ?? 'application/octet-stream').trim();
      const fileName = decodeEntities(between(r, '<file-name>', '</file-name>')?.text ?? '').trim();
      const guessed = `anhang.${mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin'}`;
      const name = safeName(fileName === '' ? guessed : fileName, guessed);
      const hash = md5(data);
      if (res.has(hash)) continue;
      const rel = names.take(attDir, stripExt(name), extOf(name) === '' ? '' : `.${extOf(name)}`);
      files.push({ path: rel, data });
      res.set(hash, { rel: `${stem}.Anhänge/${baseOf(rel)}`, name: baseOf(rel), mime });
    }
    const raw = between(chunk, '<content>', '</content>')?.text ?? '';
    const enml = raw.includes('<![CDATA[') ? raw.slice(raw.indexOf('<![CDATA[') + 9, raw.lastIndexOf(']]>') < 0 ? undefined : raw.lastIndexOf(']]>')) : decodeEntities(raw);
    const resolver: Resolver = {
      media: (m) => {
        const hit = m.hash ? res.get(m.hash) : undefined;
        if (!hit) return null;
        return /^image\//i.test(hit.mime) ? `![${hit.name}](${enc(hit.rel)})` : `[${hit.name}](${enc(hit.rel)})`;
      },
      warn: (w) => {
        if (/Verschlüsselt/.test(w)) encrypted++;
        else unresolved++;
      },
    };
    const body = htmlToMarkdown(enml, resolver);
    const tags: string[] = [];
    for (let tp = 0; ; ) {
      const t = between(chunk, '<tag>', '</tag>', tp);
      if (!t) break;
      tags.push(decodeEntities(t.text));
      tp = t.end;
    }
    const source = decodeEntities(between(chunk, '<source-url>', '</source-url>')?.text ?? '').trim();
    const created = enexTime(between(chunk, '<created>', '</created>')?.text);
    const updated = enexTime(between(chunk, '<updated>', '</updated>')?.text);
    files.push({ path: notePath, data: te(`${frontMatter({ created, updated, tags, source })}${body}`), ...(updated ? { mtime: updated } : {}) });
  }
  if (count === 0) return { format: 'evernote', files: [], messages, skipped: 'ENEX-Datei enthält keine Notizen' };
  if (encrypted > 0) messages.push(`${encrypted} verschlüsselte Textstellen von Evernote wurden nicht übernommen`);
  if (unresolved > 0) messages.push(`${unresolved} Anhänge fehlten in der Quelle`);
  messages.push(`Evernote-Export mit ${count} Notizen`);
  return { format: 'evernote', files, messages };
}

// ---------------------------------------------------------------- Google Keep (Takeout)

interface KeepNote {
  title?: unknown;
  textContent?: unknown;
  listContent?: unknown;
  labels?: unknown;
  attachments?: unknown;
  isArchived?: unknown;
  isTrashed?: unknown;
  isPinned?: unknown;
  createdTimestampUsec?: unknown;
  userEditedTimestampUsec?: unknown;
}

export function looksLikeKeep(o: unknown): o is KeepNote {
  const k = o as KeepNote | null;
  return typeof k === 'object' && k !== null && !Array.isArray(k) && 'userEditedTimestampUsec' in k && ('textContent' in k || 'listContent' in k) && 'isTrashed' in k;
}

export function convertKeep(f: SourceFile, k: KeepNote, opts: { archived: boolean; trashed: boolean }): Expanded {
  const base = stripExt(baseOf(f.path));
  if (k.isTrashed === true && !opts.trashed) return { format: 'keep', files: [], messages: [], skipped: 'In Keep gelöscht (Papierkorb)' };
  if (k.isArchived === true && !opts.archived) return { format: 'keep', files: [], messages: [], skipped: 'In Keep archiviert' };
  const title = typeof k.title === 'string' && k.title.trim() !== '' ? k.title.trim() : base;
  const lines: string[] = [];
  if (typeof k.textContent === 'string' && k.textContent !== '') lines.push(k.textContent);
  if (Array.isArray(k.listContent)) {
    const items = (k.listContent as { text?: unknown; isChecked?: unknown }[]).filter((i) => i && typeof i.text === 'string');
    lines.push(items.map((i) => `- [${i.isChecked === true ? 'x' : ' '}] ${String(i.text).replace(/\n/g, ' ')}`).join('\n'));
  }
  const dir = dirOf(f.path);
  const atts: string[] = [];
  if (Array.isArray(k.attachments)) {
    for (const a of k.attachments as { filePath?: unknown; mimetype?: unknown }[]) {
      if (!a || typeof a.filePath !== 'string' || a.filePath === '') continue;
      const rel = enc(a.filePath);
      atts.push(typeof a.mimetype === 'string' && a.mimetype.startsWith('image/') ? `![${a.filePath}](${rel})` : `[${a.filePath}](${rel})`);
    }
  }
  if (atts.length > 0) lines.push(atts.join('\n\n'));
  const labels = Array.isArray(k.labels) ? (k.labels as { name?: unknown }[]).map((l) => String(l?.name ?? '')).filter((n) => n !== '') : [];
  const usec = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v / 1000) : undefined);
  const updated = usec(k.userEditedTimestampUsec);
  const text = `${frontMatter({ created: usec(k.createdTimestampUsec), updated, tags: labels, extra: k.isPinned === true ? { pinned: 'true' } : {} })}${lines.join('\n\n')}\n`;
  return { format: 'keep', files: [{ path: `${dir === '' ? '' : `${dir}/`}${stripExt(baseOf(f.path))}.md`, data: te(text), ...(updated ? { mtime: updated } : {}) }], messages: [`Keep-Notiz „${title}“ umgewandelt`] };
}

// ---------------------------------------------------------------- Roam Research (JSON)

interface RoamBlock {
  string?: unknown;
  uid?: unknown;
  children?: unknown;
  'create-time'?: unknown;
  'edit-time'?: unknown;
}
interface RoamPage extends RoamBlock {
  title?: unknown;
}

export function looksLikeRoam(o: unknown): o is RoamPage[] {
  return Array.isArray(o) && o.length > 0 && o.slice(0, 20).every((p) => typeof p === 'object' && p !== null && typeof (p as RoamPage).title === 'string');
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function roamDate(title: string): string | null {
  const m = /^(\w+) (\d{1,2})(?:st|nd|rd|th), (\d{4})$/.exec(title);
  const mi = m ? MONTHS.indexOf(m[1] ?? '') : -1;
  return m && mi >= 0 ? `${m[3]}-${String(mi + 1).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}` : null;
}

export function convertRoam(f: SourceFile, pages: RoamPage[]): Expanded {
  const book = safeName(stripExt(baseOf(f.path)), 'Roam');
  const names = new Names();
  const blocks = new Map<string, { text: string; page: string }>();
  const walk = (bs: unknown, page: string): void => {
    if (!Array.isArray(bs)) return;
    for (const b of bs as RoamBlock[]) {
      if (!b || typeof b !== 'object') continue;
      if (typeof b.uid === 'string' && typeof b.string === 'string') blocks.set(b.uid, { text: b.string, page });
      walk(b.children, page);
    }
  };
  for (const p of pages) walk(p.children, String(p.title));
  let external = 0;
  const line = (s: string): string => {
    let t = s;
    t = t.replace(/\(\(([A-Za-z0-9_-]{9})\)\)/g, (m, uid: string) => {
      const b = blocks.get(uid);
      return b ? `„${b.text.replace(/\n/g, ' ')} ([[${b.page}]])“` : m;
    });
    t = t.replace(/\{\{\[\[TODO\]\]\}\}\s*/g, '[ ] ').replace(/\{\{\[\[DONE\]\]\}\}\s*/g, '[x] ').replace(/\{\{(?:TODO|\[\[TODO\]\])\}\}/g, '[ ]');
    t = t.replace(/__([^_\n]+)__/g, '*$1*').replace(/\^\^([^^\n]+)\^\^/g, '**$1**');
    external += (t.match(/https:\/\/firebasestorage\.googleapis\.com\/[^\s)]+/g) ?? []).length;
    return t;
  };
  const render = (bs: unknown, depth: number, out: string[]): void => {
    if (!Array.isArray(bs)) return;
    for (const b of bs as RoamBlock[]) {
      if (!b || typeof b !== 'object' || typeof b.string !== 'string') continue;
      const text = line(b.string).split('\n');
      const todo = /^\[( |x)\] /.exec(text[0] ?? '');
      const first = todo ? `- ${text[0]}` : `- ${text[0]}`;
      out.push(`${'  '.repeat(depth)}${first}`);
      for (const extra of text.slice(1)) out.push(`${'  '.repeat(depth + 1)}${extra}`);
      render(b.children, depth + 1, out);
    }
  };
  const files: SourceFile[] = [];
  let skipped = 0;
  for (const p of pages) {
    const title = String(p.title).trim();
    if (title === '') {
      skipped++;
      continue;
    }
    const d = roamDate(title);
    const out: string[] = [];
    render(p.children, 0, out);
    const created = typeof p['create-time'] === 'number' ? p['create-time'] : undefined;
    const updated = typeof p['edit-time'] === 'number' ? p['edit-time'] : undefined;
    const path = d ? names.take(`${book}/Journale`, d, '.md') : names.take(book, safeName(title), '.md');
    files.push({ path, data: te(`${frontMatter({ created, updated })}${out.join('\n')}\n`), ...(updated ? { mtime: updated } : {}) });
  }
  const messages = [`Roam-Graph mit ${files.length} Seiten`];
  if (skipped > 0) messages.push(`${skipped} Seiten ohne Titel übersprungen`);
  if (external > 0) messages.push(`${external} Bilder/Dateien liegen bei Roam online (firebasestorage) und wurden nicht geladen, die Links blieben stehen`);
  messages.push('Hervorhebungen ^^x^^ wurden fett');
  return { format: 'roam', files, messages };
}

// ---------------------------------------------------------------- Simplenote / Standard Notes (JSON)

const isoMs = (v: unknown): number | undefined => {
  const t = typeof v === 'string' || typeof v === 'number' ? new Date(v).getTime() : NaN;
  return Number.isFinite(t) ? t : undefined;
};

export function convertSimplenote(f: SourceFile, j: { activeNotes?: unknown; trashedNotes?: unknown }, withTrash: boolean): Expanded {
  const names = new Names();
  const files: SourceFile[] = [];
  const messages: string[] = [];
  const each = (list: unknown, dir: string): void => {
    if (!Array.isArray(list)) return;
    for (const n of list as { content?: unknown; creationDate?: unknown; lastModified?: unknown; tags?: unknown }[]) {
      if (!n || typeof n.content !== 'string' || n.content.trim() === '') continue;
      const first = n.content.split('\n')[0]?.replace(/^#+\s*/, '') ?? '';
      const updated = isoMs(n.lastModified);
      files.push({ path: names.take(dir, safeName(first), '.md'), data: te(`${frontMatter({ created: isoMs(n.creationDate), updated, tags: Array.isArray(n.tags) ? n.tags.map(String) : [] })}${n.content.trimEnd()}\n`), ...(updated ? { mtime: updated } : {}) });
    }
  };
  const book = safeName(stripExt(baseOf(f.path)), 'Simplenote');
  each(j.activeNotes, book);
  const trashed = Array.isArray(j.trashedNotes) ? j.trashedNotes.length : 0;
  if (withTrash) each(j.trashedNotes, `${book}/Papierkorb`);
  else if (trashed > 0) messages.push(`${trashed} Notizen aus dem Simplenote-Papierkorb nicht übernommen`);
  messages.push(`Simplenote-Export mit ${files.length} Notizen`);
  return { format: 'simplenote', files, messages };
}

export function convertStandardNotes(f: SourceFile, j: { items?: unknown }): Expanded {
  const items = Array.isArray(j.items) ? (j.items as { content_type?: unknown; content?: unknown; created_at?: unknown; updated_at?: unknown; deleted?: unknown }[]) : [];
  const names = new Names();
  const book = safeName(stripExt(baseOf(f.path)), 'Standard Notes');
  const files: SourceFile[] = [];
  const messages: string[] = [];
  let locked = 0;
  for (const it of items) {
    if (!it || it.content_type !== 'Note' || it.deleted === true) continue;
    const c = it.content as { title?: unknown; text?: unknown } | string | undefined;
    if (typeof c === 'string') {
      locked++;
      continue;
    }
    const title = typeof c?.title === 'string' ? c.title : '';
    const updated = isoMs(it.updated_at);
    files.push({ path: names.take(book, safeName(title), '.md'), data: te(`${frontMatter({ created: isoMs(it.created_at), updated })}${typeof c?.text === 'string' ? c.text.trimEnd() : ''}\n`), ...(updated ? { mtime: updated } : {}) });
  }
  if (locked > 0) messages.push(`${locked} Notizen sind verschlüsselt, bitte den entschlüsselten Export wählen`);
  messages.push(`Standard-Notes-Export mit ${files.length} Notizen`);
  return { format: 'standardnotes', files, messages, ...(files.length === 0 ? { skipped: locked > 0 ? 'Verschlüsselter Export, bitte „Entschlüsselte Sicherung“ von Standard Notes verwenden' : 'Keine Notizen gefunden' } : {}) };
}

// ---------------------------------------------------------------- Joplin JEX (TAR)

export function convertJex(f: SourceFile): Expanded {
  const entries = readTar(f.data);
  interface Item {
    id: string;
    type: number;
    parent: string;
    title: string;
    body: string;
    created?: number | undefined;
    updated?: number | undefined;
    ext?: string | undefined;
    mime?: string | undefined;
    fileTitle?: string | undefined;
  }
  const items = new Map<string, Item>();
  const resourceFiles = new Map<string, Uint8Array>();
  for (const e of entries) {
    const p = cleanPath(e.path);
    if (!p) continue;
    if (/^resources\//.test(p)) {
      resourceFiles.set(stripExt(baseOf(p)), e.data);
      continue;
    }
    if (extOf(p) !== 'md') continue;
    const raw = utf8(e.data).replace(/\r\n/g, '\n');
    const cut = raw.lastIndexOf('\n\nid: ');
    const metaText = cut >= 0 ? raw.slice(cut + 2) : raw.startsWith('id: ') ? raw : '';
    const meta: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const l of metaText.split('\n')) {
      const i = l.indexOf(': ');
      if (i > 0) meta[l.slice(0, i)] = l.slice(i + 2).trim();
    }
    if (!meta.id || !/^[0-9a-f]{32}$/.test(meta.id)) continue;
    const content = cut >= 0 ? raw.slice(0, cut) : '';
    const nl = content.indexOf('\n');
    const title = (nl < 0 ? content : content.slice(0, nl)).trim();
    const body = nl < 0 ? '' : content.slice(nl + 1).replace(/^\n/, '');
    const t = (v: string | undefined): number | undefined => (v ? isoMs(v) : undefined);
    items.set(meta.id, { id: meta.id, type: Number(meta.type_), parent: meta.parent_id ?? '', title, body, created: t(meta.created_time), updated: t(meta.updated_time), ext: meta.file_extension, mime: meta.mime, fileTitle: nl < 0 ? title : title });
  }
  const names = new Names();
  const book = safeName(stripExt(baseOf(f.path)), 'Joplin');
  const folderPath = (id: string, guard = 0): string => {
    const it = items.get(id);
    if (!it || it.type !== 2 || guard > 50) return '';
    const up = it.parent === '' ? '' : folderPath(it.parent, guard + 1);
    return `${up === '' ? '' : `${up}/`}${safeName(it.title)}`;
  };
  const files: SourceFile[] = [];
  const resPath = new Map<string, string>();
  for (const it of items.values()) {
    if (it.type !== 4) continue;
    const data = resourceFiles.get(it.id);
    if (!data || data.length === 0) continue;
    const name = safeName(it.title === '' ? it.id : it.title, it.id);
    const withExt = it.ext && !name.toLowerCase().endsWith(`.${it.ext.toLowerCase()}`) ? `${name}.${it.ext}` : name;
    const path = names.take(`${book}/_resources`, stripExt(withExt), extOf(withExt) === '' ? '' : `.${extOf(withExt)}`);
    resPath.set(it.id, path);
    files.push({ path, data });
  }
  let notes = 0;
  let missing = 0;
  for (const it of items.values()) {
    if (it.type !== 1) continue;
    notes++;
    const dir = `${book}${folderPath(it.parent) === '' ? '' : `/${folderPath(it.parent)}`}`;
    const path = names.take(dir, safeName(it.title), '.md');
    const body = joplinLinks(it.body, (m, bang, label, id) => {
      const target = resPath.get(id);
      if (!target) {
        missing++;
        return m;
      }
      const rel = relPath(path, target);
      return `${bang}[${label}](${enc(rel)})`;
    });
    files.push({ path, data: te(`${frontMatter({ created: it.created, updated: it.updated })}${body}`), ...(it.updated ? { mtime: it.updated } : {}) });
  }
  const messages = [`Joplin-Export (JEX) mit ${notes} Notizen`];
  if (missing > 0) messages.push(`${missing} Verweise auf fehlende Anhänge blieben stehen`);
  return { format: 'jex', files, messages, ...(notes === 0 ? { skipped: 'JEX-Datei enthält keine Notizen' } : {}) };
}

/**
 * 9.1.1: linear replacement for `body.replace(/(!?)\[([^\]]*)\]\(:\/([0-9a-f]{32})\)/g, fn)` with the same matches
 * (the regex re-scanned from every "[" to the next "]", quadratic on a run of "["). Finds each `](:/<id>)` and
 * takes the first "[" after the previous "]" as the start of its label, like the regex's leftmost match.
 */
export function joplinLinks(body: string, fn: (m: string, bang: string, label: string, id: string) => string): string {
  let out = '';
  let last = 0;
  for (const m of body.matchAll(/\]\(:\/([0-9a-f]{32})\)/g)) {
    const close = m.index;
    if (close < last) continue;
    const lo = Math.max(body.lastIndexOf(']', close - 1) + 1, last);
    // Search only up to `close`: the ranges between two "]" do not overlap, so this stays linear (an unbounded indexOf
    // ran to the end of the text for every closer without a "[" before it).
    let open = -1;
    for (let i = lo; i < close && open < 0; i++) if (body.charCodeAt(i) === 91) open = i;
    if (open < 0 || open >= close) continue;
    const bang = open - 1 >= last && body[open - 1] === '!';
    const start = bang ? open - 1 : open;
    const end = close + m[0].length;
    out += body.slice(last, start) + fn(body.slice(start, end), bang ? '!' : '', body.slice(open + 1, close), m[1] ?? '');
    last = end;
  }
  return out + body.slice(last);
}

/** Relative path from the folder of `from` to `to` (both without leading slash). */
export function relPath(from: string, to: string): string {
  const a = dirOf(from).split('/').filter(Boolean);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array.from({ length: a.length - i }, () => '..'), ...b.slice(i)].join('/');
}

// ---------------------------------------------------------------- single HTML files

export function convertHtmlFile(f: SourceFile): Expanded {
  const s = utf8(f.data);
  if (f.data.length > MAX_TEXT) throw new ImportError('HTML-Datei ist zu groß.');
  const title = htmlText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(s)?.[0] ?? '');
  const body = htmlToMarkdown(s, {});
  const text = title !== '' && !/^#\s/.test(body) ? `# ${title}\n\n${body}` : body;
  return { format: 'html', files: [{ path: `${stripExt(f.path)}.md`, data: te(text), ...(f.mtime !== undefined ? { mtime: f.mtime } : {}) }], messages: ['HTML in Markdown umgewandelt'] };
}

// ---------------------------------------------------------------- Notion exports (HTML or Markdown & CSV)

const NOTION_ID = / [0-9a-f]{32}(?=$|\.|\/)/g;
const stripIds = (p: string): string => p.replace(NOTION_ID, '');

/** True if most paths carry Notion's 32-character page ids. */
export function looksLikeNotion(files: SourceFile[]): boolean {
  const docs = files.filter((f) => /\.(html|md|csv)$/i.test(f.path));
  return docs.length > 0 && docs.filter((f) => / [0-9a-f]{32}\.(html|md|csv)$/i.test(f.path)).length >= Math.max(1, Math.floor(docs.length / 2));
}

export function convertNotion(files: SourceFile[], note: (m: string) => void): { files: SourceFile[]; virtualOf: Map<string, string> } {
  const out: SourceFile[] = [];
  const virtualOf = new Map<string, string>();
  const names = new Names();
  const mapName = new Map<string, string>();
  // 1. final, id-free path for every file (collisions get a number)
  for (const f of files) {
    const p = cleanPath(f.path);
    if (!p) continue;
    const cleaned = stripIds(p);
    const ext = extOf(cleaned);
    const isDoc = ext === 'html' || ext === 'htm' || ext === 'md';
    const target = isDoc ? `${stripExt(cleaned)}.md` : cleaned;
    const dir = dirOf(target);
    const base = baseOf(target);
    const e = extOf(base);
    mapName.set(p, names.take(dir, e === '' ? base : base.slice(0, -(e.length + 1)), e === '' ? '' : `.${e}`));
  }
  const rewriteHref = (from: string, href: string): string => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return href;
    const [pathPart, ...rest] = href.split('#');
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathPart ?? '');
    } catch {
      return href;
    }
    const abs = [...dirOf(from).split('/').filter(Boolean), ...decoded.split('/')].reduce<string[]>((acc, seg) => {
      if (seg === '..') acc.pop();
      else if (seg !== '.' && seg !== '') acc.push(seg);
      return acc;
    }, []).join('/');
    const mapped = mapName.get(abs);
    if (!mapped) return href;
    return `${enc(relPath(mapName.get(from) ?? from, mapped))}${rest.length > 0 ? `#${rest.join('#')}` : ''}`;
  };
  for (const f of files) {
    const p = cleanPath(f.path);
    if (!p) {
      out.push(f);
      continue;
    }
    const target = mapName.get(p) ?? p;
    const ext = extOf(p);
    let data = f.data;
    if (ext === 'html' || ext === 'htm') {
      const s = utf8(f.data);
      const resolver: Resolver = { link: (h) => rewriteHref(p, h), media: ({ src, alt }) => (src && !/^[a-z][a-z0-9+.-]*:/i.test(src) ? `![${alt ?? ''}](${rewriteHref(p, src)})` : null), warn: note };
      const body = htmlToMarkdown(s.replace(/<header>[\s\S]*?<h1 class="page-title">([\s\S]*?)<\/h1>[\s\S]*?<\/header>/i, '<h1>$1</h1>'), resolver);
      data = te(body);
    } else if (ext === 'md') {
      data = te(utf8(f.data).replace(/\]\(([^)\s]+)\)/g, (m, h: string) => `](${rewriteHref(p, h)})`));
    }
    out.push({ ...f, path: target, data });
    virtualOf.set(target, f.path);
  }
  return { files: out, virtualOf };
}

// ---------------------------------------------------------------- entry point

export interface ExpandOptions {
  keepArchived?: boolean;
  keepTrashed?: boolean;
  simplenoteTrash?: boolean;
}

export interface Expansion {
  files: SourceFile[];
  /** virtual path -> source file it came from (only for converted files). */
  containerOf: Map<string, string>;
  info: Map<string, { format: Format; messages: string[]; skipped?: string }>;
  format?: Format;
  /** True if notes should keep their container folder (no "single top folder" removal). */
  keepRoot: boolean;
}

function tryJson(f: SourceFile): unknown {
  if (f.data.length > MAX_TEXT) return undefined;
  const head = utf8(f.data.subarray(0, 64)).trimStart();
  if (head[0] !== '{' && head[0] !== '[') return undefined;
  try {
    return JSON.parse(utf8(f.data));
  } catch {
    return undefined;
  }
}

/** Replaces container and special-format files by ordinary virtual files; everything else passes through unchanged. */
export function expandInput(input: SourceFile[], options: ExpandOptions = {}): Expansion {
  const exp: Expansion = { files: [], containerOf: new Map(), info: new Map(), keepRoot: false };
  const setFormat = (f: Format): void => {
    exp.format ??= f;
  };
  if (looksLikeNotion(input)) {
    const warnings: string[] = [];
    const n = convertNotion(input, (m) => warnings.push(m));
    exp.files = n.files;
    for (const [virtual, orig] of n.virtualOf) exp.containerOf.set(virtual, orig);
    for (const orig of new Set(n.virtualOf.values())) exp.info.set(orig, { format: 'notion', messages: [] });
    if (warnings.length > 0) {
      const first = [...exp.info.keys()][0];
      if (first) exp.info.get(first)?.messages.push(`${warnings.length} Hinweise beim Umwandeln der Notion-Seiten (z. B. eingebettete Bilder)`);
    }
    exp.format = 'notion';
    return exp;
  }
  // Keep: HTML copies next to a Keep JSON and Labels.txt are not notes of their own.
  const parsed = new Map<string, unknown>();
  const keepStems = new Set<string>();
  for (const f of input) {
    if (extOf(f.path) !== 'json') continue;
    const j = tryJson(f);
    if (j !== undefined) parsed.set(f.path, j);
    if (looksLikeKeep(j)) keepStems.add(stripExt(f.path));
  }
  const unsafe = (f: SourceFile): boolean => cleanPath(f.path) === null;
  const done = (f: SourceFile, e: Expanded): void => {
    setFormat(e.format);
    exp.info.set(f.path, { format: e.format, messages: e.messages, ...(e.skipped ? { skipped: e.skipped } : {}) });
    for (const v of e.files) {
      exp.containerOf.set(v.path, f.path);
      exp.files.push(v);
    }
    if (e.files.length > 0 && e.format !== 'keep' && e.format !== 'html') exp.keepRoot = true;
  };
  for (const f of input) {
    if (unsafe(f)) {
      exp.files.push(f);
      continue;
    }
    const ext = extOf(f.path);
    try {
      if (ext === 'enex') done(f, convertEnex(f));
      else if (ext === 'jex') done(f, convertJex(f));
      else if (ext === 'json' && parsed.has(f.path)) {
        const j = parsed.get(f.path);
        const o = j as { activeNotes?: unknown; trashedNotes?: unknown; items?: unknown };
        if (looksLikeKeep(j)) done(f, convertKeep(f, j, { archived: options.keepArchived === true, trashed: options.keepTrashed === true }));
        else if (looksLikeRoam(j)) done(f, convertRoam(f, j));
        else if (o && !Array.isArray(j) && (Array.isArray(o.activeNotes) || Array.isArray(o.trashedNotes))) done(f, convertSimplenote(f, o, options.simplenoteTrash === true));
        else if (o && !Array.isArray(j) && Array.isArray(o.items) && (o.items as { content_type?: unknown }[]).some((i) => i && i.content_type === 'Note')) done(f, convertStandardNotes(f, o));
        else exp.files.push(f);
      } else if ((ext === 'html' || ext === 'htm') && keepStems.has(stripExt(f.path))) {
        exp.info.set(f.path, { format: 'keep', messages: [], skipped: 'HTML-Kopie einer Keep-Notiz, die JSON-Datei wird übernommen' });
      } else if (ext === 'html' || ext === 'htm') done(f, convertHtmlFile(f));
      else if (keepStems.size > 0 && /(^|\/)Labels\.txt$/i.test(f.path)) exp.info.set(f.path, { format: 'keep', messages: [], skipped: 'Liste der Keep-Labels, die Labels stehen in den Notizen' });
      else exp.files.push(f);
    } catch (e) {
      exp.info.set(f.path, { format: 'markdown', messages: [], skipped: e instanceof ImportError ? e.message : `Datei nicht lesbar (${e instanceof Error ? e.message : String(e)})` });
    }
  }
  return exp;
}
