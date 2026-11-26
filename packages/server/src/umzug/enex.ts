import { createHash } from 'node:crypto';
import { canvasOutline, extractMeta, importJsonCanvas, mediaRefs, noteToEnml, parsePinnwand, sniffImage, toMarkdown, xmlAttr, xmlText } from '@backsaide/core';
import type { FileMeta } from '../vault/files.js';
import type { StoredNote } from '../storage/notes.js';
import type { PackContext } from './targets.js';
import { kindOf } from './targets.js';

/**
 * The Evernote export (ENEX, 6.8): one XML file after xml.evernote.com/pub/evernote-export3.dtd. Element order in a note
 * as the DTD fixes it: title, content, created, updated, tag*, note-attributes?, resource*. The content is an ENML
 * document (enml2.dtd) in a CDATA section. Each resource carries its bytes as base64 and its MD5 hash, which the
 * `<en-media hash=…>` of the content names. Dates are `yyyyMMddTHHmmssZ` (UTC). Limits of the DTD: title 1–255
 * characters, tags 1–100 characters without commas, content at most 5,242,880 characters, a resource at most 25 MB.
 */

export const ENEX_LIMITS = { title: 255, tag: 100, content: 5_242_880, resource: 25 * 1024 * 1024 } as const;

/**
 * Encoded resources kept for later notes of the same export, at most this many base64 characters at once (about 96 MB of
 * files). A resource over the budget is encoded again for each note that names it (correct, only slower).
 */
export const ENEX_CACHE_CHARS = 128 * 1024 * 1024;

interface Encoded {
  f: FileMeta;
  md5: string;
  mime: string;
  b64: string;
}

const enexDate = (iso: string): string => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

/** One line, no control characters, trimmed and cut to `max` (never empty: `fallback`). */
function oneLine(s: string, max: number, fallback: string): string {
  const t = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return t || fallback;
}

/** The MIME type a resource gets: by its first bytes, never by a claim of the uploader. */
export function resourceMime(bytes: Uint8Array, name: string): string {
  const img = sniffImage(bytes);
  if (img) return img;
  if (bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-') return 'application/pdf';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WAVE') return 'audio/wav';
  if (/\.mp3$/i.test(name) && bytes.length >= 3 && (String.fromCharCode(...bytes.subarray(0, 3)) === 'ID3' || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0))) return 'audio/mpeg';
  return 'application/octet-stream';
}

/** CDATA that cannot be ended early by its content. */
const cdata = (s: string): string => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

function tagsOf(n: StoredNote, ctx: PackContext): string[] {
  if (kindOf(n.path) !== 'md') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  // Tags from the index (no second parse of the note, review 6.8x R68X-1); without one (tests) from the text.
  for (const t of ctx.meta?.(n)?.tags ?? extractMeta(n.content).tags) {
    const tag = oneLine(t.tag.replace(/,/g, ' '), ENEX_LIMITS.tag, '');
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out.slice(0, 100);
}

/** The Markdown a note is written from (boards as an outline, views as their table with the person's rights). */
function markdownOf(n: StoredNote, ctx: PackContext): string {
  const kind = kindOf(n.path);
  if (kind === 'pinnwand' || kind === 'canvas') {
    try {
      return canvasOutline(kind === 'canvas' ? importJsonCanvas(n.content) : parsePinnwand(n.content));
    } catch {
      return '(Die Pinnwand ließ sich nicht lesen.)';
    }
  }
  if (kind === 'ansicht' || kind === 'base') {
    const r = ctx.view(n);
    return r ? toMarkdown(r) : '(Die Ansicht ließ sich nicht berechnen.)';
  }
  return n.content;
}

/**
 * Writes the ENEX file piece by piece: `put` gets text or bytes; `load` reads an attachment (null: gone meanwhile).
 * Resources are only the attachments the note itself embeds or links and the person may read (the export set).
 */
export async function writeEnex(ctx: PackContext, put: (chunk: string) => Promise<void>, load: (f: FileMeta) => Promise<Uint8Array | null>): Promise<void> {
  const byHash = new Map(ctx.set.files.map((f) => [f.hash, f] as const));
  const byName = new Map<string, FileMeta>();
  for (const f of [...ctx.set.files].sort((a, b) => a.hash.localeCompare(b.hash))) if (!byName.has(f.name.toLowerCase())) byName.set(f.name.toLowerCase(), f);
  const fileOf = (src: string): FileMeta | null => {
    const bsa = /^<?bsa:([0-9a-f]{64})>?$/.exec(src.trim());
    if (bsa) return byHash.get(bsa[1] as string) ?? null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
    let name = src;
    try {
      name = decodeURIComponent(src);
    } catch {
      /* as written */
    }
    return byName.get((name.split('/').pop() ?? '').toLowerCase()) ?? null;
  };
  // Review 6.8c: a resource many notes name is loaded, hashed and encoded once per export. Every note still carries its
  // bytes (ENEX has no shared resources); the encoded text is kept until its last note is written, within a budget.
  const refsOf = (n: StoredNote): FileMeta[] => {
    if (kindOf(n.path) !== 'md') return [];
    const out = new Map<string, FileMeta>();
    for (const ref of mediaRefs(n.content)) {
      const f = fileOf(ref);
      if (f && f.size <= ENEX_LIMITS.resource) out.set(f.hash, f);
    }
    return [...out.values()];
  };
  const left = new Map<string, number>();
  for (const n of ctx.set.notes) for (const f of refsOf(n)) left.set(f.hash, (left.get(f.hash) ?? 0) + 1);
  const cache = new Map<string, Encoded | null>();
  let cached = 0;
  const encode = async (f: FileMeta): Promise<Encoded | null> => {
    const hit = cache.get(f.hash);
    if (hit !== undefined) return hit;
    const bytes = await load(f);
    const e = !bytes || bytes.length > ENEX_LIMITS.resource ? null : { f, md5: createHash('md5').update(bytes).digest('hex'), mime: resourceMime(bytes, f.name), b64: Buffer.from(bytes).toString('base64') };
    if (e === null || cached + e.b64.length <= ENEX_CACHE_CHARS) {
      cache.set(f.hash, e);
      cached += e?.b64.length ?? 0;
    }
    return e;
  };
  const used = (hash: string): void => {
    const n = (left.get(hash) ?? 1) - 1;
    left.set(hash, n);
    if (n > 0) return;
    cached -= cache.get(hash)?.b64.length ?? 0;
    cache.delete(hash);
  };
  await put(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export3.dtd">\n<en-export export-date="${enexDate(ctx.now.toISOString())}" application="backsAIde" version="${xmlAttr(ctx.version)}">\n`);
  for (const n of ctx.set.notes) {
    const md = markdownOf(n, ctx);
    // Resources of this note (the hash ENML names is their MD5).
    const res = new Map<string, Encoded>();
    const refs = refsOf(n);
    for (const f of refs) {
      const e = await encode(f);
      if (e) res.set(f.hash, e);
    }
    let enml = noteToEnml(md, {
      resource: (src) => {
        const f = fileOf(src);
        const r = f ? res.get(f.hash) : undefined;
        return r ? { md5: r.md5, mime: r.mime } : null;
      },
    });
    // Too long for Evernote: cut the text in proportion until the ENML fits (escaping can make it several times longer
    // than its Markdown, review 6.8x R68X-10); at the end only the hint is left.
    let cut = md.length;
    for (let round = 0; enml.length > ENEX_LIMITS.content && round < 8; round++) {
      cut = round === 7 ? 0 : Math.floor((cut * (ENEX_LIMITS.content - 100_000)) / enml.length);
      enml = noteToEnml(`${md.slice(0, cut)}\n\n(Gekürzt: Die Notiz ist für Evernote zu lang.)`, { resource: () => null });
    }
    const title = oneLine(n.path.split('/').pop()?.replace(/\.(md|pinnwand|ansicht|base|canvas)$/i, '') ?? '', ENEX_LIMITS.title, 'Ohne Titel');
    const tags = tagsOf(n, ctx).map((t) => `<tag>${xmlText(t)}</tag>`).join('');
    await put(`<note><title>${xmlText(title)}</title><content>${cdata(enml)}</content><created>${enexDate(n.createdAt)}</created><updated>${enexDate(n.updatedAt)}</updated>${tags}`);
    for (const r of res.values()) {
      await put(`<resource><data encoding="base64">`);
      // Base64 in lines of 76 characters (whitespace is allowed in the data), written in slices.
      for (let i = 0; i < r.b64.length; i += 76 * 2000) await put(r.b64.slice(i, i + 76 * 2000).replace(/(.{76})/g, '$1\n'));
      await put(`</data><mime>${xmlText(r.mime)}</mime><resource-attributes><file-name>${xmlText(oneLine(r.f.name, 255, 'Datei'))}</file-name></resource-attributes></resource>`);
    }
    for (const f of refs) used(f.hash);
    await put('</note>\n');
  }
  await put('</en-export>\n');
}
