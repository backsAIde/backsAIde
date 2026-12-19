import { convertExport, formatReport, ImportError, readZipAsync, type SourceFile } from '@backsaide/importer';
import { emptySummary, writeToServer, type Sink, type WriteSummary } from './importvault.js';
import type { Service } from './service.js';
import type { Principal } from './app/vaults.js';

/** Where an import goes and as whom (default: the owner's personal vault, with no rights check, as the command line does). */
export interface ImportTarget {
  vaultId: string;
  principal: Principal | null;
}

/** Import from the web page: the uploaded file is converted and written straight into the vault, with the same rules as the command line. */

export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;

export function serviceSink(service: Service, target?: ImportTarget): Sink {
  const t = target ?? { vaultId: service.ownerVault, principal: null };
  return {
    async fileHashes() {
      return new Set(service.vaults.filesOf(t.vaultId).map((f) => f.hash));
    },
    async putFile(hash, data, name, folder) {
      // 9.2.0 (security review): the limit per vault holds for an import too; the import stops before any note is written.
      const full = service.attachmentRoom(t.principal?.userId ?? null, t.vaultId, hash, data.length);
      if (full) throw new ImportError(full.message ?? `Anhang ${name}: der Tresor ist voll.`);
      const meta = await service.files.put(Buffer.from(data), name);
      if (meta.hash !== hash) throw new ImportError(`Anhang ${name}: Prüfsumme stimmt nicht.`);
      // Its home is the folder of the notes that use it, so it never becomes readable for the whole vault (IND-8).
      await service.vaults.assignFile(meta.hash, t.vaultId, folder, { name: meta.name, at: meta.createdAt });
    },
    async trashPaths() {
      return new Set((await service.notes.trash(t.principal, t.vaultId)).map((x) => x.path));
    },
    async putNote(path, content) {
      const r = await service.notes.write(t.principal, t.vaultId, path, content, null, 'reject');
      return r.ok ? 'ok' : 'exists';
    },
    async readNote(path) {
      return service.notes.read(t.principal, t.vaultId, path)?.content ?? null;
    },
  };
}

export async function sourceFromUpload(name: string, bytes: Uint8Array): Promise<SourceFile[]> {
  const base = name.split(/[\\/]/).pop() ?? name;
  if (/\.(zip|textpack|bear2bk)$/i.test(base)) {
    const files = await readZipAsync(bytes);
    if (files.some((f) => /(^|\/)Application Data\/database\.sqlite$/i.test(f.path))) throw new ImportError('Diese Bear-Sicherung enthält eine SQLite-Datenbank, die noch nicht gelesen werden kann. Bitte in Bear die Notizen als Markdown oder TextBundle exportieren.');
    return files;
  }
  if (/\.(md|markdown|txt|html|htm|enex|jex|json)$/i.test(base)) return [{ path: base, data: bytes }];
  throw new ImportError('Erlaubt sind .zip, .enex, .jex, .json, .html, .md, .txt, .textpack und .bear2bk. Einen Ordner bitte als ZIP packen.');
}

export interface WebImportResult {
  ok: boolean;
  report: string;
  dry: boolean;
  notes: number;
  attachments: number;
  summary?: WriteSummary;
  /** Dry run only: notes that would land under a new name "(Import)" because the path is taken (differently) or lies in the trash. */
  clashes?: { existing: string[]; trash: string[] };
  error?: string;
}

let busy = false;

/** Review 9.0.0 (L4): an import is running; a restart waits for it. */
export const importBusy = (): boolean => busy;

export async function runWebImport(service: Service, name: string, bytes: Uint8Array, dry: boolean, dates: boolean, target?: ImportTarget): Promise<WebImportResult> {
  const t = target ?? { vaultId: service.ownerVault, principal: null };
  if (busy) return { ok: false, dry, report: '', notes: 0, attachments: 0, error: 'Es läuft schon ein Import. Bitte kurz warten.' };
  busy = true;
  try {
    let result;
    try {
      result = convertExport(await sourceFromUpload(name, bytes), { dates });
    } catch (e) {
      return { ok: false, dry, report: '', notes: 0, attachments: 0, error: e instanceof ImportError ? e.message : `Datei nicht lesbar (${e instanceof Error ? e.message : String(e)})` };
    }
    const report = formatReport(result);
    const base = { report, dry, notes: result.notes.length, attachments: result.attachments.length };
    if (dry) {
      // Say before writing which notes would get a new name, so the owner can empty the trash or rename first.
      const inTrash = new Set((await service.notes.trash(t.principal, t.vaultId)).map((x) => x.path));
      const existing: string[] = [];
      const trash: string[] = [];
      for (const n of result.notes) {
        const have = service.notes.read(t.principal, t.vaultId, n.path);
        if (have && have.content !== n.content) existing.push(n.path);
        else if (!have && inTrash.has(n.path)) trash.push(n.path);
      }
      return { ok: true, ...base, clashes: { existing, trash } };
    }
    const summary = emptySummary();
    try {
      await writeToServer(result, serviceSink(service, t), summary);
    } catch (e) {
      return { ok: false, ...base, summary, error: e instanceof Error ? e.message : String(e) };
    }
    return { ok: summary.failed.length === 0, ...base, summary, ...(summary.failed.length > 0 ? { error: `${summary.failed.length} Notizen konnten nicht geschrieben werden.` } : {}) };
  } finally {
    busy = false;
  }
}
