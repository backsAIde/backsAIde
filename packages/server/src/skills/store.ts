import { createHash, createHmac } from 'node:crypto';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import { MAX_FILES, MAX_SKILL_BYTES, SKILL_NAME, SkillError, cleanFolder, cleanSkillPath, isBinaryExecutable, isScript } from './skillmd.js';

/**
 * Encrypted skill library (Agent Skills). One skill = its catalogue entry (.meta) and all its files (.bin),
 * both sealed with the data key like the notes. On disk the names are keyed hashes, so not even skill names show.
 * Deleting moves a skill to the trash for 30 days; the files stay until it is purged.
 */

export interface SkillFile {
  path: string;
  size: number;
  sha256: string;
  script: boolean;
}

export interface SkillMeta {
  name: string;
  description: string;
  license: string;
  /** Where it came from, e.g. "Import skills.zip" or "Import SKILL.md". */
  source: string;
  /** SHA-256 over all paths and contents: changes with every change of the skill. */
  version: string;
  files: SkillFile[];
  size: number;
  hasScripts: boolean;
  enabled: boolean;
  /** The owner's folder ("" or missing: top level). Only for order in the library. */
  folder?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface SkillInput {
  name: string;
  description: string;
  license: string;
  source: string;
  files: { path: string; data: Uint8Array }[];
  /** Folder for a new skill; a skill that is already in the library keeps the folder the owner gave it. */
  folder?: string;
}

const TRASH_DAYS = 30;
const DEFAULT_MAX_TOTAL = 1024 * 1024 * 1024;

export class SkillStore {
  private readonly index = new Map<string, SkillMeta>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    private readonly key: Buffer,
    private readonly maxTotal: number,
  ) {}

  static async open(dir: string, key: Buffer, maxTotal = DEFAULT_MAX_TOTAL): Promise<SkillStore> {
    const s = new SkillStore(dir, key, maxTotal);
    await mkdir(dir, { recursive: true });
    for (const f of await readdir(dir)) {
      if (!f.endsWith('.meta')) continue;
      const disk = f.slice(0, -5);
      const meta = JSON.parse(decrypt(key, await readFile(join(dir, f)), metaAad(disk)).toString('utf8')) as SkillMeta;
      if (typeof meta.name !== 'string' || s.diskName(meta.name) !== disk) throw new CryptoError(`skill record ${f} does not match its name`);
      s.index.set(meta.name, meta);
    }
    await s.purgeExpired();
    return s;
  }

  /** Active and switched-off skills; with `trash` only the deleted ones. Sorted by name. */
  list(trash = false): SkillMeta[] {
    return [...this.index.values()].filter((m) => Boolean(m.deletedAt) === trash).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** A skill that Claude may use: present, not deleted, switched on. */
  usable(name: string): SkillMeta | null {
    const m = this.index.get(name);
    return m && !m.deletedAt && m.enabled ? m : null;
  }

  meta(name: string): SkillMeta | null {
    return this.index.get(name) ?? null;
  }

  get usedBytes(): number {
    let n = 0;
    for (const m of this.index.values()) n += m.size;
    return n;
  }

  async files(name: string): Promise<Map<string, Buffer>> {
    const meta = this.index.get(name);
    if (!meta) throw new SkillError('Skill nicht gefunden.');
    const disk = this.diskName(name);
    const raw = JSON.parse(decrypt(this.key, await readFile(join(this.dir, `${disk}.bin`)), dataAad(disk)).toString('utf8')) as Record<string, string>;
    const out = new Map<string, Buffer>();
    for (const f of meta.files) {
      const b = Buffer.from(raw[f.path] ?? '', 'base64');
      if (createHash('sha256').update(b).digest('hex') !== f.sha256) throw new CryptoError(`skill ${name}: ${f.path} does not match its hash`);
      out.set(f.path, b);
    }
    return out;
  }

  async file(name: string, path: string): Promise<Buffer | null> {
    const meta = this.index.get(name);
    if (!meta || !meta.files.some((f) => f.path === path)) return null;
    return (await this.files(name)).get(path) ?? null;
  }

  /** Stores a new skill or replaces one (also one in the trash). The caller decides about replacing. */
  put(input: SkillInput): Promise<SkillMeta> {
    return this.serial(async () => {
      const meta = buildMeta(input, this.index.get(input.name));
      const others = this.usedBytes - (this.index.get(input.name)?.size ?? 0);
      if (others + meta.size > this.maxTotal) throw new SkillError('Der Speicher für Skills ist voll.');
      const disk = this.diskName(meta.name);
      const content: Record<string, string> = {};
      for (const f of input.files) content[cleanSkillPath(f.path) as string] = Buffer.from(f.data).toString('base64');
      await this.write(`${disk}.bin`, encrypt(this.key, Buffer.from(JSON.stringify(content)), dataAad(disk)));
      await this.write(`${disk}.meta`, encrypt(this.key, Buffer.from(JSON.stringify(meta)), metaAad(disk)));
      this.index.set(meta.name, meta);
      return meta;
    });
  }

  /** Moves one skill into a folder ("" = top level). */
  setFolder(name: string, folder: string): Promise<SkillMeta> {
    const f = cleanFolder(folder);
    if (f === null) throw new SkillError('Ungültiger Ordnername.');
    return this.update(name, (m) => ({ ...m, folder: f, updatedAt: new Date().toISOString() }));
  }

  /** Renames or moves a folder with everything below it (also skills in the trash). Returns how many skills moved. */
  moveFolder(from: string, to: string): Promise<number> {
    const a = cleanFolder(from);
    const b = cleanFolder(to);
    if (!a || b === null) throw new SkillError('Ungültiger Ordnername.');
    if (b === a || b.startsWith(`${a}/`)) throw new SkillError('Ein Ordner kann nicht in sich selbst verschoben werden.');
    return this.serial(async () => {
      const hit = [...this.index.values()].filter((m) => m.folder === a || (m.folder ?? '').startsWith(`${a}/`));
      for (const m of hit) {
        const rest = (m.folder ?? '').slice(a.length);
        const next = cleanFolder(`${b}${rest}`);
        if (next === null) throw new SkillError('Der Ordner wäre zu tief verschachtelt.');
      }
      for (const m of hit) {
        const next = { ...m, folder: cleanFolder(`${b}${(m.folder ?? '').slice(a.length)}`) ?? '', updatedAt: new Date().toISOString() };
        const disk = this.diskName(m.name);
        await this.write(`${disk}.meta`, encrypt(this.key, Buffer.from(JSON.stringify(next)), metaAad(disk)));
        this.index.set(m.name, next);
      }
      return hit.length;
    });
  }

  setEnabled(name: string, enabled: boolean): Promise<SkillMeta> {
    return this.update(name, (m) => ({ ...m, enabled, updatedAt: new Date().toISOString() }));
  }

  trash(name: string): Promise<SkillMeta> {
    return this.update(name, (m) => ({ ...m, deletedAt: new Date().toISOString() }));
  }

  restore(name: string): Promise<SkillMeta> {
    return this.update(name, (m) => {
      const { deletedAt: _d, ...rest } = m;
      void _d;
      return { ...rest, updatedAt: new Date().toISOString() };
    });
  }

  /** Removes a skill for good (both files on disk). */
  purge(name: string): Promise<void> {
    return this.serial(async () => {
      if (!this.index.has(name)) throw new SkillError('Skill nicht gefunden.');
      const disk = this.diskName(name);
      for (const f of [`${disk}.bin`, `${disk}.meta`]) await unlink(join(this.dir, f)).catch(() => undefined);
      this.index.delete(name);
    });
  }

  private async purgeExpired(): Promise<void> {
    const limit = Date.now() - TRASH_DAYS * 86400_000;
    for (const m of [...this.index.values()]) if (m.deletedAt && Date.parse(m.deletedAt) < limit) await this.purge(m.name);
  }

  private update(name: string, fn: (m: SkillMeta) => SkillMeta): Promise<SkillMeta> {
    return this.serial(async () => {
      const cur = this.index.get(name);
      if (!cur) throw new SkillError('Skill nicht gefunden.');
      const next = fn(cur);
      const disk = this.diskName(name);
      await this.write(`${disk}.meta`, encrypt(this.key, Buffer.from(JSON.stringify(next)), metaAad(disk)));
      this.index.set(name, next);
      return next;
    });
  }

  private diskName(name: string): string {
    return createHmac('sha256', this.key).update(`skill:${name}`).digest('hex');
  }

  private async write(file: string, blob: Buffer): Promise<void> {
    const tmp = join(this.dir, `${file}.tmp`);
    await writeFile(tmp, blob, { mode: 0o600 });
    await rename(tmp, join(this.dir, file));
  }

  /** Runs `fn` while no write of this store is in progress and holds new writes until it is done (used by the backup). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.serial(fn);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/** Checks a skill completely before anything is written. */
export function buildMeta(input: SkillInput, previous?: SkillMeta): SkillMeta {
  if (!SKILL_NAME.test(input.name) || input.name.length > 64) throw new SkillError(`Ungültiger Name: ${input.name.slice(0, 80)}`);
  if (input.files.length === 0 || input.files.length > MAX_FILES) throw new SkillError(`Ein Skill darf 1 bis ${MAX_FILES} Dateien haben.`);
  const seen = new Set<string>();
  const files: SkillFile[] = [];
  let size = 0;
  for (const f of input.files) {
    const p = cleanSkillPath(f.path);
    if (!p) throw new SkillError(`Unzulässiger Dateipfad: ${f.path.slice(0, 120)}`);
    if (seen.has(p)) throw new SkillError(`Doppelte Datei: ${p}`);
    seen.add(p);
    if (isBinaryExecutable(f.data)) throw new SkillError(`${p} ist ein ausführbares Programm. Programme werden nicht gespeichert.`);
    size += f.data.length;
    files.push({ path: p, size: f.data.length, sha256: createHash('sha256').update(f.data).digest('hex'), script: isScript(p, f.data) });
  }
  if (!seen.has('SKILL.md')) throw new SkillError('SKILL.md fehlt.');
  if (size > MAX_SKILL_BYTES) throw new SkillError(`Skill ist größer als ${MAX_SKILL_BYTES / 1048576} MB.`);
  files.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)));
  const version = createHash('sha256').update(files.map((f) => `${f.path}\u0000${f.sha256}`).join('\n')).digest('hex');
  const now = new Date().toISOString();
  // A skill already in the library stays where the owner put it; a new one goes to the folder of the import.
  const folder = previous && !previous.deletedAt && previous.folder !== undefined ? previous.folder : cleanFolder(input.folder ?? '') ?? '';
  return {
    name: input.name,
    description: input.description,
    license: input.license,
    source: input.source.slice(0, 200),
    version,
    files,
    size,
    hasScripts: files.some((f) => f.script),
    enabled: previous && !previous.deletedAt ? previous.enabled : true,
    folder,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

const metaAad = (disk: string): Buffer => Buffer.from(`skillmeta:${disk}`);
// The content is checked against the SHA-256 of every file in the catalogue entry when it is read.
const dataAad = (disk: string): Buffer => Buffer.from(`skill:${disk}`);
