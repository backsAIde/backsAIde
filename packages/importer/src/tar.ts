import { ImportError, type SourceFile } from './types.js';

/** Minimal, bounded TAR reader (ustar/pax/gnu long names) for Joplin JEX files. Only regular files are returned. */
export interface TarLimits {
  maxEntries: number;
  maxTotalBytes: number;
}

export const DEFAULT_TAR_LIMITS: TarLimits = { maxEntries: 200_000, maxTotalBytes: 4 * 1024 * 1024 * 1024 };

const text = (b: Uint8Array, from: number, len: number): string => {
  const s = b.subarray(from, from + len);
  const z = s.indexOf(0);
  return new TextDecoder().decode(z < 0 ? s : s.subarray(0, z));
};

export function readTar(data: Uint8Array, limits: TarLimits = DEFAULT_TAR_LIMITS): SourceFile[] {
  const out: SourceFile[] = [];
  let pos = 0;
  let total = 0;
  let longName: string | null = null;
  let ended = false;
  while (pos + 512 <= data.length) {
    const head = data.subarray(pos, pos + 512);
    if (head.every((x) => x === 0)) {
      ended = true;
      break;
    }
    const magic = text(head, 257, 5);
    if (magic !== 'ustar' && out.length === 0 && pos === 0 && !/^[\x20-\x7e]+$/.test(text(head, 0, 100))) throw new ImportError('Keine gültige TAR-Datei.');
    const sizeStr = text(head, 124, 12).trim();
    const size = /^[0-7]+$/.test(sizeStr) ? parseInt(sizeStr, 8) : NaN;
    if (!Number.isFinite(size) || size < 0 || pos + 512 + size > data.length) throw new ImportError('TAR-Datei ist beschädigt oder abgeschnitten.');
    const type = String.fromCharCode(head[156] ?? 48);
    const body = data.subarray(pos + 512, pos + 512 + size);
    pos += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = text(body, 0, body.length);
      continue;
    }
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body));
      if (m) longName = m[1] ?? null;
      continue;
    }
    if (type === 'g') continue;
    const prefix = text(head, 345, 155);
    const name = longName ?? (prefix !== '' && magic === 'ustar' ? `${prefix}/${text(head, 0, 100)}` : text(head, 0, 100));
    longName = null;
    if (type !== '0' && type !== '\0') continue;
    if (out.length >= limits.maxEntries) throw new ImportError('TAR-Datei enthält zu viele Einträge.');
    total += size;
    if (total > limits.maxTotalBytes) throw new ImportError('TAR-Datei ist entpackt zu groß.');
    out.push({ path: name, data: body.slice() });
  }
  // Without the end marker the file was cut off and entries may be missing: refuse instead of importing half.
  if (!ended) throw new ImportError('TAR-Datei ist abgeschnitten (Endkennung fehlt).');
  return out;
}
