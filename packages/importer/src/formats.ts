import { baseOf, extOf, stripExt } from './paths.js';

const text = (d: Uint8Array): string => new TextDecoder('utf-8').decode(d);

/** Adds `updated:` to the front matter (creating it) unless the note already has one. */
export function withDate(content: string, mtime: number): string {
  const day = new Date(mtime).toISOString().slice(0, 10);
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(content);
  if (m) return /^updated\s*:/m.test(m[1] ?? '') ? content : content.replace(/^---\r?\n/, `---\nupdated: ${day}\n`);
  return `---\nupdated: ${day}\n---\n\n${content}`;
}

// ---- Logseq -------------------------------------------------------------------------------------------------------

export interface LogseqBlock {
  text: string;
  page: string;
}

/** Target path of a Logseq file ("pages/a___b.md" -> "a/b.md", "journals/2026_11_08.md" -> "Journale/2026-11-08.md"). */
export function logseqTarget(source: string): string {
  const file = baseOf(source);
  if (/^journals\//.test(source)) return `Journale/${file.replace(/^(\d{4})_(\d{2})_(\d{2})/, '$1-$2-$3')}`;
  const raw = stripExt(file).replace(/___/g, '/');
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // not URL-encoded after all: keep the name as it is
  }
  return `${name}.md`;
}

const BLOCK_ID = /^\s*id::\s*([0-9a-f-]{36})\s*$/i;

/** Block texts by their id, from one Logseq page. */
export function logseqBlocks(content: string, page: string, into: Map<string, LogseqBlock>): void {
  const lines = content.split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = BLOCK_ID.exec(line);
    if (!m?.[1]) return;
    for (let j = i - 1; j >= 0; j--) {
      const above = lines[j] ?? '';
      if (/^\s*-\s+\S/.test(above)) {
        into.set(m[1].toLowerCase(), { text: above.replace(/^\s*-\s+/, '').replace(/^(TODO|DOING|DONE|NOW|LATER|WAITING)\s+/, ''), page });
        return;
      }
    }
  });
}

/** Logseq outline to Markdown: page properties to front matter, task markers to checkboxes, block references to quotes. */
export function convertLogseq(content: string, blocks: Map<string, LogseqBlock>, changes: Set<string>, warnings: string[], from: string): string {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const props: string[] = [];
  let start = 0;
  while (start < lines.length && /^[A-Za-z0-9_-]+::\s*\S/.test(lines[start] ?? '')) {
    const m = /^([A-Za-z0-9_-]+)::\s*(.*)$/.exec(lines[start] ?? '');
    if (m?.[1]) props.push(`${m[1]}: ${/[:#\[\]{},&*!|>'"%@`]/.test(m[2] ?? '') ? JSON.stringify(m[2] ?? '') : (m[2] ?? '')}`);
    start++;
  }
  const body = lines.slice(start).filter((l) => !BLOCK_ID.test(l));
  if (body.length !== lines.length - start) changes.add('Block-Kennungen entfernt');
  const ref = (id: string): string | null => {
    const b = blocks.get(id.toLowerCase());
    return b ? `${b.text} ([[${b.page}]])` : null;
  };
  const out = body.map((line) => {
    if (line.length > 5000) return line;
    let l = line.replace(/^(\s*)- (TODO|DOING|NOW|LATER|WAITING|IN-PROGRESS) /, (_m, ind: string) => `${ind}- [ ] `);
    l = l.replace(/^(\s*)- DONE /, (_m, ind: string) => `${ind}- [x] `);
    l = l.replace(/^(\s*)- (CANCELED|CANCELLED) (.*)$/, (_m, ind: string, _k: string, rest: string) => `${ind}- [x] ~~${rest}~~`);
    if (l !== line) changes.add('Aufgabenmarken in Kontrollkästchen umgewandelt');
    l = l.replace(/\{\{embed \(\(([0-9a-f-]{36})\)\)\}\}/gi, (m, id: string) => {
      const r = ref(id);
      if (r) {
        changes.add('Block-Verweise als Text eingefügt');
        return `> ${r}`;
      }
      warnings.push(`${from}: Block-Verweis nicht gefunden: ${id}`);
      return m;
    });
    l = l.replace(/\{\{embed \[\[([^\]]+)\]\]\}\}/g, (_m, page: string) => {
      changes.add('Einbettung einer Seite als Link');
      return `[[${page}]]`;
    });
    l = l.replace(/\(\(([0-9a-f-]{36})\)\)/gi, (m, id: string) => {
      const r = ref(id);
      if (r) {
        changes.add('Block-Verweise als Text eingefügt');
        return `„${r}“`;
      }
      warnings.push(`${from}: Block-Verweis nicht gefunden: ${id}`);
      return m;
    });
    if (/\{\{[a-z-]+/i.test(l)) warnings.push(`${from}: Logseq-Makro bleibt als Text stehen: ${l.trim().slice(0, 60)}`);
    return l;
  });
  if (props.length > 0) changes.add('Seiteneigenschaften als Frontmatter');
  return props.length > 0 ? `---\n${props.join('\n')}\n---\n\n${out.join('\n').replace(/^\n+/, '')}` : out.join('\n');
}

// ---- Obsidian Canvas (JSON Canvas) -----------------------------------------------------------------------------------

interface CanvasNode {
  id?: unknown;
  type?: unknown;
  text?: unknown;
  file?: unknown;
  url?: unknown;
  label?: unknown;
}
interface CanvasEdge {
  fromNode?: unknown;
  toNode?: unknown;
  label?: unknown;
}

const str = (x: unknown): string => (typeof x === 'string' ? x : '');

/** Readable note from a canvas file. Positions and sizes are not kept; the original file stays attached. */
export function convertCanvas(data: Uint8Array, name: string, originalLink: string): string | null {
  let doc: { nodes?: unknown; edges?: unknown };
  try {
    const parsed: unknown = JSON.parse(text(data));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    doc = parsed as { nodes?: unknown; edges?: unknown };
  } catch {
    return null;
  }
  const isObj = (x: unknown): boolean => typeof x === 'object' && x !== null;
  const nodes = (Array.isArray(doc.nodes) ? doc.nodes.filter(isObj) : []) as CanvasNode[];
  const edges = (Array.isArray(doc.edges) ? doc.edges.filter(isObj) : []) as CanvasEdge[];
  const label = new Map<string, string>();
  const parts: string[] = [`# ${name}`, '', `Aus einer Canvas-Datei umgewandelt (Lage und Größe der Karten gehen verloren). Original: ${originalLink}`, ''];
  nodes.forEach((n, i) => {
    const id = str(n.id) || String(i);
    const type = str(n.type);
    if (type === 'text') {
      label.set(id, `Karte ${i + 1}`);
      parts.push(`## Karte ${i + 1}`, '', str(n.text).trim(), '');
    } else if (type === 'file') {
      const f = str(n.file);
      label.set(id, f ? stripExt(baseOf(f)) : `Karte ${i + 1}`);
      parts.push(extOf(f) === 'md' || extOf(f) === '' ? `- [[${stripExt(f)}]]` : `- ${f}`);
    } else if (type === 'link') {
      label.set(id, str(n.url));
      parts.push(`- ${str(n.url)}`);
    } else if (type === 'group') {
      label.set(id, str(n.label) || `Gruppe ${i + 1}`);
      parts.push(`## Gruppe: ${str(n.label) || i + 1}`, '');
    } else {
      label.set(id, `Karte ${i + 1}`);
      parts.push(`- (unbekannte Kartenart ${type || '?'})`);
    }
  });
  if (edges.length > 0) {
    parts.push('', '## Verbindungen', '');
    for (const e of edges) parts.push(`- ${label.get(str(e.fromNode)) ?? str(e.fromNode)} → ${label.get(str(e.toNode)) ?? str(e.toNode)}${str(e.label) ? ` (${str(e.label)})` : ''}`);
  }
  return `${parts.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

// ---- helpers ----------------------------------------------------------------------------------------------------------

/** Text of a note: UTF-8, UTF-16 (with byte order mark) or, if the bytes are not valid UTF-8, Windows-1252. `note` says what was assumed. */
export function decode(d: Uint8Array): string {
  return decodeText(d).text;
}

export function decodeText(d: Uint8Array): { text: string; note?: string } {
  if (d.length >= 2 && d[0] === 0xff && d[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(d.subarray(2)), note: 'Zeichensatz UTF-16 umgewandelt' };
  if (d.length >= 2 && d[0] === 0xfe && d[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(d.subarray(2)), note: 'Zeichensatz UTF-16 umgewandelt' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(d) };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(d), note: 'Zeichensatz Windows-1252 angenommen (kein gültiges UTF-8)' };
  }
}

export function sniffImage(b: Uint8Array): boolean {
  const eq = (at: number, s: number[]): boolean => s.every((v, i) => b[at + i] === v);
  return (
    (b.length >= 8 && eq(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (b.length >= 3 && eq(0, [0xff, 0xd8, 0xff])) ||
    (b.length >= 6 && eq(0, [0x47, 0x49, 0x46, 0x38]) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) ||
    (b.length >= 12 && eq(0, [0x52, 0x49, 0x46, 0x46]) && eq(8, [0x57, 0x45, 0x42, 0x50]))
  );
}
