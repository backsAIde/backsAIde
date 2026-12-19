/**
 * 9.1.15: the server writes its own address into the app it hands out, so the app fills in the server field by itself.
 *
 * The address goes as an extra ID-value pair into the APK Signing Block (between the zip entries and the central
 * directory). The v2/v3 signatures do not cover that block's other pairs, and verifiers read the central directory
 * offset from the signing block's position, so the signature stays valid. Only the offset in the end record changes.
 * The app reads the pair back (ApkAddress.java). It only fills in the field; the person still confirms the server.
 */

const MAGIC = Buffer.from('APK Sig Block 42', 'latin1');
/** "BSA1": the server address, UTF-8. */
export const ID_SERVER = 0x42534131;
/** apksigner's padding pair (keeps the block a multiple of 4096 bytes). */
const ID_PADDING = 0x42726577;
/** What may go in: a plain origin, nothing else. */
export const SERVER_SHAPE = /^https?:\/\/[A-Za-z0-9.\-[\]:]{1,250}$/;

interface Pair { id: number; value: Buffer }
interface Layout { start: number; cd: number; eocd: number; pairs: Pair[] }

function endRecord(b: Buffer): number {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50 && i + 22 + b.readUInt16LE(i + 20) === b.length) return i;
  }
  return -1;
}

function layout(b: Buffer): Layout | null {
  const eocd = endRecord(b);
  if (eocd < 0) return null;
  const cd = b.readUInt32LE(eocd + 16);
  if (cd < 32 || cd > eocd || !b.subarray(cd - 16, cd).equals(MAGIC)) return null;
  const size = Number(b.readBigUInt64LE(cd - 24));
  const start = cd - size - 8;
  if (size < 24 || start < 0 || Number(b.readBigUInt64LE(start)) !== size) return null;
  const pairs: Pair[] = [];
  const end = cd - 24;
  for (let p = start + 8; p < end;) {
    if (p + 12 > end) return null;
    const len = Number(b.readBigUInt64LE(p));
    if (len < 4 || p + 8 + len > end) return null;
    pairs.push({ id: b.readUInt32LE(p + 8), value: b.subarray(p + 12, p + 8 + len) });
    p += 8 + len;
  }
  return { start, cd, eocd, pairs };
}

/** The address written into `apk`, or '' (tests and checks). */
export function readServer(apk: Buffer): string {
  const v = layout(apk)?.pairs.find((x) => x.id === ID_SERVER)?.value;
  return v ? v.toString('utf8') : '';
}

/** `apk` with `server` written in; unchanged when the address has another shape or the file has no signing block. */
export function stampServer(apk: Buffer, server: string): Buffer {
  const k = SERVER_SHAPE.test(server) ? layout(apk) : null;
  if (!k) return apk;
  const pairs = k.pairs.filter((x) => x.id !== ID_SERVER && x.id !== ID_PADDING);
  pairs.push({ id: ID_SERVER, value: Buffer.from(server, 'utf8') });
  let total = 8 + pairs.reduce((n, x) => n + 12 + x.value.length, 0) + 8 + 16;
  if ((k.cd - k.start) % 4096 === 0 && total % 4096 !== 0) {
    let pad = 4096 - (total % 4096);
    if (pad < 12) pad += 4096;
    pairs.push({ id: ID_PADDING, value: Buffer.alloc(pad - 12) });
    total += pad;
  }
  const out = Buffer.alloc(total);
  out.writeBigUInt64LE(BigInt(total - 8), 0);
  let p = 8;
  for (const x of pairs) {
    out.writeBigUInt64LE(BigInt(4 + x.value.length), p);
    out.writeUInt32LE(x.id, p + 8);
    x.value.copy(out, p + 12);
    p += 12 + x.value.length;
  }
  out.writeBigUInt64LE(BigInt(total - 8), p);
  MAGIC.copy(out, p + 8);
  const tail = Buffer.from(apk.subarray(k.cd));
  tail.writeUInt32LE(k.start + total, k.eocd - k.cd + 16);
  return Buffer.concat([apk.subarray(0, k.start), out, tail]);
}
