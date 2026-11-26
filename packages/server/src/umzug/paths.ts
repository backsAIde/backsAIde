/**
 * File names inside export packages (6.8): safe on Windows, macOS and Linux and never outside the package. Every part
 * of a path is cleaned on its own: no control or reserved characters (`<>:"/\|?*`), no leading or trailing dots and
 * spaces (so no `.` or `..`), no Windows device names (CON, PRN, AUX, NUL, COM1–9, LPT1–9, also with an extension),
 * at most 120 characters. Names are compared without case, as Windows and macOS do.
 */

// Review 6.8x (R68X-11): also the console devices CONIN$ and CONOUT$.
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;

/** Without leading and trailing dots and spaces (by hand: `[. ]+$` backtracks on long runs, R68B-7). */
function trimDots(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && (s.charAt(a) === '.' || s.charAt(a) === ' ')) a++;
  while (b > a && (s.charAt(b - 1) === '.' || s.charAt(b - 1) === ' ')) b--;
  return s.slice(a, b);
}

/** One clean part of a path (never empty). */
export function safeSegment(raw: string, fallback = '_'): string {
  // Review 6.8b (R68B-7): format controls (bidi overrides like U+202E) would show another extension than the real one.
  let s = trimDots(raw.normalize('NFC').replace(/\p{Cf}+/gu, '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_'));
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
    s = trimDots(s.slice(0, 120 - ext.length)) + ext;
  }
  if (s === '') s = fallback;
  if (RESERVED.test(s)) s = `_${s}`;
  return s;
}

/** A clean relative path: each part through `safeSegment`; empty parts dropped. */
export function safePath(raw: string): string {
  return raw.split(/[\\/]+/).filter((p) => p !== '').map((p) => safeSegment(p)).join('/') || '_';
}

/** Claims a unique path in `taken` (lower-case keys); a taken one gets " (2)", " (3)" … before its extension. */
export function claimPath(taken: Set<string>, path: string): string {
  let out = path;
  const slash = path.lastIndexOf('/');
  const dir = slash < 0 ? '' : path.slice(0, slash + 1);
  const file = path.slice(slash + 1);
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = `${dir}${stem} (${n})${ext}`;
  taken.add(out.toLowerCase());
  return out;
}

/** Hands out unique paths (case-insensitive); a taken one gets " (2)", " (3)" … before its extension. */
export class PathSet {
  private readonly taken = new Set<string>();

  constructor(reserved: string[] = []) {
    for (const r of reserved) this.taken.add(r.toLowerCase());
  }

  claim(path: string): string {
    return claimPath(this.taken, path);
  }

  has(path: string): boolean {
    return this.taken.has(path.toLowerCase());
  }
}

/** A path relative from the folder of `from` to `to` (both package paths with `/`). */
export function relativePath(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

/** A relative path as a Markdown link destination: every part percent-encoded (spaces become %20). */
export function linkTarget(rel: string): string {
  return rel.split('/').map((p) => (p === '..' ? p : encodeURIComponent(p))).join('/');
}
