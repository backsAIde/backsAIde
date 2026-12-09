import type { ImageKind } from './files.js';

/**
 * 9.1.0 (security review, L4): a photo for the text recognition loses its metadata before it goes anywhere (to the
 * person's computer, to Anthropic, into the attachment): above all the place it was taken (Exif GPS), but also camera,
 * time and comments. Plain byte work on the container, the picture data itself stays untouched; no library.
 * - JPEG: the segments APP1 (Exif, XMP), APP3 to APP13 (among them Photoshop/IPTC) and APP15, and comments go; APP0
 *   (JFIF), APP2 only as ICC colour profile and APP14 (Adobe colour transform) stay, the picture needs them.
 * - PNG: the chunks eXIf, tEXt, iTXt, zTXt and tIME go.
 * - WebP: the chunks EXIF and XMP go (and their flags in VP8X).
 * - GIF: comments and application extensions except the loop counter (NETSCAPE2.0/ANIMEXTS1.0) go.
 * Null when the container is broken: then the picture is refused rather than sent with what it may still hold.
 */
export function stripImageMeta(b: Buffer, kind: ImageKind): Buffer | null {
  try {
    if (kind === 'jpg') return jpeg(b);
    if (kind === 'png') return png(b);
    if (kind === 'webp') return webp(b);
    return gif(b);
  } catch {
    return null;
  }
}

function need(ok: boolean): void {
  if (!ok) throw new Error('broken image');
}

function jpeg(b: Buffer): Buffer {
  need(b[0] === 0xff && b[1] === 0xd8);
  const out: Buffer[] = [b.subarray(0, 2)];
  let i = 2;
  for (;;) {
    need(i + 4 <= b.length && b[i] === 0xff);
    const marker = b[i + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      i++;
      continue;
    }
    // Start of scan: the picture data is kept as it is, up to the first end-of-image marker. Inside the data an FF is
    // always followed by 00 or a restart marker, so the first FF D9 ends the main picture; anything after it (motion
    // photo video, gain map, MPF second picture, each with its own metadata) is dropped (security review 9.1 re-check).
    if (marker === 0xda) {
      const end = b.indexOf(Buffer.from([0xff, 0xd9]), i + 2);
      need(end > 0);
      out.push(b.subarray(i, end + 2));
      return Buffer.concat(out);
    }
    // Markers without a length (restart markers, TEM) cannot stand before the scan in a sound file.
    need(!(marker >= 0xd0 && marker <= 0xd9) && marker !== 0x01);
    const len = b.readUInt16BE(i + 2);
    need(len >= 2 && i + 2 + len <= b.length);
    const seg = b.subarray(i, i + 2 + len);
    const body = b.subarray(i + 4, i + 2 + len);
    const app = marker >= 0xe0 && marker <= 0xef;
    const keep = !app && marker !== 0xfe ? true : marker === 0xe0 || marker === 0xee || (marker === 0xe2 && body.subarray(0, 12).toString('latin1') === 'ICC_PROFILE\0');
    if (keep) out.push(seg);
    i += 2 + len;
  }
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

function png(b: Buffer): Buffer {
  const out: Buffer[] = [b.subarray(0, 8)];
  let i = 8;
  for (;;) {
    need(i + 12 <= b.length);
    const len = b.readUInt32BE(i);
    const type = b.subarray(i + 4, i + 8).toString('latin1');
    need(/^[A-Za-z]{4}$/.test(type) && len <= b.length - i - 12);
    if (!PNG_DROP.has(type)) out.push(b.subarray(i, i + 12 + len));
    i += 12 + len;
    if (type === 'IEND') return Buffer.concat(out);
  }
}

function webp(b: Buffer): Buffer {
  need(b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP');
  const end = 8 + b.readUInt32LE(4);
  need(end <= b.length);
  const chunks: Buffer[] = [];
  let i = 12;
  while (i < end) {
    need(i + 8 <= end);
    const type = b.subarray(i, i + 4).toString('latin1');
    const len = b.readUInt32LE(i + 4);
    const size = 8 + len + (len % 2);
    need(len <= end - i - 8);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const c = Buffer.from(b.subarray(i, Math.min(i + size, end)));
      // VP8X says which extra chunks follow: no Exif (bit 3), no XMP (bit 2) any more.
      if (type === 'VP8X' && len >= 1) c[8] = (c[8] ?? 0) & ~0x0c;
      chunks.push(c);
    }
    i += size;
  }
  need(chunks.length > 0);
  const body = Buffer.concat(chunks);
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}

function gif(b: Buffer): Buffer {
  need(b.length >= 13);
  const table = (flags: number): number => ((flags & 0x80) !== 0 ? 3 * 2 ** ((flags & 0x07) + 1) : 0);
  const out: Buffer[] = [];
  let i = 13 + table(b[10] ?? 0);
  need(i <= b.length);
  out.push(b.subarray(0, i));
  /** The end of a row of sub-blocks starting at j (after the closing zero length). */
  const blocks = (j: number): number => {
    for (;;) {
      need(j < b.length);
      const n = b[j] ?? 0;
      j += 1 + n;
      if (n === 0) return j;
    }
  };
  for (;;) {
    need(i < b.length);
    const kind = b[i];
    if (kind === 0x3b) {
      out.push(b.subarray(i, i + 1));
      return Buffer.concat(out);
    }
    if (kind === 0x2c) {
      need(i + 10 <= b.length);
      const start = i;
      i += 10 + table(b[i + 9] ?? 0) + 1;
      i = blocks(i);
      out.push(b.subarray(start, i));
      continue;
    }
    need(kind === 0x21 && i + 2 <= b.length);
    const label = b[i + 1];
    const start = i;
    i = blocks(i + 2);
    let keep = label !== 0xfe;
    if (label === 0xff) {
      const id = b.subarray(start + 3, start + 14).toString('latin1');
      keep = b[start + 2] === 11 && (id === 'NETSCAPE2.0' || id === 'ANIMEXTS1.0');
    }
    if (keep) out.push(b.subarray(start, i));
  }
}
