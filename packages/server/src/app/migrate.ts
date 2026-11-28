import { randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeBackupFile } from '../backup.js';
import type { Keystore } from '../crypto/keystore.js';
import { readLicenseState, migrateLicenseState, rewriteLegacyLicense } from '../devices/registry.js';
import { NoteStore, newNoteId } from '../storage/notes.js';
import { Directory, emptyDirectory, newId, type Device, type DirectoryState } from '../users/directory.js';
import { FileStore } from '../vault/files.js';
import { Vault } from '../vault/vault.js';
import { VaultService } from './vaults.js';
import { VERSION } from '../version.generated.js';

/**
 * Moving a 5.x data folder to the 6.0 layout (roadmap part E).
 *
 * - `planMigration` reads everything and changes nothing (dry run, `backsaide migrate --check`).
 * - `runMigration` first writes a checked full backup, copies every 5.x file it will change into `v5-archiv/`, builds
 *   the new layout, moves the old notes folder into the archive and writes `v6.json` as the very last step. When any
 *   step fails before that, everything new is removed again and the 5.x files are untouched.
 * - `rollbackMigration` puts the 5.x files back, so a 5.6.x program finds its data as it left it.
 *
 * What changes: the data key of 5.x becomes the master key (keys and attachments stay as they are), the owner becomes
 * the first admin user, every access key becomes one of the owner's devices, the vault becomes the owner's personal
 * vault "Notizen" with all notes, tombstones, versions and trash (new note ids, same revisions), every attachment is
 * assigned to it, and the devices of the old state get their kind (same server id, same used codes).
 */

export const LAYOUT_FILE = 'v6.json';
export const ARCHIVE_DIR = 'v5-archiv';
export const BACKUP_NAME = 'sicherung-vor-6.0.bsa';
/** 5.x files that 6.0 keeps using or changes: copied into the archive before anything is written. */
const ARCHIVED_FILES = ['keys.json', 'license.bin', 'meta/license.copy', 'mfa.bin', 'settings.bin', 'operator.bin', 'operator.public.json', 'server-id.txt'];
const ARCHIVED_DIRS = ['skills'];
/** What 6.0 adds; removed on a failed migration and on a rollback. */
// 7.5: community.sqlite (applications to join) with its SQLite side files.
const V6_ITEMS = [LAYOUT_FILE, 'directory.bin', 'meta/directory.copy', 'vaults', 'mfa', 'settings', 'keyrings', 'community.sqlite', 'community.sqlite-wal', 'community.sqlite-shm'];

export type Layout = 'v6' | 'v5' | 'fresh';

const exists = (p: string): Promise<boolean> => stat(p).then(() => true, () => false);

export async function detectLayout(dataDir: string): Promise<Layout> {
  if (await exists(join(dataDir, LAYOUT_FILE))) return 'v6';
  if ((await exists(join(dataDir, 'notes'))) || (await exists(join(dataDir, 'license.bin')))) return 'v5';
  return 'fresh';
}

export interface MigrationPlan {
  layout: Layout;
  notes: number;
  tombstones: number;
  versions: number;
  trash: number;
  attachments: number;
  revision: number;
  devices: { keyId: string; label: string; kind: Device['kind'] }[];
  license: { serverId: string | null; changes: string[] };
  archive: string[];
  problems: string[];
}

function kindOfKey(e: { reserve: boolean }, flags: { mcp: boolean }): Device['kind'] {
  if (e.reserve) return 'reserve';
  return flags.mcp ? 'claude' : 'app';
}

/** Reads the 5.x folder and says what the migration would do. Writes nothing. */
export async function planMigration(dataDir: string, key: Buffer, keystore: Keystore, now = Date.now()): Promise<MigrationPlan> {
  const layout = await detectLayout(dataDir);
  const plan: MigrationPlan = { layout, notes: 0, tombstones: 0, versions: 0, trash: 0, attachments: 0, revision: 0, devices: [], license: { serverId: null, changes: [] }, archive: [], problems: [] };
  if (layout !== 'v5') return plan;
  const notesDir = join(dataDir, 'notes');
  if (await exists(notesDir)) {
    const old = await Vault.open(notesDir, key);
    plan.revision = old.revision;
    for (const n of old.changes(0)) {
      if (n.deleted) plan.tombstones++;
      else plan.notes++;
      plan.versions += (await old.versions(n.path)).length;
    }
    plan.trash = (await old.trash()).length;
  }
  if (await exists(join(dataDir, 'files'))) plan.attachments = (await FileStore.open(join(dataDir, 'files'), key)).list().length;
  for (const e of keystore.list()) plan.devices.push({ keyId: e.id, label: e.label, kind: kindOfKey(e, keystore.flagsOf(e.id)) });
  const lic = await readLicenseState(join(dataDir, 'license.bin'), key).catch(() => null);
  if (lic) {
    plan.license.serverId = typeof lic.serverId === 'string' ? lic.serverId : null;
    plan.license.changes = migrateLicenseState(structuredClone(lic), now);
  } else if (await exists(join(dataDir, 'license.bin'))) plan.problems.push('licence file cannot be read');
  for (const f of [...ARCHIVED_FILES, ...ARCHIVED_DIRS, 'notes']) if (await exists(join(dataDir, f))) plan.archive.push(f);
  return plan;
}

/** The directory of a new or migrated server: the owner as first admin with a personal vault and these keys. */
export function ownerDirectory(master: Buffer, keys: { keyId: string; label: string; kind: Device['kind'] }[], vaultKey: Buffer, now = new Date()): { state: DirectoryState; vaultId: string; ownerId: string } {
  const state = emptyDirectory();
  const ownerId = newId();
  const vaultId = newId();
  const at = now.toISOString();
  state.users.push({ id: ownerId, name: 'Besitzer', role: 'admin', createdAt: at, mfaFile: 'mfa.bin', neuigkeiten: VERSION });
  for (const k of keys) state.devices.push({ keyId: k.keyId, userId: ownerId, kind: k.kind, name: k.label, createdAt: at });
  state.vaults.push({ id: vaultId, name: 'Notizen', kind: 'personal', ownerId, sealedKey: VaultService.sealKey(master, vaultId, vaultKey), createdAt: at });
  state.memberships.push({ vaultId, userId: ownerId, role: 'owner' });
  return { state, vaultId, ownerId };
}

export async function writeLayout(dataDir: string, from: '5.x' | 'new'): Promise<void> {
  await writeFile(join(dataDir, LAYOUT_FILE), `${JSON.stringify({ layout: 6, from, at: new Date().toISOString(), archive: from === '5.x' ? ARCHIVE_DIR : null })}\n`, { mode: 0o644 });
}

export interface MigrationOptions {
  now?: number;
  log?: (m: string) => void;
}

/** Runs the migration. Returns the plan of what was done. Throws (and leaves the 5.x folder as it was) on failure. */
export async function runMigration(dataDir: string, key: Buffer, keystore: Keystore, opts: MigrationOptions = {}): Promise<MigrationPlan> {
  const log = opts.log ?? (() => undefined);
  const now = opts.now ?? Date.now();
  const plan = await planMigration(dataDir, key, keystore, now);
  if (plan.layout !== 'v5') return plan;
  if (plan.problems.length) throw new Error(`migration stopped: ${plan.problems.join('; ')}`);
  const archive = join(dataDir, ARCHIVE_DIR);
  // An archive without v6.json is the trace of a migration that broke off hard (power cut). Nothing is guessed here:
  // the owner looks at it and runs `migrate --rollback` (which tells what comes back) before trying again.
  if (await exists(archive)) throw new Error(`${ARCHIVE_DIR}/ exists from an earlier, unfinished migration: check it and run "backsaide migrate --rollback" first`);
  await mkdir(archive, { recursive: true, mode: 0o700 });
  let notesMoved = false;
  try {
    log('backsAIde 6.0: Sicherung vor dem Umstieg wird geschrieben ...');
    await writeBackupFile(dataDir, (fn) => fn(), join(archive, BACKUP_NAME));
    for (const f of ARCHIVED_FILES) {
      if (!(await exists(join(dataDir, f)))) continue;
      await mkdir(join(archive, f, '..'), { recursive: true });
      await cp(join(dataDir, f), join(archive, f));
    }
    for (const d of ARCHIVED_DIRS) if (await exists(join(dataDir, d))) await cp(join(dataDir, d), join(archive, d), { recursive: true });

    const vaultKey = randomBytes(32);
    const { state, vaultId } = ownerDirectory(key, plan.devices, vaultKey, new Date(now));
    if (await exists(join(dataDir, 'files'))) for (const f of (await FileStore.open(join(dataDir, 'files'), key)).list()) state.files[f.hash] = [vaultId];
    const store = await NoteStore.open(join(VaultService.vaultDir(dataDir, vaultId), 'notes'), vaultKey);
    if (await exists(join(dataDir, 'notes'))) {
      const old = await Vault.open(join(dataDir, 'notes'), key);
      for (const n of old.changes(0)) {
        const id = newNoteId();
        const versions = await old.versions(n.path);
        const first = versions[versions.length - 1]?.updatedAt ?? n.updatedAt;
        for (const v of versions) await store.importVersion(id, v);
        await store.importRecord({ ...n, id, createdAt: first });
      }
    }
    await Directory.create(dataDir, key, state);
    const changes = await rewriteLegacyLicense(join(dataDir, 'license.bin'), key, now);
    plan.license.changes = changes;
    await rename(join(dataDir, 'notes'), join(archive, 'notes')).then(() => {
      notesMoved = true;
    }, (e: unknown) => {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    });
    await writeLayout(dataDir, '5.x');
    log(`backsAIde 6.0: Umstieg fertig (${plan.notes} Notizen, ${plan.versions} Versionen, ${plan.attachments} Anhänge, ${plan.devices.length} Geräte). Die alten Dateien liegen in ${ARCHIVE_DIR}/.`);
    return plan;
  } catch (e) {
    // Everything new goes, the 5.x files come back exactly as they were. The archive (with the backup) is only removed
    // when every step of that worked; otherwise it stays as the one good copy.
    let restored = true;
    if (notesMoved) await rename(join(archive, 'notes'), join(dataDir, 'notes')).catch(() => (restored = false));
    for (const f of ARCHIVED_FILES) if (await exists(join(archive, f))) await cp(join(archive, f), join(dataDir, f)).catch(() => (restored = false));
    for (const item of V6_ITEMS) await rm(join(dataDir, item), { recursive: true, force: true }).catch(() => (restored = false));
    if (restored && (await exists(join(dataDir, 'notes')) || !notesMoved)) await rm(archive, { recursive: true, force: true }).catch(() => undefined);
    else log(`backsAIde 6.0: Umstieg abgebrochen, und das Zurückstellen ging nicht vollständig. ${ARCHIVE_DIR}/ mit der Sicherung bleibt liegen, bitte nichts löschen.`);
    throw e;
  }
}

/**
 * Back to 5.x: the 6.0 files move aside into `v6-zurueckgestellt-<time>/` (nothing is deleted), the archived 5.x files
 * come back. Afterwards a 5.6.x program finds its data as it was at the time of the migration. Keys, notes and
 * attachments made under 6.0 are not carried back (attachments stay in files/, which 5.x ignores unless a note links them).
 */
export async function rollbackMigration(dataDir: string, log: (m: string) => void = () => undefined): Promise<{ restored: string[]; parked: string | null; revived: string[] }> {
  const archive = join(dataDir, ARCHIVE_DIR);
  if (!(await exists(archive))) throw new Error('no v5-archiv folder: nothing to roll back');
  // Keys revoked under 6.0 (a lost phone, say) are valid again in the 5.x key file, and so is the 5.x second factor:
  // they are named, so the owner can revoke them again in 5.x right away.
  const ids = async (p: string): Promise<Map<string, string>> => {
    try {
      const f = JSON.parse(await readFile(p, 'utf8')) as { entries?: { id?: unknown; label?: unknown }[] };
      return new Map((f.entries ?? []).map((e) => [String(e.id), String(e.label)]));
    } catch {
      return new Map();
    }
  };
  const now = await ids(join(dataDir, 'keys.json'));
  const revived = [...(await ids(join(archive, 'keys.json')))].filter(([id]) => !now.has(id)).map(([, label]) => label);
  if (revived.length) log(`ACHTUNG: Diese Schlüssel wurden unter 6.0 widerrufen und gelten in 5.x wieder: ${revived.join(', ')}. Bitte in 5.x sofort erneut widerrufen. Auch die Zwei-Faktor-Einstellung ist wieder die vom Umstieg.`);
  // Finding 10 of the 6.0 review: what was deleted for good under 6.x is back after the rollback.
  log('ACHTUNG: Der Rückweg stellt den Stand vom Umstieg her. Notizen und Anhänge, die seitdem endgültig gelöscht wurden (auch auf Verlangen einer Person), sind danach wieder da und müssen in 5.x erneut gelöscht werden. Alles, was seit dem Umstieg geschrieben wurde, fehlt in 5.x.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const parked = join(dataDir, `v6-zurueckgestellt-${stamp}`);
  let parkedAny = false;
  for (const item of V6_ITEMS) {
    if (!(await exists(join(dataDir, item)))) continue;
    await mkdir(join(parked, item, '..'), { recursive: true });
    await rename(join(dataDir, item), join(parked, item));
    parkedAny = true;
  }
  const restored: string[] = [];
  for (const f of ARCHIVED_FILES) {
    if (!(await exists(join(archive, f)))) continue;
    await mkdir(join(dataDir, f, '..'), { recursive: true });
    await cp(join(archive, f), join(dataDir, f));
    restored.push(f);
  }
  for (const d of ARCHIVED_DIRS) {
    if (!(await exists(join(archive, d)))) continue;
    await rm(join(dataDir, d), { recursive: true, force: true });
    await cp(join(archive, d), join(dataDir, d), { recursive: true });
    restored.push(d);
  }
  if (await exists(join(archive, 'notes'))) {
    await rm(join(dataDir, 'notes'), { recursive: true, force: true });
    await rename(join(archive, 'notes'), join(dataDir, 'notes'));
    restored.push('notes');
  }
  // The checked backup stays next to the data; the rest of the archive is no longer needed.
  if (await exists(join(archive, BACKUP_NAME))) await rename(join(archive, BACKUP_NAME), join(dataDir, `${BACKUP_NAME}.${stamp}`));
  await rm(archive, { recursive: true, force: true });
  log(`backsAIde: zurück auf 5.x (${restored.join(', ')}).${parkedAny ? ` Die 6.0-Dateien liegen in ${parked}.` : ''}`);
  return { restored, parked: parkedAny ? parked : null, revived };
}

/**
 * How long the 5.x archive should stay (review 6.0, finding 10, GDPR): it holds the notes and attachments of before the
 * move, also those deleted for good under 6.x, and a rollback brings them back. 30 days are enough to try 6.x out.
 */
export const ARCHIVE_KEEP_DAYS = 30;

export async function archiveInfo(dataDir: string, now = Date.now()): Promise<{ exists: boolean; since: string | null; days: number | null; due: boolean; bytes: number }> {
  if (!(await exists(join(dataDir, ARCHIVE_DIR)))) return { exists: false, since: null, days: null, due: false, bytes: 0 };
  let since: string | null = null;
  try {
    const l = JSON.parse(await readFile(join(dataDir, LAYOUT_FILE), 'utf8')) as { at?: unknown };
    if (typeof l.at === 'string') since = l.at;
  } catch {
    /* no layout file: the move did not finish */
  }
  let bytes = 0;
  for (const f of await archiveContents(dataDir)) bytes += (await stat(join(dataDir, ARCHIVE_DIR, f)).catch(() => null))?.size ?? 0;
  const days = since ? Math.floor((now - Date.parse(since)) / 86_400_000) : null;
  return { exists: true, since, days, due: days !== null && days >= ARCHIVE_KEEP_DAYS, bytes };
}

/** Deletes the 5.x archive for good (only after a finished move; afterwards no rollback to 5.x is possible). */
export async function purgeArchive(dataDir: string): Promise<boolean> {
  if ((await detectLayout(dataDir)) !== 'v6') throw new Error('the move to 6.x is not finished: the archive is still needed');
  if (!(await exists(join(dataDir, ARCHIVE_DIR)))) return false;
  await rm(join(dataDir, ARCHIVE_DIR), { recursive: true, force: true });
  return true;
}

/** Lists the archive (for the status page and the tests). */
export async function archiveContents(dataDir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    for (const e of await readdir(join(dataDir, ARCHIVE_DIR, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(r);
      else out.push(r);
    }
  };
  if (await exists(join(dataDir, ARCHIVE_DIR))) await walk('');
  return out.sort();
}

