import { inFolder as inFolderPath } from '../vaults/acl.js';
import type { Principal } from '../app/vaults.js';
import type { Service } from '../service.js';
import type { StoredNote } from '../storage/notes.js';
import type { FileMeta } from '../vault/files.js';

/**
 * What an aggregate export (folder ZIP, vault ZIP, Umzug, 6.8) may contain for one person: exactly the notes the person
 * may read (`NoteService.list`, the same check as viewing) and the attachments of this vault the person may read *in
 * this vault*: the folder it was uploaded into is readable and every note of this vault that uses it is readable (a
 * picture a hidden note embeds never goes out, even when the person could read it through another vault).
 * Backlinks, the index, versions and the trash are never part of an export.
 */

export interface ExportSet {
  vaultId: string;
  vaultName: string;
  /** Folder of a folder export ('' = the whole vault). */
  folder: string;
  notes: StoredNote[];
  files: FileMeta[];
}

/** May `p` read attachment `hash` in vault `v` (stricter than `canReadFile`, which looks at every vault)? */
export function canReadFileIn(service: Service, p: Principal, v: string, hash: string): boolean {
  const vs = service.vaults;
  if (!vs.filesOf(v).some((f) => f.hash === hash)) return false;
  if (!vs.can(p, v, vs.fileHome(v, hash), 'read')) return false;
  return vs.notesUsingFile(v, hash).every((n) => vs.can(p, v, n.path, 'read', n.id));
}

/**
 * Attachments a set of notes uses (by hash or by file name, as the index counts a use). Read from the index, never by
 * parsing the notes again (review 6.8x, R68X-1: no extra parsing of hostile text per export).
 */
function usedBy(service: Service, vaultId: string, notes: StoredNote[], files: FileMeta[]): Set<string> {
  const byName = new Map<string, string>();
  for (const f of [...files].sort((x, y) => x.hash.localeCompare(y.hash))) if (!byName.has(f.name.toLowerCase())) byName.set(f.name.toLowerCase(), f.hash);
  const idx = service.vaults.index(vaultId);
  const out = new Set<string>();
  for (const n of notes) {
    const m = idx.meta(n.id);
    if (!m) continue;
    for (const h of m.attachments) out.add(h);
    for (const e of m.embeds) {
      const h = byName.get(e.target.split('/').pop()?.toLowerCase() ?? '');
      if (h) out.add(h);
    }
    for (const e of m.links) {
      const h = byName.get(e.target.split('/').pop()?.toLowerCase() ?? '');
      if (h) out.add(h);
    }
  }
  return out;
}

/**
 * The notes and attachments of one export. `folder` limits it to a folder (whole parts: "Pro" is not "Projekte"); the
 * attachments are then those the folder's notes use or that were uploaded into the folder.
 */
export function collectExport(service: Service, p: Principal, vaultId: string, folder = ''): ExportSet {
  const notes = service.notes.list(p, vaultId).filter((n) => inFolderPath(n.path, folder));
  const readable = service.vaults.filesOf(vaultId).filter((f) => canReadFileIn(service, p, vaultId, f.hash));
  let files = readable;
  if (folder !== '') {
    const used = usedBy(service, vaultId, notes, readable);
    files = readable.filter((f) => used.has(f.hash) || inFolderPath(service.vaults.fileHome(vaultId, f.hash), folder));
  }
  return { vaultId, vaultName: service.vaults.vault(vaultId)?.name ?? 'Tresor', folder, notes, files };
}
