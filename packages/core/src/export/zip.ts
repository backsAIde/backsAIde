/**
 * A small ZIP writer (6.8 exports) for the Office files the page and the server build (DOCX, XLSX): every entry is
 * stored or, when the caller passes a raw-deflate function (the server: fflate), compressed. Written from the public
 * ZIP specification (PKWARE APPNOTE.TXT 6.3.10, sections 4.3 and 4.4): local headers, central directory, end record.
 * No ZIP64: in-memory files of an export are far below 4 GiB and 65,535 entries; larger input is refused.
 */

export interface ZipEntry {
  /** Path inside the archive with `/` (no leading slash, no `..`). */
  name: string;
  data: Uint8Array | string;
}

export class ZipError extends Error {}

const enc = new TextEncoder();

let table: Uint32Array | null = null;
function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

/** CRC-32 (ISO 3309 polynomial, as the ZIP format uses it). */
export function crc32(data: Uint8Array): number {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = (t[(c ^ (data[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** True for a name that is safe inside an archive: relative, no `..`, no backslash, no control characters. */
export function safeEntryName(name: string): boolean {
  if (name === '' || name.length > 1000 || name.startsWith('/') || name.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(name)) return false;
  return name.split('/').every((p) => p !== '' && p !== '.' && p !== '..');
}

/** DOS date and time of a moment (local fields of the UTC time, as many tools write; 1980 at the earliest). */
function dosTime(d: Date): { date: number; time: number } {
  const y = Math.max(1980, d.getUTCFullYear());
  return {
    date: ((y - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
  };
}

/**
 * The archive as bytes. `deflate` (raw DEFLATE, RFC 1951) is used for an entry when it makes it smaller.
 * Names are UTF-8 (general purpose bit 11).
 */
export function zipFiles(entries: ZipEntry[], opts: { deflate?: (data: Uint8Array) => Uint8Array; when?: Date } = {}): Uint8Array {
  if (entries.length > 65_000) throw new ZipError('too many entries');
  const { date, time } = dosTime(opts.when ?? new Date());
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const e of entries) {
    if (!safeEntryName(e.name)) throw new ZipError(`unsafe entry name: ${e.name.slice(0, 80)}`);
    if (seen.has(e.name.toLowerCase())) throw new ZipError('duplicate entry name');
    seen.add(e.name.toLowerCase());
    const raw = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const name = enc.encode(e.name);
    const crc = crc32(raw);
    let body = raw;
    let method = 0;
    if (opts.deflate && raw.length > 64) {
      const packed = opts.deflate(raw);
      if (packed.length < raw.length) {
        body = packed;
        method = 8;
      }
    }
    if (offset + 30 + name.length + body.length > 0xfffffff0) throw new ZipError('archive too large');
    const head = new Uint8Array(30 + name.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x0800, true);
    h.setUint16(8, method, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, body.length, true);
    h.setUint32(22, raw.length, true);
    h.setUint16(26, name.length, true);
    h.setUint16(28, 0, true);
    head.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const c = new DataView(cen.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, raw.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    cen.set(name, 46);
    locals.push(head, body);
    central.push(cen);
    offset += head.length + body.length;
  }
  const cenSize = central.reduce((n, x) => n + x.length, 0);
  const end = new Uint8Array(22);
  const d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, entries.length, true);
  d.setUint16(10, entries.length, true);
  d.setUint32(12, cenSize, true);
  d.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cenSize + 22);
  let at = 0;
  for (const part of [...locals, ...central, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
