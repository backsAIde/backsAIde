import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Language files (7.4.5): an admin adds an interface language as a JSON file, e.g. one contributed by the community.
 * German is the source (the keys are the German texts of the interface), English is built into the page; a file adds
 * any other language and can never replace those two. The files live in `<data>/languages/<code>.json`, put there by
 * an admin through the page or by hand. Every file is checked here, on the server, before anything of it reaches a
 * page: the texts are plain text only (no markup, no links, no control or bidi override characters), as long as the
 * German text at most by a factor, with exactly the placeholders of the German text. A file with one bad text is
 * refused as a whole, so a translator sees every problem at once and nothing half-checked is ever served.
 */

export const LANG_DIR = 'languages';
/** Size of a whole file (bytes of its JSON). */
export const MAX_PACK_BYTES = 1024 * 1024;
export const MAX_PACK_ENTRIES = 5000;
/** A translation may be this many times as long as its German text (at least {@link MIN_VALUE_ROOM} characters)... */
export const VALUE_FACTOR = 3;
export const MIN_VALUE_ROOM = 40;
/** ...and never longer than this. */
export const MAX_VALUE = 2000;
export const MAX_KEY = 2000;
export const MAX_ERRORS = 50;
/** All keys and translations of a file together (characters); a file is checked in well under a second at this size. */
export const MAX_PACK_CHARS = 1024 * 1024;
/** Language files a server serves; further files are listed as not passing. */
export const MAX_PACK_FILES = 50;

export const CODE_RX = /^[a-z]{2}(-[A-Z]{2})?$/;
/** Built into the page; a file can never take their place. */
export const BUILT_IN = ['de', 'en'] as const;
const VERSION_RX = /^\d{1,4}(\.\d{1,4}){0,2}$/;

export interface LangPack {
  code: string;
  name: string;
  version: string;
  texts: Record<string, string>;
}

export interface LangInfo {
  code: string;
  name: string;
  version: string;
  entries: number;
}

export type PackProblem =
  | 'not_object' | 'too_large' | 'too_many' | 'code' | 'code_builtin' | 'name' | 'version' | 'texts'
  | 'key' | 'not_text' | 'markup' | 'link' | 'control' | 'bidi' | 'too_long' | 'placeholders';

export interface PackError {
  problem: PackProblem;
  /** The German text the problem is in (shortened), for entry problems. */
  key?: string;
}

export type PackCheck = { ok: true; pack: LangPack } | { ok: false; errors: PackError[] };

/** `<a`, `</a`, `<!--`, `<?xml`, `<svg`: anything that starts a tag. A lone `<` (as in "a < b") stays allowed. */
const MARKUP = /<[A-Za-z/!?]/;
/** Entities would turn into markup wherever text is ever put into HTML; plain text never needs them. */
const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z]{2,10});/i;
/** Control characters (C0 except tab and line feed, DEL, C1). */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;
/** Bidi embeddings, overrides and isolates, and invisible characters that hide or reorder text. */
const BIDI = /[‪-‮⁦-⁩​⁠﻿؜]/;
/*
 * Links of any form: a scheme, `www.`, an e-mail address, an IPv4 or IPv6 address or a domain name, also with letters
 * beyond Latin (IDN) or as punycode. Security review 7.4.5: every quantifier is bounded and every pattern starts only
 * where a word starts (lookbehind), so a match attempt costs a fixed number of steps and a check stays linear in the
 * length of the text, whatever it holds (before, long runs without spaces took seconds).
 */
const LETTER = String.raw`[\p{L}\p{N}]`;
const LABEL = String.raw`${LETTER}(?:[\p{L}\p{N}-]{0,61}${LETTER})?`;
const DOMAIN = String.raw`(?:${LABEL}\.){1,8}(?:\p{L}{2,24}|xn--[a-z0-9-]{1,59})(?![\p{L}\p{N}])`;
const HEX = '[0-9a-f]{1,4}';
const IPV6 = String.raw`(?<![\p{L}\p{N}:])(?:(?:${HEX}:){7}${HEX}|(?:${HEX}:){1,7}:(?:${HEX}(?::${HEX}){0,6})?|::${HEX}(?::${HEX}){0,6})(?![\p{L}\p{N}:])`;
const IPV4 = String.raw`(?<![\p{N}.])(?:\d{1,3}\.){3}\d{1,3}(?!\.?\p{N})`;
const LINKS = new RegExp(
  [
    String.raw`\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s]*`,
    String.raw`\b(?:javascript|data|vbscript|mailto|tel|sms|file):[^\s]*`,
    String.raw`\bwww\.[^\s]*`,
    String.raw`(?<![^\s<>()\[\]{},;:"'])[^\s@<>()\[\]{},;:"']{1,64}@${DOMAIN}`,
    IPV6,
    IPV4,
    String.raw`(?<![\p{L}\p{N}-])${DOMAIN}(?:\/[^\s]*)?`,
  ].join('|'),
  'giu',
);
const PLACEHOLDER = /\{(\w+)\}/g;

const short = (s: string): string => (s.length > 80 ? `${s.slice(0, 77)}...` : s);
const placeholders = (s: string): string => [...s.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '').sort().join('\u0000');
const links = (s: string): string[] => [...s.matchAll(LINKS)].map((m) => m[0].toLowerCase());

/** The problem of one translation, or null when it is fine. Links and line feeds only where the German text has the same. */
export function checkEntry(de: string, value: unknown): PackProblem | null {
  if (typeof value !== 'string') return 'not_text';
  if (de === '' || de.length > MAX_KEY || CONTROL.test(de)) return 'key';
  // Lengths first: no pattern ever runs over a text longer than the caps.
  if (value.length > Math.min(MAX_VALUE, Math.max(MIN_VALUE_ROOM, VALUE_FACTOR * de.length))) return 'too_long';
  if (CONTROL.test(value) || (value.includes('\n') && !de.includes('\n')) || (value.includes('\t') && !de.includes('\t'))) return 'control';
  if (BIDI.test(value)) return 'bidi';
  if (MARKUP.test(value) || ENTITY.test(value)) return 'markup';
  const own = new Set(links(de));
  if (links(value).some((l) => !own.has(l))) return 'link';
  if (placeholders(value) !== placeholders(de)) return 'placeholders';
  return null;
}

/** Plain text of the header (the language's name): no markup, links, control or bidi characters, at most 40 characters. */
function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s === '' || s.length > 40 || CONTROL.test(s) || BIDI.test(s) || MARKUP.test(s) || ENTITY.test(s) || links(s).length > 0 || /[{}<>]/.test(s)) return null;
  return s;
}

/** Checks a language file (its parsed JSON and its size in bytes). Entries with an empty translation are left out. */
export function checkPack(raw: unknown, bytes: number): PackCheck {
  if (bytes > MAX_PACK_BYTES) return { ok: false, errors: [{ problem: 'too_large' }] };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, errors: [{ problem: 'not_object' }] };
  const o = raw as Record<string, unknown>;
  const errors: PackError[] = [];
  const code = typeof o.code === 'string' ? o.code : '';
  if (!CODE_RX.test(code)) errors.push({ problem: 'code' });
  else if ((BUILT_IN as readonly string[]).includes(code)) errors.push({ problem: 'code_builtin' });
  const name = cleanName(o.name);
  if (name === null) errors.push({ problem: 'name' });
  const version = typeof o.version === 'string' && VERSION_RX.test(o.version) ? o.version : null;
  if (version === null) errors.push({ problem: 'version' });
  const t = o.texts;
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return { ok: false, errors: [...errors, { problem: 'texts' }] };
  const entries = Object.entries(t as Record<string, unknown>);
  if (entries.length > MAX_PACK_ENTRIES) return { ok: false, errors: [...errors, { problem: 'too_many' }] };
  const texts: Record<string, string> = Object.create(null) as Record<string, string>;
  let chars = 0;
  for (const [de, value] of entries) {
    chars += de.length + (typeof value === 'string' ? value.length : 0);
    if (chars > MAX_PACK_CHARS) return { ok: false, errors: [...errors, { problem: 'too_large' }] };
    if (value === '') continue;
    const p = checkEntry(de, value);
    if (p) {
      if (errors.length < MAX_ERRORS) errors.push({ problem: p, key: short(de) });
      continue;
    }
    texts[de] = value as string;
  }
  if (errors.length > 0 || name === null || version === null) return { ok: false, errors };
  return { ok: true, pack: { code, name, version, texts } };
}

export class LangPackError extends Error {
  constructor(readonly errors: PackError[]) {
    super('invalid language file');
  }
}

/**
 * Checked files by path, valid while the file keeps its time and size (security review 7.4.5): a GET reads and checks a
 * file only after it changed, never on every request.
 */
const checked = new Map<string, { mtimeMs: number; size: number; result: PackCheck }>();

/** The language files in the data folder. Read on demand; nothing unchecked is ever returned. */
export class LangPackStore {
  constructor(private readonly dataDir: string) {}

  private get dir(): string {
    return join(this.dataDir, LANG_DIR);
  }

  private path(code: string): string {
    if (!CODE_RX.test(code)) throw new LangPackError([{ problem: 'code' }]);
    return join(this.dir, `${code}.json`);
  }

  /** The checked file of a language, or null when there is none (or it does not pass, then it is never served). */
  async get(code: string): Promise<LangPack | null> {
    if (!CODE_RX.test(code) || (BUILT_IN as readonly string[]).includes(code)) return null;
    const r = await this.read(code);
    return r && r.ok && r.pack.code === code ? r.pack : null;
  }

  private async read(code: string): Promise<PackCheck | null> {
    const p = this.path(code);
    try {
      const s = await stat(p);
      if (!s.isFile()) return null;
      if (s.size > MAX_PACK_BYTES) return { ok: false, errors: [{ problem: 'too_large' }] };
      const hit = checked.get(p);
      if (hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size) return hit.result;
      const text = await readFile(p, 'utf8');
      let result: PackCheck;
      try {
        result = checkPack(JSON.parse(text) as unknown, Buffer.byteLength(text));
      } catch {
        result = { ok: false, errors: [{ problem: 'not_object' }] };
      }
      if (checked.size >= 4 * MAX_PACK_FILES) checked.clear();
      checked.set(p, { mtimeMs: s.mtimeMs, size: s.size, result });
      return result;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  /** Every file of the folder: the good ones, and (for admins) the ones that do not pass with their problems. */
  async list(): Promise<{ languages: LangInfo[]; broken: { file: string; errors: PackError[] }[] }> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { languages: [], broken: [] };
      throw e;
    }
    const languages: LangInfo[] = [];
    const broken: { file: string; errors: PackError[] }[] = [];
    let files = 0;
    for (const f of names.sort()) {
      if (!f.endsWith('.json')) continue;
      // Only so many files are read; the rest are named, unread.
      if (++files > MAX_PACK_FILES) {
        broken.push({ file: f.slice(0, 80), errors: [{ problem: 'too_many' }] });
        continue;
      }
      const code = f.slice(0, -5);
      if (!CODE_RX.test(code) || (BUILT_IN as readonly string[]).includes(code)) {
        broken.push({ file: f.slice(0, 80), errors: [{ problem: CODE_RX.test(code) ? 'code_builtin' : 'code' }] });
        continue;
      }
      const r = await this.read(code);
      if (!r) continue;
      if (!r.ok) broken.push({ file: f, errors: r.errors });
      else if (r.pack.code !== code) broken.push({ file: f, errors: [{ problem: 'code' }] });
      else languages.push({ code, name: r.pack.name, version: r.pack.version, entries: Object.keys(r.pack.texts).length });
    }
    return { languages, broken };
  }

  /** Checks and stores a file (it replaces an older file of the same language). Stored is the checked form only. */
  async put(raw: unknown, bytes: number): Promise<LangInfo> {
    const r = checkPack(raw, bytes);
    if (!r.ok) throw new LangPackError(r.errors);
    const p = this.path(r.pack.code);
    await mkdir(this.dir, { recursive: true });
    const others = (await readdir(this.dir)).filter((f) => f.endsWith('.json') && f !== `${r.pack.code}.json`);
    if (others.length >= MAX_PACK_FILES) throw new LangPackError([{ problem: 'too_many' }]);
    await writeFile(`${p}.tmp`, JSON.stringify(r.pack, null, 1), { mode: 0o644 });
    await rename(`${p}.tmp`, p);
    checked.delete(p);
    return { code: r.pack.code, name: r.pack.name, version: r.pack.version, entries: Object.keys(r.pack.texts).length };
  }

  /** Removes the file of a language; false when there was none. */
  async remove(code: string): Promise<boolean> {
    const p = this.path(code);
    try {
      await stat(p);
    } catch {
      return false;
    }
    await rm(p, { force: true });
    checked.delete(p);
    return true;
  }
}
