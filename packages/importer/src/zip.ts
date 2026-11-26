import { Inflate } from 'fflate';
import { cleanPath } from './paths.js';
import { ImportError, type SourceFile } from './types.js';

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  /**
   * ZIP bombs: every deflated entry may unpack to `maxRatio` times its packed size; what lies above that is counted,
   * entry by entry, and all of it together may be at most this. Judged per entry, so neither a stored nor a deflated
   * padding entry with a low ratio can make the bomb entries look harmless.
   */
  ratioFloorBytes: number;
  /** Largest unpacked/packed size ratio a deflated entry may have without counting against `ratioFloorBytes`. */
  maxRatio: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 100_000, maxEntryBytes: 200 * 1024 * 1024, maxTotalBytes: 1024 * 1024 * 1024, ratioFloorBytes: 32 * 1024 * 1024, maxRatio: 200 };

/** Uploads through the web page (import, skills): everything stays in the Pi's memory, so at most as much as one upload (300 MB). */
export const WEB_ZIP_LIMITS: ZipLimits = { ...DEFAULT_ZIP_LIMITS, maxTotalBytes: 300 * 1024 * 1024 };

interface Central {
  name: string;
  crc: number;
  packed: number;
  size: number;
  /** 0 stored, 8 deflate. */
  method: number;
  /** Where the entry's local header starts. */
  offset: number;
}

/** Packed bytes handed to the decompressor at a time; one step can unpack to at most about 1000 times this. */
const INFLATE_STEP = 16 * 1024;

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Feeds `data` into a running CRC (start with 0xffffffff, finish with `^ 0xffffffff`). */
function crcUpdate(c: number, data: Uint8Array): number {
  for (let i = 0; i < data.length; i++) c = (TABLE[(c ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return c;
}

export function crc32(data: Uint8Array): number {
  return (crcUpdate(0xffffffff, data) ^ 0xffffffff) >>> 0;
}

/** Reads the central directory: the sizes and checksums the archive claims, before anything is unpacked. */
function readCentral(b: Uint8Array): Central[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportError('Keine lesbare ZIP-Datei.');
  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new ImportError('ZIP64-Dateien (über 4 GB oder 65535 Einträge) werden nicht unterstützt.');
  const out: Central[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw new ImportError('Keine lesbare ZIP-Datei.');
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    const flags = v.getUint16(at + 8, true);
    if (flags & 1) throw new ImportError('Verschlüsselte ZIP-Datei: bitte vorher entpacken.');
    const rawName = b.subarray(at + 46, at + 46 + nameLen);
    // Names with non-ASCII bytes but without the UTF-8 flag (bit 11) use an unknown code page: refused as before 5.6.2, not guessed.
    if (!(flags & 0x800) && rawName.some((c) => c > 0x7f)) throw new ImportError(`Beschädigter Eintrag in der ZIP-Datei: ${new TextDecoder('latin1').decode(rawName)}; nicht importiert.`);
    out.push({
      name: new TextDecoder('utf-8').decode(rawName),
      crc: v.getUint32(at + 16, true),
      packed: v.getUint32(at + 20, true),
      size: v.getUint32(at + 24, true),
      method: v.getUint16(at + 10, true),
      offset: v.getUint32(at + 42, true),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const damaged = (name: string): ImportError => new ImportError(`Beschädigter Eintrag in der ZIP-Datei: ${name}; nicht importiert.`);

/** Bytes a stored entry's checksum is computed over in one step. */
const CRC_STEP = 1024 * 1024;

/**
 * Unpacks one entry, never to more than the size its directory entry claims: the decompressor runs in small steps with a
 * running byte count and stops as soon as the output would grow beyond that size. So a header that lies about the size
 * can neither make the server unpack gigabytes nor reserve memory for data that is not there. The checksum is computed
 * along the way. It yields after every step, so an async reader can let other work run in between.
 */
function* unpack(b: Uint8Array, v: DataView, e: Central): Generator<void, Uint8Array> {
  if (e.offset + 30 > b.length || v.getUint32(e.offset, true) !== 0x04034b50) throw damaged(e.name);
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
  if (start + e.packed > b.length) throw damaged(e.name);
  const src = b.subarray(start, start + e.packed);
  let crc = 0xffffffff;
  if (e.method === 0) {
    if (e.packed !== e.size) throw damaged(e.name);
    for (let i = 0; i < src.length; i += CRC_STEP) {
      crc = crcUpdate(crc, src.subarray(i, i + CRC_STEP));
      yield;
    }
    if (((crc ^ 0xffffffff) >>> 0) !== e.crc) throw damaged(e.name);
    return src.slice();
  }
  if (e.method !== 8) throw new ImportError('Keine lesbare ZIP-Datei.');
  const parts: Uint8Array[] = [];
  let got = 0;
  const inflate = new Inflate((chunk) => {
    got += chunk.length;
    if (got > e.size) throw damaged(e.name);
    crc = crcUpdate(crc, chunk);
    parts.push(chunk);
  });
  const push = (chunk: Uint8Array, final: boolean): void => {
    try {
      inflate.push(chunk, final);
    } catch (err) {
      if (err instanceof ImportError) throw err;
      throw damaged(e.name);
    }
  };
  if (src.length === 0) push(src, true);
  for (let i = 0; i < src.length; i += INFLATE_STEP) {
    push(src.subarray(i, i + INFLATE_STEP), i + INFLATE_STEP >= src.length);
    yield;
  }
  if (got !== e.size || ((crc ^ 0xffffffff) >>> 0) !== e.crc) throw damaged(e.name);
  const out = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The whole reading, as steps: judges the central directory first, then unpacks entry by entry. */
function* readSteps(bytes: Uint8Array, limits: ZipLimits): Generator<void, SourceFile[]> {
  const central = readCentral(bytes).filter((e) => !e.name.endsWith('/'));
  if (central.length > limits.maxEntries) throw new ImportError('ZIP-Datei hat zu viele Einträge.');
  const names = new Set<string>();
  let total = 0;
  let packed = 0;
  /** Bytes that deflated entries unpack to beyond `maxRatio` times their packed size. */
  let excess = 0;
  for (const e of central) {
    if (e.name === '__proto__' || e.name.endsWith('/__proto__')) throw new ImportError(`Unzulässiger Eintragsname: ${e.name}`);
    const path = cleanPath(e.name);
    if (path === null) throw new ImportError(`ZIP-Datei enthält unsichere Pfade (zum Beispiel ${e.name}); nicht importiert.`);
    // Checked on the cleaned path: `a/b.md`, `a//b.md` and `./a/b.md` (or NFC and NFD forms) would all land on one file.
    if (names.has(path)) throw new ImportError(`Doppelter Eintrag in der ZIP-Datei: ${e.name}; nicht importiert.`);
    names.add(path);
    if (e.size > limits.maxEntryBytes) throw new ImportError(`Eintrag zu groß: ${e.name}`);
    if (e.method !== 0 && e.method !== 8) throw new ImportError('Keine lesbare ZIP-Datei.');
    if (e.method === 8) excess += Math.max(0, e.size - limits.maxRatio * e.packed);
    total += e.size;
    packed += e.packed;
  }
  if (total > limits.maxTotalBytes) throw new ImportError('ZIP-Datei ist entpackt zu groß.');
  // The packed sizes are claims too: together they cannot be more than the file itself.
  if (packed > bytes.length) throw new ImportError('ZIP-Datei stimmt nicht mit ihrem Inhaltsverzeichnis überein; nicht importiert.');
  // Judged entry by entry: a padding entry (stored, or deflated with a low ratio) cannot dilute the bomb entries.
  if (excess > limits.ratioFloorBytes) throw new ImportError('Verdächtiges Packverhältnis (ZIP-Bombe?); nicht importiert.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: SourceFile[] = [];
  for (const e of central) out.push({ path: cleanPath(e.name) ?? e.name, data: yield* unpack(bytes, view, e) });
  return out;
}

/**
 * Reads a ZIP file into memory. The archive is judged by its central directory first (entries, sizes, names), then every
 * entry is unpacked within its stored length and checked against it and its CRC. A file that breaks a limit, repeats a name,
 * writes outside the root or does not match its own checksums is refused as a whole: leaving entries out silently would hide losses.
 */
export function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): SourceFile[] {
  const steps = readSteps(bytes, limits);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Longest stretch (ms) the async reader works before it lets other requests run. */
const SLICE_MS = 15;

/**
 * Like readZip, but for a server: it pauses every few milliseconds, so a large upload never stops the server from
 * answering other requests while it is unpacked.
 */
export async function readZipAsync(bytes: Uint8Array, limits: ZipLimits = WEB_ZIP_LIMITS): Promise<SourceFile[]> {
  const steps = readSteps(bytes, limits);
  let since = Date.now();
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (Date.now() - since >= SLICE_MS) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      since = Date.now();
    }
  }
}
