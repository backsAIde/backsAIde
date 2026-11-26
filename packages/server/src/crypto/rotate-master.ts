import { createHmac } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { syncDir, writeDurable } from '../storage/durable.js';
import { checkpoint, compact, NewerSqliteError, openSqlite, requireSqlite, transaction } from '../storage/sqlite.js';
import { CryptoError, decrypt, encrypt } from './envelope.js';

/**
 * 8.2.1 (review 8.2, B3b): re-encrypts everything the master key seals with a new master key.
 *
 * Runs at an unlock while a rotation is staged (keys.json `nextAdmins`), before any store is opened, so nothing reads
 * or writes these files meanwhile. Every step is idempotent: a file that opens with the new key is left alone, a file
 * that opens with the old key is written again with the new one (durably, temp file and rename), and anything that
 * opens with neither is left exactly as it is. A crash at any point is mended by running it again at the next unlock;
 * only when all of it is done does keys.json make the new key the one in use (`Keystore.commitMasterRotation`).
 *
 * The places and AADs below must match the stores that write them (users/directory.ts, devices/registry.ts,
 * operator.ts, mfa.ts, app/users.ts, app/vorgaenge.ts, app/workspace.ts, ext/store.ts, ext/audit.ts,
 * skills/store.ts, vault/files.ts, storage/community.ts). The tests "B3b" in test/keys-rotation-8.2.1.test.ts fill every
 * store, rotate, restart with the new key only and check (`checkAll`) that each store still reads all of it, that the
 * files opened with per-file AADs open with the new key only, and that nothing was put aside.
 */

export interface RekeyReport {
  /** Files (or rows) written with the new key now. */
  rekeyed: number;
  /** Files that opened with neither key and were left as they are. */
  unreadable: string[];
}

type Log = (msg: string) => void;

const USER_AAD = (id: string): Buffer => Buffer.from(`backsaide:userkey:${id}`);
const VAULT_AAD = (id: string): Buffer => Buffer.from(`backsaide:vaultkey:${id}`);
const DIRECTORY_AAD = Buffer.from('backsaide:directory:v1');
const COMMUNITY_SCHEMA = 1;

class Rekeyer {
  readonly report: RekeyReport = { rekeyed: 0, unreadable: [] };
  private readonly dirs = new Set<string>();

  constructor(
    private readonly dataDir: string,
    readonly oldKey: Buffer,
    readonly newKey: Buffer,
  ) {}

  /** The plain text, `fresh` when the blob opens with the new key already; null when it opens with neither key. */
  open(blob: Buffer, aad: Buffer): { data: Buffer; fresh: boolean } | null {
    try {
      return { data: decrypt(this.newKey, blob, aad), fresh: true };
    } catch {
      /* not yet */
    }
    try {
      return { data: decrypt(this.oldKey, blob, aad), fresh: false };
    } catch {
      return null;
    }
  }

  async write(path: string, data: Buffer): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.rekey.tmp`;
    await writeDurable(tmp, data);
    await rename(tmp, path);
    this.dirs.add(dirname(path));
    this.report.rekeyed++;
  }

  /** One file that is a single sealed blob. Missing files are fine. */
  async blob(path: string, aad: Buffer): Promise<void> {
    const bytes = await readOrNull(path);
    if (!bytes) return;
    const r = this.open(bytes, aad);
    if (r?.fresh) return;
    if (r === null) {
      this.report.unreadable.push(this.rel(path));
      return;
    }
    await this.write(path, encrypt(this.newKey, r.data, aad));
  }

  at(...p: string[]): string {
    return join(this.dataDir, ...p);
  }

  rel(path: string): string {
    return path.slice(this.dataDir.length + 1).replace(/\\/g, '/');
  }

  async flushDirs(): Promise<void> {
    for (const d of this.dirs) await syncDir(d);
  }

  /** A value sealed inside the directory: open with the old key (or the new one), seal with the new one. */
  reseal(b64: string, aad: Buffer): string {
    const blob = Buffer.from(b64, 'base64');
    const r = this.open(blob, aad);
    if (r === null || r.fresh) return b64;
    return encrypt(this.newKey, r.data, aad).toString('base64');
  }
}

async function readOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'EISDIR') return null;
    throw e;
  }
}

function parseObject(b: Buffer): Record<string, unknown> | null {
  try {
    const x: unknown = JSON.parse(b.toString('utf8'));
    return typeof x === 'object' && x !== null ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR') return [];
    throw e;
  }
}

async function isDir(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isDirectory(), () => false);
}

/** The directory: both copies, with the user keys and vault keys sealed inside it. */
async function rekeyDirectory(r: Rekeyer): Promise<void> {
  const paths = [r.at('directory.bin'), r.at('meta', 'directory.copy')];
  const states: { path: string; seq: number; fresh: boolean; state: Record<string, unknown> }[] = [];
  for (const path of paths) {
    const bytes = await readOrNull(path);
    if (!bytes) continue;
    // A copy that opens with neither key is damaged (Directory.open repairs it from the other one).
    const plain = r.open(bytes, DIRECTORY_AAD);
    if (!plain) continue;
    const state = parseObject(plain.data);
    if (state && typeof state.seq === 'number') states.push({ path, seq: state.seq, fresh: plain.fresh, state });
  }
  const best = [...states].sort((a, b) => b.seq - a.seq)[0];
  if (!best) return;
  if (states.length === paths.length && states.every((s) => s.fresh && s.seq === best.seq)) return;
  const state = best.state;
  if (!best.fresh) {
    for (const u of (Array.isArray(state.users) ? state.users : []) as { id?: unknown; sealedKey?: unknown; prevKeys?: unknown }[]) {
      if (typeof u.id !== 'string') continue;
      if (typeof u.sealedKey === 'string') u.sealedKey = r.reseal(u.sealedKey, USER_AAD(u.id));
      if (Array.isArray(u.prevKeys)) u.prevKeys = u.prevKeys.map((k) => (typeof k === 'string' ? r.reseal(k, USER_AAD(u.id as string)) : k));
    }
    for (const v of (Array.isArray(state.vaults) ? state.vaults : []) as { id?: unknown; sealedKey?: unknown; prevKey?: unknown; rotatePending?: unknown }[]) {
      if (typeof v.id !== 'string') continue;
      if (typeof v.sealedKey === 'string') v.sealedKey = r.reseal(v.sealedKey, VAULT_AAD(v.id));
      if (typeof v.prevKey === 'string') v.prevKey = r.reseal(v.prevKey, VAULT_AAD(v.id));
      // Whoever held the old master key knows every vault key of that time: each vault gets a new one when it opens
      // (the change of key of 6.1, `VaultService.rotate`, crash-safe on its own). Written with the re-encryption.
      v.rotatePending = true;
    }
  }
  state.seq = best.seq + 1;
  const blob = encrypt(r.newKey, Buffer.from(JSON.stringify(state)), DIRECTORY_AAD);
  for (const path of paths) await r.write(path, blob);
}

/**
 * A content-addressed store whose file names are a keyed hash with the master key (attachments, skills): each entry
 * moves to its new name. New files first (data, then the record), the old ones go last, so a crash in between leaves
 * the old entry complete and it is simply moved again. Data that opens with no key is copied as it is (it was
 * unreadable before and stays so; the record keeps the store opening).
 */
async function rekeyNamedStore(
  r: Rekeyer,
  dir: string,
  o: { nameOf(meta: Record<string, unknown>): string | null; disk(key: Buffer, name: string): string; dataAad(name: string, disk: string): Buffer; metaAad(disk: string): Buffer },
): Promise<void> {
  for (const f of await list(dir)) {
    if (!f.endsWith('.meta')) continue;
    const disk = f.slice(0, -5);
    const metaBytes = await readOrNull(join(dir, f));
    if (!metaBytes) continue;
    const opened = r.open(metaBytes, o.metaAad(disk));
    const meta = opened && parseObject(opened.data);
    const name = meta ? o.nameOf(meta) : null;
    // Under the new key and stored under its new name already: done.
    if (opened?.fresh && name !== null && o.disk(r.newKey, name) === disk) continue;
    if (!opened || opened.fresh || !meta || name === null || o.disk(r.oldKey, name) !== disk) {
      r.report.unreadable.push(r.rel(join(dir, f)));
      continue;
    }
    const next = o.disk(r.newKey, name);
    const data = await readOrNull(join(dir, `${disk}.bin`));
    if (data) {
      let plain: Buffer | null = null;
      try {
        plain = decrypt(r.oldKey, data, o.dataAad(name, disk));
      } catch {
        r.report.unreadable.push(r.rel(join(dir, `${disk}.bin`)));
      }
      await r.write(join(dir, `${next}.bin`), plain ? encrypt(r.newKey, plain, o.dataAad(name, next)) : data);
    }
    await r.write(join(dir, `${next}.meta`), encrypt(r.newKey, Buffer.from(JSON.stringify(meta)), o.metaAad(next)));
    await rm(join(dir, f), { force: true });
    await rm(join(dir, `${disk}.bin`), { force: true });
  }
}

/** The security log: one sealed entry per line. Lines that open with no key (a torn last line) stay as they are. */
async function rekeyLines(r: Rekeyer, path: string, aad: Buffer): Promise<void> {
  const bytes = await readOrNull(path);
  if (!bytes) return;
  let changed = false;
  const out = bytes.toString('utf8').split('\n').map((line) => {
    if (line === '') return line;
    const o = r.open(Buffer.from(line, 'base64'), aad);
    if (o === null || o.fresh) return line;
    changed = true;
    return encrypt(r.newKey, o.data, aad).toString('base64');
  });
  if (changed) await r.write(path, Buffer.from(out.join('\n')));
}

/** The applications to join (community.sqlite): every row sealed again, in one transaction, then the file is compacted. */
async function rekeyCommunity(r: Rekeyer, file: string, log: Log): Promise<void> {
  if (!(await stat(file).then((s) => s.isFile(), () => false))) return;
  let db;
  try {
    db = (await openSqlite(requireSqlite(), file, { schema: COMMUNITY_SCHEMA, synchronous: 'FULL', secureDelete: true })).db;
  } catch (e) {
    if (e instanceof NewerSqliteError) {
      log(`backsAIde: master key rotation left ${r.rel(file)} as it is (written by a newer version).`);
      r.report.unreadable.push(r.rel(file));
      return;
    }
    throw e;
  }
  try {
    const d = db;
    const tables = new Set((d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
    let n = 0;
    transaction(d, () => {
      const one = (table: string, idCol: string, aadOf: (id: string) => Buffer): void => {
        if (!tables.has(table)) return;
        const update = d.prepare(`UPDATE ${table} SET body = ? WHERE ${idCol} = ?`);
        for (const row of d.prepare(`SELECT ${idCol} AS id, body FROM ${table}`).iterate() as Iterable<{ id: unknown; body: unknown }>) {
          if (!(row.body instanceof Uint8Array)) continue;
          const blob = Buffer.from(row.body.buffer, row.body.byteOffset, row.body.byteLength);
          const aad = aadOf(String(row.id));
          const o = r.open(blob, aad);
          if (o === null || o.fresh) continue;
          update.run(encrypt(r.newKey, o.data, aad), row.id as string | number);
          n++;
        }
      };
      one('applications', 'id', (id) => Buffer.from(`backsaide:community:application:${id}`));
      one('outcomes', 'id', (id) => Buffer.from(`backsaide:community:outcome:${id}`));
      one('settings', 'k', () => Buffer.from('backsaide:community:settings'));
    });
    if (n > 0) {
      compact(d);
      r.report.rekeyed += n;
    } else checkpoint(d);
  } finally {
    db.close();
  }
}

/** Re-encrypts every file of the data folder that the master key seals. See the comment at the top. */
export async function rekeyDataDir(dataDir: string, oldKey: Buffer, newKey: Buffer, log: Log = () => undefined): Promise<RekeyReport> {
  if (oldKey.equals(newKey)) throw new CryptoError('the new master key equals the old one');
  const r = new Rekeyer(dataDir, oldKey, newKey);
  const at = (...p: string[]): string => r.at(...p);

  await rekeyDirectory(r);
  // Device registry (still license.bin), both copies.
  for (const p of [at('license.bin'), at('meta', 'license.copy')]) await r.blob(p, Buffer.from('backsaide:license:v1'));
  await r.blob(at('operator.bin'), Buffer.from('backsaide:operator:v1'));
  // Second factor: the owner's mfa.bin, everybody else's mfa/<user id>.bin (AAD names the file).
  await r.blob(at('mfa.bin'), Buffer.from('backsaide:mfa:v1'));
  for (const f of await list(at('mfa'))) if (f.endsWith('.bin')) await r.blob(at('mfa', f), Buffer.from(`backsaide:mfa:v1:mfa/${f}`));
  // Settings: the owner's settings.bin, everybody else's settings/<user id>.bin.
  await r.blob(at('settings.bin'), Buffer.from('backsaide:settings:v1'));
  for (const f of await list(at('settings'))) if (f.endsWith('.bin')) await r.blob(at('settings', f), Buffer.from(`backsaide:settings:v1:${f.slice(0, -4)}`));
  // Vorgänge: vorgaenge/<user>/index.bin and v-<id>.bin.
  for (const u of await list(at('vorgaenge'))) {
    for (const f of await list(at('vorgaenge', u))) {
      if (f === 'index.bin') await r.blob(at('vorgaenge', u, f), Buffer.from(`backsaide:vorgaenge:v1:${u}:index`));
      else if (/^v-.+\.bin$/.test(f)) await r.blob(at('vorgaenge', u, f), Buffer.from(`backsaide:vorgaenge:v1:${u}:v:${f.slice(2, -4)}`));
    }
  }
  // Workspace state: workspace/<user>/<vault>.bin.
  for (const u of await list(at('workspace'))) {
    for (const f of await list(at('workspace', u))) if (f.endsWith('.bin')) await r.blob(at('workspace', u, f), Buffer.from(`backsaide:workspace:v1:${u}:${f.slice(0, -4)}`));
  }
  // Extensions: state, refusal log, data per vault and extension, secrets per person, security log.
  await r.blob(at('ext', 'state.bin'), Buffer.from('backsaide:ext:v1:state'));
  await r.blob(at('ext', 'audit.bin'), Buffer.from('backsaide:ext:v1:audit'));
  for (const v of await list(at('ext', 'data'))) {
    if (!(await isDir(at('ext', 'data', v)))) continue;
    for (const f of await list(at('ext', 'data', v))) if (f.endsWith('.bin')) await r.blob(at('ext', 'data', v, f), Buffer.from(`backsaide:ext:v1:data:${v}:${f.slice(0, -4)}`));
  }
  for (const f of await list(at('ext', 'secrets'))) if (f.endsWith('.bin')) await r.blob(at('ext', 'secrets', f), Buffer.from(`backsaide:ext:v1:secrets:${f.slice(0, -4)}`));
  await rekeyLines(r, at('ext', 'security.log'), Buffer.from('backsaide:ext:v1:security-log'));
  // Skills and attachments: file names are keyed hashes, so every entry moves to its new name.
  await rekeyNamedStore(r, at('skills'), {
    nameOf: (m) => (typeof m.name === 'string' ? m.name : null),
    disk: (k, name) => createHmac('sha256', k).update(`skill:${name}`).digest('hex'),
    dataAad: (_name, disk) => Buffer.from(`skill:${disk}`),
    metaAad: (disk) => Buffer.from(`skillmeta:${disk}`),
  });
  await rekeyNamedStore(r, at('files'), {
    nameOf: (m) => (typeof m.hash === 'string' && /^[0-9a-f]{64}$/.test(m.hash) ? m.hash : null),
    disk: (k, hash) => createHmac('sha256', k).update(`file:${hash}`).digest('hex'),
    dataAad: (hash) => Buffer.from(`file:${hash}`),
    metaAad: (disk) => Buffer.from(`filemeta:${disk}`),
  });
  await rekeyCommunity(r, at('community.sqlite'), log);
  await r.flushDirs();
  if (r.report.unreadable.length > 0) log(`backsAIde: master key rotation left ${r.report.unreadable.length} file(s) that opened with neither key as they were: ${r.report.unreadable.slice(0, 10).join(', ')}`);
  return r.report;
}
