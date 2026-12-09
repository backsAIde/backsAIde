import type { ServerResponse } from 'node:http';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { ansichtToBase, type BaseResult } from '@backsaide/core';
import type { Principal } from '../app/vaults.js';
import type { Service } from '../service.js';
import type { StoredNote } from '../storage/notes.js';
import { VERSION } from '../version.generated.js';
import { collectExport } from './collect.js';
import { writeEnex } from './enex.js';
import { safeSegment } from './paths.js';
import { TARGETS, kindOf, plan, type PackContext, type Target } from './targets.js';

/**
 * Aggregate exports on the server (6.8): a folder or a vault as a ZIP for one of the targets, or as an ENEX file.
 * `GET /v3/vaults/<v>/export?target=&folder=&as=json` (route in api/rest/v3.ts: signed in, no Claude key, GET changes
 * nothing). Limits: one export per person and two on the server at the same time (429 `export_busy`), at most
 * `maxMs` per export (the stream is cut, the file is incomplete and unusable), 4 GB and 65,000 entries without ZIP64
 * (507 `export_too_large`). The ZIP is streamed and waits for the network; nothing of the vault sits in memory twice.
 * `as=json` (for the Android app, whose bridge carries text only) builds the file in memory up to `appBytes` and answers
 * `{ name, mime, data }` with base64 data; above that 413 `export_too_large_for_app`.
 */

export const EXPORT_LIMITS = {
  maxMs: 10 * 60_000,
  // A client that takes nothing for this long ends its export (review 6.8b: two stalled clients held both server slots).
  idleMs: 60_000,
  perUser: 1,
  total: 2,
  bytes: 4_000_000_000,
  entries: 65_000,
  appBytes: 20 * 1024 * 1024,
};

export class ExportError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

const running = new Map<string, number>();
let total = 0;

/** Review 9.0.0 (L4): exports streaming right now (all people); a restart waits for them. */
export const exportsRunning = (): number => total;

/**
 * A slot for an export outside this route (the hand-over file of `/v2/export`, review 6.8b, R68B-6): the release
 * function, or null when the person or the server is at the limit.
 */
export function claimExport(userId: string): (() => void) | null {
  if ((running.get(userId) ?? 0) >= EXPORT_LIMITS.perUser || total >= EXPORT_LIMITS.total) return null;
  running.set(userId, (running.get(userId) ?? 0) + 1);
  total++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (running.get(userId) ?? 1) - 1;
    if (left > 0) running.set(userId, left);
    else running.delete(userId);
    total--;
  };
}

/** A folder path from the query: relative, `/`-separated, no `.` or `..` parts; '' for the whole vault. */
export function exportFolder(raw: string | null): string {
  if (raw === null) return '';
  // 9.1.1: length first, before any regex, and a lookbehind (a long `/` run was quadratic, ReDoS). Only a value padded
  // with slashes beyond 1024 characters is refused now that used to be trimmed.
  if (raw.length > 1024) throw new ExportError(400, 'bad_folder');
  const s = raw.replace(/\\/g, '/').replace(/^\/+|(?<!\/)\/+$/g, '');
  if (s === '') return '';
  if (s.length > 1024 || /[\u0000-\u001f]/.test(s) || s.split('/').some((p) => p === '' || p === '.' || p === '..')) throw new ExportError(400, 'bad_folder');
  return s;
}

export function exportTarget(raw: string | null): Target {
  if (raw === null || raw === '') return 'markdown';
  if (!(TARGETS as readonly string[]).includes(raw)) throw new ExportError(400, 'bad_target');
  return raw as Target;
}

/** `attachment; filename=…` with an ASCII fallback and the UTF-8 name (RFC 6266, RFC 8187). */
export function disposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

interface Sink {
  write(chunk: Uint8Array): Promise<void>;
}

/** Runs one export into `sink`; resolves when done, throws `ExportError` on the deadline. */
async function produce(service: Service, ctx: PackContext, target: Target, sink: Sink, deadline: number): Promise<void> {
  const late = (): void => {
    if (Date.now() > deadline) throw new ExportError(503, 'export_timeout');
  };
  const load = async (hash: string): Promise<Uint8Array | null> => {
    const f = await service.files.get(hash);
    return f ? new Uint8Array(f.data) : null;
  };
  const enc = new TextEncoder();
  if (target === 'enex') {
    await writeEnex(ctx, async (s) => {
      late();
      await sink.write(enc.encode(s));
    }, (f) => load(f.hash));
    return;
  }
  const entries = plan(target, ctx);
  let failed: Error | null = null;
  const pending: Uint8Array[] = [];
  const zip = new Zip((err, chunk) => {
    if (err) failed = err;
    else pending.push(chunk);
  });
  const drain = async (): Promise<void> => {
    while (pending.length) await sink.write(pending.shift() as Uint8Array);
    if (failed) throw failed;
  };
  for (const e of entries) {
    late();
    if (e.file) {
      const data = await load(e.file.hash);
      if (!data) continue;
      // Pictures and most attachments are packed already; storing them again only costs time.
      const entry = new ZipPassThrough(e.path);
      zip.add(entry);
      entry.push(data, true);
    } else {
      const entry = new ZipDeflate(e.path, { level: 6 });
      zip.add(entry);
      entry.push(enc.encode(e.text ? e.text() : ''), true);
    }
    await drain();
  }
  zip.end();
  await drain();
}

/** The view results of Ansicht and base files with the person's rights (for Notion's CSV and the tables elsewhere). */
function viewOf(service: Service, p: Principal, vaultId: string): (n: StoredNote) => BaseResult | null {
  return (n) => {
    try {
      const source = kindOf(n.path) === 'ansicht' ? ansichtToBase(n.content) : n.content;
      return service.bases.run(p, vaultId, { source, thisPath: n.path, maxRows: 5000 });
    } catch {
      return null;
    }
  };
}

/** The route: checks, limits, then the stream (or the JSON answer for the app). */
export async function runExport(service: Service, res: ServerResponse, vaultId: string, p: Principal, query: URLSearchParams): Promise<void> {
  const target = exportTarget(query.get('target'));
  const folder = exportFolder(query.get('folder'));
  const asJson = query.get('as') === 'json';
  // Busy first: collecting the set costs work, which a refused request should not cause.
  if ((running.get(p.userId) ?? 0) >= EXPORT_LIMITS.perUser || total >= EXPORT_LIMITS.total) throw new ExportError(429, 'export_busy');
  const set = collectExport(service, p, vaultId, folder);
  // A folder the person cannot read and a folder that does not exist answer the same.
  if (folder !== '' && set.notes.length === 0) throw new ExportError(404, 'not_found');
  const bytes = set.notes.reduce((n, x) => n + Buffer.byteLength(x.content), 0) + set.files.reduce((n, f) => n + f.size, 0);
  if (bytes > EXPORT_LIMITS.bytes || set.notes.length + set.files.length + 1 > EXPORT_LIMITS.entries) throw new ExportError(507, 'export_too_large');
  if (asJson && bytes > EXPORT_LIMITS.appBytes * 4) throw new ExportError(413, 'export_too_large_for_app');
  if ((running.get(p.userId) ?? 0) >= EXPORT_LIMITS.perUser || total >= EXPORT_LIMITS.total) throw new ExportError(429, 'export_busy');
  // `as=check`: the page asks first whether the download would start (a failed download link shows nothing useful).
  if (query.get('as') === 'check') {
    res.writeHead(204, { 'cache-control': 'no-store' });
    res.end();
    return;
  }
  running.set(p.userId, (running.get(p.userId) ?? 0) + 1);
  total++;
  try {
    const now = new Date();
    const idx = service.vaults.index(vaultId);
    const ctx: PackContext = { set, view: viewOf(service, p, vaultId), meta: (n) => idx.meta(n.id), now, version: VERSION };
    const label = folder ? `${set.vaultName}-${folder.split('/').pop()}` : set.vaultName;
    const ext = target === 'enex' ? 'enex' : 'zip';
    const mime = target === 'enex' ? 'application/enex+xml' : 'application/zip';
    const name = `backsAIde-${target === 'markdown' ? 'Export' : target}-${safeSegment(label, 'Tresor').replace(/\s+/g, '-')}-${now.toISOString().slice(0, 10)}.${ext}`;
    const deadline = Date.now() + EXPORT_LIMITS.maxMs;
    if (asJson) {
      const parts: Uint8Array[] = [];
      let size = 0;
      await produce(service, ctx, target, {
        write: async (c) => {
          size += c.length;
          if (size > EXPORT_LIMITS.appBytes) throw new ExportError(413, 'export_too_large_for_app');
          parts.push(c);
        },
      }, deadline);
      const body = JSON.stringify({ name, mime, data: Buffer.concat(parts).toString('base64') });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    res.writeHead(200, { 'content-type': mime, 'content-disposition': disposition(name), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    try {
      await produce(service, ctx, target, {
        write: async (c) => {
          if (res.destroyed) throw new ExportError(499, 'closed');
          // Wait until the network took the data, so big vaults do not pile up in memory; a client that stops reading
          // is cut at the deadline and frees its slot (review 6.8x, R68X-3).
          if (!res.write(c)) {
            const drained = await new Promise<boolean>((r) => {
              const done = (ok: boolean): void => {
                clearTimeout(timer);
                res.off('drain', onDrain);
                res.off('close', onClose);
                r(ok);
              };
              const onDrain = (): void => done(true);
              const onClose = (): void => done(false);
              const timer = setTimeout(() => done(false), Math.max(0, Math.min(deadline, Date.now() + EXPORT_LIMITS.idleMs) - Date.now()));
              res.once('drain', onDrain);
              res.once('close', onClose);
            });
            if (!drained) throw new ExportError(503, 'export_timeout');
          }
        },
      }, deadline);
      res.end();
    } catch (e) {
      // Headers are out: the only honest signal left is a broken stream.
      res.destroy(e instanceof Error ? e : new Error('export failed'));
    }
  } finally {
    const left = (running.get(p.userId) ?? 1) - 1;
    if (left > 0) running.set(p.userId, left);
    else running.delete(p.userId);
    total--;
  }
}
