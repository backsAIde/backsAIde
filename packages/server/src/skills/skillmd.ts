/**
 * Agent Skills format (agentskills.io): a folder with SKILL.md (YAML front matter + Markdown) and optional files.
 * Only what the skill library needs is parsed here: name, description, license. Everything is plain text handling;
 * nothing in a skill is ever executed by the server.
 */

export class SkillError extends Error {}

export interface FrontMatter {
  name?: string;
  description?: string;
  license?: string;
}

/** Spec: 1-64 characters, lower-case letters, digits and single hyphens, not at the start or end. */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The owner's folders in the library: only for order, every skill stays in Claude's catalogue. */
export const FOLDER_DEPTH = 5;
const FOLDER_SEGMENT = /^[\p{L}\p{N}][\p{L}\p{N} ._&+()-]{0,39}$/u;

/**
 * A folder like "Recht/DSGVO": up to 5 levels, each 1 to 40 letters, digits, spaces and . _ - & + ( ).
 * Spaces around slashes and empty levels are removed; "" is the top level. Returns null if it is not allowed.
 */
export function cleanFolder(raw: string): string | null {
  if (raw.length > 300) return null;
  const parts = raw.normalize('NFC').split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length > FOLDER_DEPTH) return null;
  for (const p of parts) if (!FOLDER_SEGMENT.test(p) || p.endsWith('.') || p === '..') return null;
  return parts.join('/');
}
export const MAX_NAME = 64;
/** The spec allows 1024 characters; longer descriptions are kept but flagged, because Claude cuts them. */
export const MAX_DESCRIPTION = 4096;
export const SPEC_DESCRIPTION = 1024;
export const MAX_FILES = 512;
export const MAX_SKILL_BYTES = 16 * 1024 * 1024;
const MAX_PATH = 240;
const MAX_DEPTH = 8;

/** Reads name, description and license from the front matter. Supports plain, quoted and block (| and >) values. */
export function parseFrontMatter(text: string): { fm: FrontMatter; body: string } {
  const t = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  if (!t.startsWith('---\n')) throw new SkillError('SKILL.md beginnt nicht mit einem Kopfbereich (---).');
  const end = t.indexOf('\n---', 4);
  if (end < 0) throw new SkillError('SKILL.md: Kopfbereich wird nicht mit --- abgeschlossen.');
  const head = t.slice(4, end).split('\n');
  const body = t.slice(t.indexOf('\n', end + 1) + 1);
  const fm: FrontMatter = {};
  for (let i = 0; i < head.length; i++) {
    const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(head[i] ?? '');
    if (!m) continue;
    const key = m[1] as string;
    let raw = (m[2] ?? '').trim();
    if (raw === '|' || raw === '>' || raw === '|-' || raw === '>-' || raw === '|+' || raw === '>+') {
      const lines: string[] = [];
      while (i + 1 < head.length && (/^\s+\S/.test(head[i + 1] ?? '') || (head[i + 1] ?? '') === '')) lines.push((head[++i] ?? '').trim());
      raw = raw.startsWith('|') ? lines.join('\n').trim() : lines.join(' ').replace(/\s+/g, ' ').trim();
    } else if (raw === '') {
      continue; // nested mapping such as metadata: is not needed here
    } else {
      // Plain multi-line values continue on indented lines.
      while (i + 1 < head.length && /^\s+\S/.test(head[i + 1] ?? '') && !/^\s+[\w-]+:/.test(head[i + 1] ?? '')) raw += ' ' + (head[++i] ?? '').trim();
      raw = unquote(raw);
    }
    if (key === 'name' || key === 'description' || key === 'license') fm[key] = raw;
  }
  return { fm, body };
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/** Problems that stop a skill from being stored; warnings are only shown. */
export function checkFrontMatter(fm: FrontMatter, folder: string): { name: string; description: string; license: string; warnings: string[] } {
  const warnings: string[] = [];
  const name = (fm.name ?? folder).trim();
  if (!name) throw new SkillError('Name fehlt.');
  if (name.length > MAX_NAME || !SKILL_NAME.test(name)) throw new SkillError(`Name „${name.slice(0, 80)}“ entspricht nicht dem Skill-Format (nur a-z, 0-9 und einzelne Bindestriche, höchstens 64 Zeichen).`);
  if (fm.name && folder && fm.name !== folder) warnings.push(`Ordnername „${folder}“ weicht vom Namen ab.`);
  const description = (fm.description ?? '').trim();
  if (!description) throw new SkillError('Beschreibung (description) fehlt.');
  if (description.length > MAX_DESCRIPTION) throw new SkillError(`Beschreibung ist länger als ${MAX_DESCRIPTION} Zeichen.`);
  if (description.length > SPEC_DESCRIPTION) warnings.push(`Beschreibung hat ${description.length} Zeichen; Claude kürzt ab ${SPEC_DESCRIPTION}.`);
  return { name, description, license: (fm.license ?? '').trim().slice(0, 200), warnings };
}

/** A safe relative path inside a skill: forward slashes, no empty, dot or dot-dot parts, no control characters. */
export function cleanSkillPath(p: string): string | null {
  const s = p.replace(/\\/g, '/');
  if (s.length === 0 || s.length > MAX_PATH || s.startsWith('/') || /[\u0000-\u001f\u007f:*?"<>|]/.test(s)) return null;
  const parts = s.split('/');
  if (parts.length > MAX_DEPTH || parts.some((x) => x === '' || x === '.' || x === '..' || x === '__proto__')) return null;
  return parts.join('/');
}

/** Executable binaries are refused: a skill library holds instructions, not programs for the server or other machines. */
export function isBinaryExecutable(b: Uint8Array): boolean {
  const h = (n: number) => b[n] ?? -1;
  if (h(0) === 0x7f && h(1) === 0x45 && h(2) === 0x4c && h(3) === 0x46) return true; // ELF
  if (h(0) === 0x4d && h(1) === 0x5a) return true; // Windows PE (MZ)
  const m = ((h(0) << 24) | (h(1) << 16) | (h(2) << 8) | h(3)) >>> 0;
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(m); // Mach-O
}

const SCRIPT_EXT = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|ps1|psm1|bat|cmd|rb|pl|php|lua|vbs|jar)$/i;

/** Scripts are stored and marked; they are never run by the server. */
export function isScript(path: string, b: Uint8Array): boolean {
  return SCRIPT_EXT.test(path) || (b[0] === 0x23 && b[1] === 0x21); // #!
}

/** Junk that archivers and operating systems add; it is skipped, not imported. */
export function isJunk(path: string): boolean {
  return /(^|\/)(__MACOSX|\.git|\.svn|node_modules)(\/|$)/.test(path) || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(path);
}

export function mimeFor(path: string): string {
  if (/\.md$/i.test(path)) return 'text/markdown';
  if (/\.json$/i.test(path)) return 'application/json';
  if (/\.(png)$/i.test(path)) return 'image/png';
  if (/\.(jpe?g)$/i.test(path)) return 'image/jpeg';
  if (/\.(gif)$/i.test(path)) return 'image/gif';
  if (/\.(webp)$/i.test(path)) return 'image/webp';
  if (/\.(svg)$/i.test(path)) return 'image/svg+xml';
  if (/\.(pdf)$/i.test(path)) return 'application/pdf';
  return isTextName(path) ? 'text/plain' : 'application/octet-stream';
}

export function isTextName(path: string): boolean {
  return /\.(md|txt|json|ya?ml|toml|csv|tsv|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|py|sh|bash|ps1|bat|cmd|rb|pl|lua|ini|cfg|conf|sql|svg|tex|rst)$/i.test(path) || !/\.[^/]+$/.test(path);
}
