const MAX_PATH = 300;

/** A safe relative path in NFC with "/" separators, or null if it tries to leave the root or is empty. A drive letter is dropped. */
export function cleanPath(raw: string): string | null {
  const parts: string[] = [];
  const unified = raw.normalize('NFC').replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '');
  for (const part of unified.split('/')) {
    const p = part.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (p === '' || p === '.') continue;
    if (p === '..') return null;
    parts.push(p);
  }
  return parts.length === 0 ? null : parts.join('/');
}

/** Resolves `rel` (as written in a note) against the folder of `fromPath`. Null if it leaves the root. */
export function resolveRelative(fromPath: string, rel: string): string | null {
  const parts = rel.startsWith('/') ? [] : fromPath.split('/').slice(0, -1);
  for (const part of rel.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length === 0 ? null : parts.join('/');
}

export const dirOf = (p: string): string => p.split('/').slice(0, -1).join('/');
export const baseOf = (p: string): string => p.split('/').pop() ?? p;
export const stripExt = (p: string): string => p.replace(/\.[^./]+$/, '');
export const extOf = (p: string): string => (/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase();

/** The start of `s` with at most `max` UTF-16 units, never cut inside a character. */
function head(s: string, max: number): string {
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

/** Shortens a path to the server limit (300 UTF-16 units), never inside a character, and keeps the ending. */
export function fitPath(p: string): { path: string; cut: boolean } {
  if (p.length <= MAX_PATH) return { path: p, cut: false };
  const ext = /(\.[^./]{1,10})$/.exec(p)?.[1] ?? '';
  return { path: head(p.slice(0, p.length - ext.length), MAX_PATH - ext.length) + ext, cut: true };
}

/** Gives colliding paths (also by upper/lower case only) a numbered suffix and keeps every result within the length limit. */
export class PathSet {
  private readonly seen = new Set<string>();
  take(path: string): string {
    const ext = /(\.[^./]+)$/.exec(path)?.[1] ?? '';
    const stem = path.slice(0, path.length - ext.length);
    let candidate = fitPath(path).path;
    for (let n = 2; this.seen.has(candidate.toLowerCase()); n++) {
      const tail = ` (${n})${ext}`;
      candidate = head(stem, MAX_PATH - tail.length) + tail;
    }
    this.seen.add(candidate.toLowerCase());
    return candidate;
  }
}
