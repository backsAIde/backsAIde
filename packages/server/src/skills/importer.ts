import { readZipAsync } from '@backsaide/importer';
import { SkillError, checkFrontMatter, cleanFolder, isJunk, parseFrontMatter } from './skillmd.js';
import { buildMeta, type SkillInput, type SkillStore } from './store.js';

/**
 * Import of skills from a ZIP (one or many skill folders, e.g. the whole ~/.claude/skills folder zipped)
 * or from a single SKILL.md. A dry run lists what would happen; the real run imports the chosen skills.
 */

export interface SkillCandidate {
  name: string;
  folder: string;
  /** Folder in the library a new skill goes to (the ZIP's folders without one common top folder, after the chosen target). */
  target: string;
  description: string;
  license: string;
  files: number;
  size: number;
  hasScripts: boolean;
  /** A skill of this name exists (active or switched off) / lies in the trash. */
  exists: boolean;
  inTrash: boolean;
  /** Same content as the stored one: nothing to do. */
  unchanged: boolean;
  warnings: string[];
  error?: string;
}

export interface SkillImportResult {
  ok: boolean;
  dry: boolean;
  candidates: SkillCandidate[];
  imported: string[];
  skipped: string[];
  ignoredFiles: number;
  error?: string;
}

interface Parsed {
  cand: SkillCandidate;
  input?: SkillInput;
}

export const MAX_SKILL_UPLOAD = 300 * 1024 * 1024;

export async function readSkillUpload(fileName: string, bytes: Uint8Array): Promise<{ files: { path: string; data: Uint8Array }[] }> {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  if (/\.zip$/i.test(base)) return { files: (await readZipAsync(bytes)).map((f) => ({ path: f.path, data: f.data })) };
  if (/\.md$/i.test(base)) return { files: [{ path: 'SKILL.md', data: bytes }] };
  throw new SkillError('Erlaubt sind eine .zip-Datei mit Skill-Ordnern oder eine einzelne SKILL.md.');
}

/** Splits the uploaded files into skills: every SKILL.md starts one, its folder holds its files. */
export function parseSkills(fileName: string, files: { path: string; data: Uint8Array }[], store: SkillStore, into = ''): { parsed: Parsed[]; ignoredFiles: number } {
  const usable = files.filter((f) => !isJunk(f.path));
  const roots = usable.filter((f) => /(^|\/)SKILL\.md$/i.test(f.path)).map((f) => f.path.replace(/(^|\/)SKILL\.md$/i, '')).sort((a, b) => b.length - a.length);
  if (roots.length === 0) throw new SkillError('Keine SKILL.md gefunden. Jeder Skill braucht einen Ordner mit einer Datei SKILL.md.');
  const groups = new Map<string, { path: string; data: Uint8Array }[]>(roots.map((r) => [r, []]));
  let ignoredFiles = files.length - usable.length;
  for (const f of usable) {
    const root = roots.find((r) => r === '' || f.path.startsWith(`${r}/`));
    if (root === undefined) {
      ignoredFiles++;
      continue;
    }
    const rel = root === '' ? f.path : f.path.slice(root.length + 1);
    groups.get(root)?.push({ path: /^SKILL\.md$/i.test(rel) ? 'SKILL.md' : rel, data: f.data });
  }
  const source = `Import ${fileName.split(/[\\/]/).pop() ?? fileName}`.slice(0, 200);
  // The folders above each skill folder become library folders. Only one top folder that holds everything
  // (e.g. "skills" from a zipped ~/.claude/skills) is left out, so "skills/Recht/x" still lands in "Recht".
  const parents = roots.map((r) => r.split('/').slice(0, -1));
  const first = parents[0]?.[0];
  const common = first !== undefined && parents.every((p) => p[0] === first) ? 1 : 0;
  const parsed: Parsed[] = [];
  for (const [root, group] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const folder = root.split('/').pop() ?? '';
    const below = root.split('/').slice(common, -1).join('/');
    const target = cleanFolder([into, below].filter(Boolean).join('/'));
    const cand: SkillCandidate = { name: folder || '?', folder: root || '(oberste Ebene)', target: target ?? into, description: '', license: '', files: group.length, size: group.reduce((n, f) => n + f.data.length, 0), hasScripts: false, exists: false, inTrash: false, unchanged: false, warnings: [] };
    try {
      const md = group.find((f) => f.path === 'SKILL.md');
      if (!md) throw new SkillError('SKILL.md fehlt.');
      const { fm } = parseFrontMatter(Buffer.from(md.data).toString('utf8'));
      const chk = checkFrontMatter(fm, folder);
      cand.name = chk.name;
      cand.description = chk.description;
      cand.license = chk.license;
      cand.warnings.push(...chk.warnings);
      if (target === null) cand.warnings.push('Ordner aus der ZIP-Datei ist nicht erlaubt oder zu tief; der Skill kommt in den gewählten Ordner.');
      const have0 = store.meta(chk.name);
      if (have0 && !have0.deletedAt) cand.target = have0.folder ?? '';
      const input: SkillInput = { name: chk.name, description: chk.description, license: chk.license, source, files: group, folder: target ?? into };
      const meta = buildMeta(input);
      cand.hasScripts = meta.hasScripts;
      const have = store.meta(chk.name);
      cand.exists = Boolean(have && !have.deletedAt);
      cand.inTrash = Boolean(have?.deletedAt);
      cand.unchanged = Boolean(have && !have.deletedAt && have.version === meta.version);
      if (!cand.license) cand.warnings.push('Keine Lizenzangabe.');
      parsed.push({ cand, input });
    } catch (e) {
      cand.error = e instanceof SkillError ? e.message : `Nicht lesbar (${e instanceof Error ? e.message : String(e)})`;
      parsed.push({ cand });
    }
  }
  const names = new Map<string, number>();
  for (const p of parsed) if (p.input) names.set(p.cand.name, (names.get(p.cand.name) ?? 0) + 1);
  for (const p of parsed) if (p.input && (names.get(p.cand.name) ?? 0) > 1) {
    p.cand.error = `Der Name „${p.cand.name}“ kommt in der Datei mehrfach vor.`;
    delete p.input;
  }
  return { parsed, ignoredFiles };
}

let busy = false;

/**
 * `replace`: names of existing skills that may be overwritten (the owner ticked them in the preview).
 * Without it an existing skill is skipped. A skill in the trash is replaced and comes back.
 */
export async function runSkillImport(store: SkillStore, fileName: string, bytes: Uint8Array, dry: boolean, replace: Set<string>, into = ''): Promise<SkillImportResult> {
  const empty = { dry, candidates: [], imported: [], skipped: [], ignoredFiles: 0 };
  if (busy) return { ok: false, ...empty, error: 'Es läuft schon ein Import. Bitte kurz warten.' };
  busy = true;
  try {
    let parsed: Parsed[];
    let ignoredFiles: number;
    try {
      ({ parsed, ignoredFiles } = parseSkills(fileName, (await readSkillUpload(fileName, bytes)).files, store, into));
    } catch (e) {
      return { ok: false, ...empty, error: e instanceof Error ? e.message : String(e) };
    }
    const candidates = parsed.map((p) => p.cand);
    if (dry) return { ok: true, dry, candidates, imported: [], skipped: [], ignoredFiles };
    const imported: string[] = [];
    const skipped: string[] = [];
    for (const p of parsed) {
      if (!p.input || p.cand.unchanged || (p.cand.exists && !replace.has(p.cand.name))) {
        skipped.push(p.cand.name);
        continue;
      }
      try {
        await store.put(p.input);
        if (p.cand.inTrash) await store.restore(p.cand.name);
        imported.push(p.cand.name);
      } catch (e) {
        p.cand.error = e instanceof Error ? e.message : String(e);
        skipped.push(p.cand.name);
      }
    }
    return { ok: true, dry, candidates, imported, skipped, ignoredFiles };
  } finally {
    busy = false;
  }
}
