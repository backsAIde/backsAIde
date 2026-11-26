import { createHash } from 'node:crypto';
import { baseToAnsicht, canonicalPinnwand, fieldOf, importJsonCanvas, parsePinnwand, serializePinnwand, type CanvasDoc } from '@backsaide/core';
import { expandInput, type Expansion } from './containers.js';
import { convertCanvas, convertLogseq, decodeText, logseqBlocks, logseqTarget, sniffImage, withDate, type LogseqBlock } from './formats.js';
import { buildIndexes, rewriteLinks } from './links.js';
import { baseOf, cleanPath, dirOf, extOf, fitPath, PathSet, stripExt } from './paths.js';
import { ImportError, type Format, type ImportOptions, type ImportResult, type OutAttachment, type OutNote, type ReportEntry, type SourceFile } from './types.js';

export * from './types.js';
export { readZip, readZipAsync, DEFAULT_ZIP_LIMITS, WEB_ZIP_LIMITS } from './zip.js';
export { cleanPath } from './paths.js';

const MAX_NOTE = 5 * 1024 * 1024;
const MAX_ATTACHMENT = 50 * 1024 * 1024;
const NOTE_EXT = new Set(['md', 'markdown', 'txt']);
const SKIP_DIR = /(^|\/)(\.obsidian|\.trash|\.git|\.github|node_modules|\.stfolder|\.stversions|__MACOSX)(\/|$)/i;
const SKIP_FILE = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const sha256 = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');

/** A source file with the path it had in the export (the report names this one). */
interface Src extends SourceFile {
  orig: string;
}

/** A folder that holds one TextBundle: info.json plus text.md (or .markdown/.txt) next to each other. */
function textBundles(files: SourceFile[]): Map<string, string> {
  const names = new Set(files.map((f) => f.path));
  const bundles = new Map<string, string>();
  for (const f of files) {
    if (baseOf(f.path) !== 'info.json') continue;
    const dir = dirOf(f.path);
    for (const t of ['text.md', 'text.markdown', 'text.txt']) {
      const p = dir === '' ? t : `${dir}/${t}`;
      if (names.has(p)) {
        bundles.set(dir, p);
        break;
      }
    }
  }
  return bundles;
}

/** One common top folder (typical for a zipped vault) is removed so that notes do not all sit in one extra folder. */
function commonRoot(files: SourceFile[]): string | null {
  const first = files[0]?.path.split('/')[0];
  if (!first || files.some((f) => !f.path.includes('/') || f.path.split('/')[0] !== first)) return null;
  return /\.textbundle$/i.test(first) ? null : first;
}

export function detectFormat(files: SourceFile[]): Format {
  const paths = files.map((f) => f.path);
  if (paths.some((p) => /(^|\/)\.obsidian\//.test(p))) return 'obsidian';
  if (paths.some((p) => /(^|\/)logseq\/config\.edn$/.test(p))) return 'logseq';
  if (textBundles(files).size > 0) return 'textbundle';
  if (paths.some((p) => /(^|\/)_resources\//.test(p))) return 'joplin';
  return 'markdown';
}

/** The sum must match: every source file is imported, converted or skipped, exactly once. */
export function checkBalance(sourceCount: number, report: ReportEntry[]): void {
  const seen = new Set(report.map((r) => r.source));
  if (report.length !== sourceCount || seen.size !== sourceCount) throw new ImportError(`Bilanz stimmt nicht: ${sourceCount} Quelldateien, ${report.length} Berichtszeilen. Nichts wurde geschrieben.`);
}

/**
 * Containers and special formats (Evernote, Keep, Roam, Notion ...) first become ordinary files, the normal pipeline converts
 * them, and afterwards the report lines of one source file are merged again, so "one line per source file" stays true.
 */
export function convertExport(original: SourceFile[], options: ImportOptions = {}): ImportResult {
  const exp = expandInput(original, options);
  const res = convertPrepared(exp.files, options, exp);
  const origin = (p: string): string => exp.containerOf.get(p) ?? p;
  const groups = new Map<string, ReportEntry[]>();
  for (const e of res.report) {
    const key = origin(e.source);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const noteCount = new Map<string, number>();
  const attCount = new Map<string, number>();
  for (const n of res.notes) noteCount.set(origin(n.from), (noteCount.get(origin(n.from)) ?? 0) + 1);
  for (const a of res.attachments) attCount.set(origin(a.from), (attCount.get(origin(a.from)) ?? 0) + 1);
  const report: ReportEntry[] = [];
  const emitted = new Set<string>();
  const merge = (key: string): ReportEntry => {
    const list = groups.get(key) ?? [];
    const info = exp.info.get(key);
    const messages = info?.messages ?? [];
    if (list.length === 1 && list[0]) {
      const e = list[0];
      const note = [e.note, ...messages].filter((x) => x !== undefined && x !== '').join('; ');
      return { ...e, source: key, fate: messages.length > 0 && e.fate === 'imported' ? 'converted' : e.fate, ...(note !== '' ? { note } : {}) };
    }
    const skipped = list.filter((e) => e.fate === 'skipped');
    const notes = noteCount.get(key) ?? 0;
    const atts = attCount.get(key) ?? 0;
    if (notes === 0 && atts === 0) return { source: key, fate: 'skipped', note: info?.skipped ?? skipped.map((s) => s.note).filter(Boolean).join('; ') };
    const parts = [...messages, `${notes} Notizen, ${atts} Anhänge`];
    if (skipped.length > 0) parts.push(`${skipped.length} Teile übersprungen (${[...new Set(skipped.map((s) => s.note ?? ''))].join(', ')})`);
    return { source: key, fate: 'converted', note: parts.join('; ') };
  };
  for (const e of res.report) {
    const key = origin(e.source);
    if (emitted.has(key)) continue;
    emitted.add(key);
    report.push(merge(key));
  }
  // Source files that produced no virtual file at all (an empty or broken container).
  for (const [key, info] of exp.info) {
    if (emitted.has(key) || !info.skipped) continue;
    if (original.some((f) => f.path === key)) {
      emitted.add(key);
      report.push({ source: key, fate: 'skipped', note: info.skipped });
    }
  }
  const notes = res.notes.map((n) => ({ ...n, from: origin(n.from) }));
  const attachments = res.attachments.map((a) => ({ ...a, from: origin(a.from) }));
  checkBalance(original.length, report);
  return { ...res, notes, attachments, report };
}

function convertPrepared(input: SourceFile[], options: ImportOptions, exp: Expansion): ImportResult {
  const maxNote = options.maxNoteBytes ?? MAX_NOTE;
  const maxAtt = options.maxAttachmentBytes ?? MAX_ATTACHMENT;
  const report: ReportEntry[] = [];
  const warnings: string[] = [];

  // 1. Safe, unique source paths. A file whose path cannot be made safe is reported, not guessed at.
  const safe: Src[] = [];
  const sourceNames = new PathSet();
  for (const f of input) {
    const p = cleanPath(f.path);
    if (p === null) report.push({ source: f.path, fate: 'skipped', note: 'Unsicherer oder leerer Pfad' });
    else safe.push({ ...f, path: sourceNames.take(p), orig: f.path });
  }
  const sourceCount = input.length;
  const root = exp.keepRoot ? null : commonRoot(safe);
  const rooted: Src[] = root === null ? safe : safe.map((f) => ({ ...f, path: f.path.slice(root.length + 1) }));
  if (root !== null) warnings.push(`Oberster Ordner „${root}“ der Quelle wurde entfernt, die Notizen liegen direkt darunter.`);
  const format = options.format ?? exp.format ?? detectFormat(rooted);
  const bundles = textBundles(rooted);

  const notesOut: OutNote[] = [];
  const attOut: OutAttachment[] = [];
  const targets = new PathSet();
  const noteJobs: { f: Src; data: Uint8Array; target: string; kind: 'markdown' | 'logseq' | 'canvas' | 'ansicht'; extra: string[] }[] = [];
  const attachmentIndex = new Map<string, { hash: string; name: string; image: boolean }>();
  const notesBySource = new Map<string, string>();

  const attach = (f: Src, name = baseOf(f.path)): void => {
    if (f.data.length === 0) {
      report.push({ source: f.orig, fate: 'skipped', note: 'Leere Datei' });
      return;
    }
    if (f.data.length > maxAtt) {
      report.push({ source: f.orig, fate: 'skipped', note: `Datei über ${Math.round(maxAtt / 1048576)} MB, der Server nimmt sie nicht an` });
      return;
    }
    const hash = sha256(f.data);
    attOut.push({ hash, name, data: f.data, from: f.orig });
    attachmentIndex.set(f.path, { hash, name, image: sniffImage(f.data) });
    report.push({ source: f.orig, fate: 'imported', target: `Anhang ${name}` });
  };

  // 2. Sort every file into skipped / note / attachment.
  const bundleTexts = new Set(bundles.values());
  for (const f of rooted) {
    const name = baseOf(f.path);
    if (SKIP_DIR.test(f.path) || SKIP_FILE.test(f.path)) {
      report.push({ source: f.orig, fate: 'skipped', note: 'Programmdatei des Quellprogramms, nicht Teil der Notizen' });
      continue;
    }
    if (format === 'logseq' && /(^|\/)(logseq|whiteboards)\//.test(f.path)) {
      report.push({ source: f.orig, fate: 'skipped', note: /whiteboards\//.test(f.path) ? 'Whiteboard, wird nicht unterstützt' : 'Einstellungen oder Sicherung von Logseq' });
      continue;
    }
    if (name.startsWith('.')) {
      report.push({ source: f.orig, fate: 'skipped', note: 'Versteckte Datei' });
      continue;
    }
    if (bundles.has(dirOf(f.path)) && name === 'info.json') {
      report.push({ source: f.orig, fate: 'skipped', note: 'Beschreibungsdatei des TextBundle, nichts zu übernehmen' });
      continue;
    }
    if (bundleTexts.has(f.path)) {
      const dir = dirOf(f.path);
      const title = dir === '' ? stripExt(name) : stripExt(baseOf(dir));
      const parent = dirOf(dir);
      noteJobs.push({ f, data: f.data, target: `${parent === '' ? '' : `${parent}/`}${title}.md`, kind: 'markdown', extra: ['TextBundle als Notiz übernommen'] });
      continue;
    }
    const ext = extOf(name);
    if (NOTE_EXT.has(ext)) {
      const target = format === 'logseq' && ext === 'md' ? logseqTarget(f.path) : `${stripExt(f.path)}.md`;
      noteJobs.push({ f, data: f.data, target, kind: format === 'logseq' ? 'logseq' : 'markdown', extra: [] });
    } else if (ext === 'base') {
      // 6.8: an Obsidian base becomes an Ansicht (the app's own view format, converted one way); unreadable ones stay files.
      let view: string | null = null;
      try {
        view = baseToAnsicht(decodeText(f.data).text);
      } catch {
        view = null;
      }
      if (view !== null) noteJobs.push({ f, data: new TextEncoder().encode(view), target: `${stripExt(f.path)}.ansicht`, kind: 'ansicht', extra: ['Obsidian-Base in Ansicht umgewandelt'] });
      else attach(f);
    } else if (ext === 'canvas') {
      // 6.8: a valid JSON Canvas becomes a Pinnwand (the app's own board format, converted one way); else as before.
      const board = pinnwandOf(decodeText(f.data).text);
      if (board !== null) {
        noteJobs.push({ f, data: new TextEncoder().encode(board), target: `${stripExt(f.path)}.pinnwand`, kind: 'canvas', extra: ['Obsidian-Canvas in Pinnwand umgewandelt'] });
        continue;
      }
      let note: string | null = null;
      try {
        note = convertCanvas(f.data, stripExt(name), name);
      } catch {
        note = null;
      }
      if (note === null) {
        report.push({ source: f.orig, fate: 'skipped', note: 'Canvas-Datei nicht lesbar (kein gültiges JSON-Canvas)' });
        continue;
      }
      const extra = ['Canvas in lesbare Notiz umgewandelt'];
      // The original goes along as an attachment; the report line of the note covers this source file.
      if (f.data.length > 0 && f.data.length <= maxAtt) {
        const hash = sha256(f.data);
        attOut.push({ hash, name, data: f.data, from: f.orig });
        attachmentIndex.set(`${f.path}#original`, { hash, name, image: false });
      } else warnings.push(`${f.orig}: Canvas-Original zu groß für einen Anhang, nur die lesbare Notiz wurde übernommen`);
      noteJobs.push({ f, data: new TextEncoder().encode(note), target: `${stripExt(f.path)}.md`, kind: 'markdown', extra });
    } else attach(f);
  }

  // 3. Final note paths (safe length, unique) so that links can point at them.
  const finalTarget = new Map<string, string>();
  for (const job of noteJobs) {
    if (fitPath(job.target).cut) warnings.push(`${job.f.orig}: Pfad auf 300 Zeichen gekürzt`);
    const unique = targets.take(job.target);
    finalTarget.set(job.f.path, unique);
    notesBySource.set(job.f.path, unique);
  }
  const ctx = buildIndexes(notesBySource, attachmentIndex);
  const finalByLower = new Map<string, string>();
  for (const [source, target] of finalTarget) finalByLower.set(source.toLowerCase(), target);

  // Logseq block texts for ((block references)).
  const blocks = new Map<string, LogseqBlock>();
  if (format === 'logseq') for (const job of noteJobs) logseqBlocks(decodeText(job.data).text, stripExt(finalTarget.get(job.f.path) ?? ''), blocks);

  // 4. Convert the notes.
  for (const job of noteJobs) {
    const target = finalTarget.get(job.f.path) ?? job.target;
    if (job.data.length > maxNote) {
      report.push({ source: job.f.orig, fate: 'skipped', note: `Notiz über ${Math.round(maxNote / 1048576)} MB, der Server nimmt sie nicht an` });
      continue;
    }
    const changes = new Set<string>(job.extra);
    const noteWarnings: string[] = [];
    const decoded = decodeText(job.data);
    if (decoded.note) changes.add(decoded.note);
    let content = decoded.text;
    if (job.kind === 'logseq') content = convertLogseq(content, blocks, changes, noteWarnings, job.f.orig);
    if (job.kind === 'canvas') {
      // Review 6.8c: file cards name vault paths of the source; they point at the paths the notes get here.
      const r = retargetCards(content, finalByLower);
      if (r.moved > 0) {
        content = r.text;
        changes.add('Dateikarten auf die neuen Pfade gesetzt');
      }
    }
    if (job.kind !== 'canvas' && job.kind !== 'ansicht') {
      const linked = rewriteLinks(content, job.f.path, ctx);
      content = linked.text;
      linked.changes.forEach((c) => changes.add(c));
      noteWarnings.push(...linked.warnings);
    }
    if (extOf(job.f.path) === 'canvas') {
      const original = attachmentIndex.get(`${job.f.path}#original`);
      if (original) content = content.replace(/(Original: )(.+)$/m, (_m, p: string, n: string) => `${p}[${n}](bsa:${original.hash})`);
    }
    if (options.dates && job.f.mtime !== undefined && job.kind !== 'canvas' && job.kind !== 'ansicht') {
      content = withDate(content, job.f.mtime);
      changes.add('Änderungsdatum als Frontmatter');
    }
    const ext = extOf(job.f.path);
    if (ext !== 'md' && ext !== 'canvas') changes.add(`Dateiendung .${ext} zu .md`);
    const cleaned = cleanPath(job.f.orig) ?? job.f.orig;
    const expected = `${stripExt(root !== null ? cleaned.slice(root.length + 1) : cleaned)}.${job.kind === 'canvas' ? 'pinnwand' : job.kind === 'ansicht' ? 'ansicht' : 'md'}`;
    if (target !== expected && format !== 'logseq' && !bundleTexts.has(job.f.path)) changes.add(`Pfad angepasst (${job.f.orig} -> ${target})`);
    warnings.push(...noteWarnings);
    notesOut.push({ path: target, content, from: job.f.orig });
    report.push({ source: job.f.orig, fate: changes.size > 0 ? 'converted' : 'imported', target, ...(changes.size > 0 ? { note: [...changes].join('; ') } : {}) });
  }

  checkBalance(sourceCount, report);
  return { format, notes: notesOut, attachments: attOut, report, warnings };
}

export function formatReport(r: ImportResult): string {
  const n = (f: string): number => r.report.filter((e) => e.fate === f).length;
  const lines = [
    `Quelle erkannt als: ${r.format}`,
    `Quelldateien: ${r.report.length} = übernommen ${n('imported')} + umgewandelt ${n('converted')} + übersprungen ${n('skipped')}`,
    `Notizen: ${r.notes.length}, Anhänge: ${r.attachments.length}`,
  ];
  const skipped = r.report.filter((e) => e.fate === 'skipped');
  if (skipped.length > 0) lines.push('', 'Übersprungen:', ...skipped.map((e) => `  ${e.source}: ${e.note ?? ''}`));
  const converted = r.report.filter((e) => e.fate === 'converted');
  if (converted.length > 0) lines.push('', 'Umgewandelt:', ...converted.map((e) => `  ${e.source} -> ${e.target ?? ''}: ${e.note ?? ''}`));
  if (r.warnings.length > 0) lines.push('', 'Hinweise (nicht alles ließ sich übernehmen):', ...r.warnings.map((w) => `  ${w}`));
  return lines.join('\n');
}

/**
 * Points the file cards of a converted board at the final note paths (source path, compared without case, to the path
 * the note gets: `.txt` → `.md`, `.canvas` → `.pinnwand`, `.base` → `.ansicht`, top folder removed, unique names).
 * Cards of attachments and of files that are not part of the import stay as written.
 */
function retargetCards(board: string, finalByLower: Map<string, string>): { text: string; moved: number } {
  let doc: CanvasDoc;
  try {
    doc = parsePinnwand(board);
  } catch {
    return { text: board, moved: 0 };
  }
  let moved = 0;
  for (const n of doc.nodes) {
    const file = fieldOf(n, 'datei');
    if (fieldOf(n, 'art') !== 'datei' || typeof file !== 'string') continue;
    const to = finalByLower.get(file.toLowerCase());
    if (to === undefined || to === file) continue;
    n.fields = n.fields.map(([k, v]) => [k, k === 'datei' ? to : v]);
    moved++;
  }
  return { text: moved > 0 ? serializePinnwand(doc) : board, moved };
}

/** A JSON Canvas as a Pinnwand file, or null when it is none. */
function pinnwandOf(text: string): string | null {
  try {
    // Only a board this app can read again (review 6.8, R68-1); else the old conversion into a readable note.
    const board = serializePinnwand(importJsonCanvas(text));
    return canonicalPinnwand(board) === null ? null : board;
  } catch {
    return null;
  }
}
