import type { ServerResponse } from 'node:http';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { Service } from './service.js';
import type { Principal } from './app/vaults.js';
import { VERSION } from './version.generated.js';
import { canReadFileIn } from './umzug/collect.js';
import { claimPath, safePath } from './umzug/paths.js';
import { attachmentNames } from './umzug/targets.js';
import { EXPORT_LIMITS, claimExport } from './umzug/stream.js';

/**
 * The hand-over file: every note as a plain Markdown file in its folder, every attachment under "Anhänge/",
 * links to attachments rewritten to relative paths, so Obsidian and other programs read it as it is.
 * It is streamed piece by piece; a large store never sits in memory as a whole.
 */

const ATTACH_DIR = 'Anhänge';

// Review 6.8c (R68C-2): names come from the 6.8 cleaners (umzug/paths.ts: device names, bidi format controls, no
// backtracking patterns) and the de-duplication of the new packages, not from own copies.
export { attachmentNames };

/** A note path that every system can unpack: each part cleaned by `safeSegment`, never one of the export's own names. */
export function safeNotePath(path: string, taken: Set<string>): string {
  let out = safePath(/\.md$/i.test(path) ? path : `${path}.md`);
  if (!/\.md$/i.test(out)) out = `${out}.md`;
  if (out === 'LIES-MICH.txt' || out.split('/')[0] === ATTACH_DIR) out = `Notizen/${out}`;
  return claimPath(taken, out);
}

/** ZIP files without the 64-bit extension end at 4 GiB and 65535 entries; the stream says so instead of writing a broken file. */
export const EXPORT_MAX_BYTES = 4_000_000_000;
export const EXPORT_MAX_ENTRIES = 65_000;

/** Rewrites `![x](bsa:HASH)` and `[x](bsa:HASH)` to a path relative to the note's folder. Unknown hashes stay as they are. */
export function rewriteLinks(notePath: string, content: string, names: Map<string, string>): string {
  const depth = notePath.split('/').length - 1;
  const up = '../'.repeat(depth);
  // One pass from the left (review 6.8b, R68B-6: the regular expression it replaces was quadratic on runs of "[").
  // Same matches as `(!?)\[([^\]]*)\]\(bsa:([0-9a-f]{64})\)`: the text is everything after the first "[" that
  // follows the last "]" (or the last link) before "](bsa:".
  let out = '';
  let from = 0;
  let at = content.indexOf('](bsa:');
  let nextOpen = content.indexOf('[');
  while (at >= 0) {
    const hash = content.slice(at + 6, at + 70);
    const ok = /^[0-9a-f]{64}$/.test(hash) && content.charAt(at + 70) === ')';
    const close = content.lastIndexOf(']', at - 1);
    const lo = Math.max(from, close + 1);
    // The next "[" from a place that only moves right: found once, reused while it is still ahead.
    if (nextOpen !== -1 && nextOpen < lo) nextOpen = content.indexOf('[', lo);
    const open = nextOpen;
    const name = ok ? names.get(hash) : undefined;
    if (ok && open >= 0 && open < at && name) {
      const start = open > from && content.charAt(open - 1) === '!' ? open - 1 : open;
      out += `${content.slice(from, start)}${start < open ? '!' : ''}[${content.slice(open + 1, at)}](<${up}${ATTACH_DIR}/${name}>)`;
      from = at + 71;
      at = content.indexOf('](bsa:', from);
    } else {
      at = content.indexOf('](bsa:', at + 1);
    }
  }
  return out + content.slice(from);
}

function readme(serverId: string, notes: number, files: number): string {
  const when = new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
  return [
    'backsAIde: Übergabe deiner Notizen',
    '===================================',
    '',
    `Erstellt: ${when}`,
    `Server-ID: ${serverId}`,
    `Programmversion: ${VERSION}`,
    `Notizen: ${notes}, Anhänge: ${files}`,
    '',
    'Jede Notiz ist eine normale Markdown-Datei (.md) in ihrem Ordner. Anhänge liegen im Ordner „Anhänge“,',
    'die Verweise in den Notizen zeigen dorthin. Den entpackten Ordner kannst du direkt in Obsidian öffnen',
    '(„Ordner als Tresor öffnen“) oder in jedes andere Programm übernehmen, das Markdown liest.',
    '',
    'Die Datei ist NICHT verschlüsselt. Bewahre sie sicher auf und lösche sie, wenn du sie nicht mehr brauchst.',
    '',
  ].join('\r\n');
}

/** True when the response drained, false when it closed or the deadline came first. */
function drained(res: ServerResponse, deadline: number): Promise<boolean> {
  return new Promise<boolean>((r) => {
    let settled = false;
    const done = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      r(ok);
    };
    const timer = setTimeout(() => done(false), Math.max(0, Math.min(deadline, Date.now() + EXPORT_LIMITS.idleMs) - Date.now()));
    // Does not keep the process alive on its own (a server has its sockets; a stopped one need not wait 10 minutes).
    timer.unref();
    res.once('drain', () => done(true));
    res.once('close', () => done(false));
  });
}

/**
 * Streams the hand-over ZIP of one vault into the response: the notes the person may read (as an Obsidian vault folder)
 * and the attachments of that vault the person may read. Nothing else of the server goes into it.
 */
export async function streamExport(service: Service, res: ServerResponse, vaultId: string, who: Principal | null): Promise<void> {
  // Review 6.8b (R68B-6): the old route counts as an export like the new ones (one per person, two on the server) and
  // ends at the same deadline, also for a client that stopped reading.
  const release = who ? claimExport(who.userId) : () => undefined;
  if (!release) {
    res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'export_busy' }));
    return;
  }
  try {
    await writeHandOver(service, res, vaultId, who, Date.now() + EXPORT_LIMITS.maxMs);
  } finally {
    release();
  }
}

async function writeHandOver(service: Service, res: ServerResponse, vaultId: string, who: Principal | null, deadline: number): Promise<void> {
  const notes = service.notes.list(who, vaultId);
  // As strict as the new exports: the upload folder and every note of this vault that uses the file must be readable.
  const metas = service.vaults.filesOf(vaultId).filter((f) => !who || canReadFileIn(service, who, vaultId, f.hash));
  const total = notes.reduce((n, x) => n + Buffer.byteLength(x.content), 0) + metas.reduce((n, m) => n + m.size, 0);
  if (total > EXPORT_MAX_BYTES || notes.length + metas.length + 1 > EXPORT_MAX_ENTRIES) {
    const text = JSON.stringify({ error: 'export_too_large', bytes: total, entries: notes.length + metas.length });
    res.writeHead(507, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(text);
    return;
  }
  const names = attachmentNames(metas);
  const taken = new Set<string>(['lies-mich.txt']);
  const stamp = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'content-type': 'application/zip',
    'content-disposition': `attachment; filename="backsAIde-Uebergabe-${stamp}.zip"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  let failed: Error | null = null;
  const zip = new Zip((err, chunk, final) => {
    if (err) {
      failed = err;
      res.destroy(err);
      return;
    }
    res.write(Buffer.from(chunk));
    if (final) res.end();
  });
  const addText = (name: string, text: string): void => {
    const entry = new ZipDeflate(name, { level: 6 });
    zip.add(entry);
    entry.push(new TextEncoder().encode(text), true);
  };
  addText('LIES-MICH.txt', readme(service.devices.serverId, notes.length, metas.length));
  for (const n of notes) {
    if (failed) return;
    const at = safeNotePath(n.path, taken);
    addText(at, rewriteLinks(at, n.content, names));
  }
  for (const m of metas) {
    if (failed) return;
    const f = await service.files.get(m.hash);
    if (!f) continue;
    // Pictures and most other attachments are already packed; storing them again only costs time.
    const entry = new ZipPassThrough(`${ATTACH_DIR}/${names.get(m.hash) ?? m.hash}`);
    zip.add(entry);
    entry.push(new Uint8Array(f.data), true);
    // Wait until the network took the data, so big stores do not pile up in memory; not past the deadline.
    if (res.writableNeedDrain && !(await drained(res, deadline))) {
      res.destroy(new Error('export_timeout'));
      return;
    }
  }
  zip.end();
}
