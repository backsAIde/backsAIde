import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeEnex } from '../src/umzug/enex.js';
import type { PackContext } from '../src/umzug/targets.js';
import type { StoredNote } from '../src/storage/notes.js';
import type { FileMeta } from '../src/vault/files.js';

/**
 * Review 6.8c observation (ENEX amplification): a picture that many notes embed was loaded, MD5-hashed and base64-encoded
 * once per note. ENEX needs the bytes in every note that names them, but the work is done once per export.
 */

const note = (path: string, content: string): StoredNote => ({ id: path, path, content, deleted: false, createdAt: '2026-11-19T00:00:00.000Z', updatedAt: '2026-11-19T00:00:00.000Z', rev: 1 } as StoredNote);

test('ENEX: a resource named by many notes is loaded and encoded once per export', async () => {
  const bytes = new Uint8Array(Buffer.from('\x89PNG\r\n\x1a\n' + 'x'.repeat(5000), 'latin1'));
  const hash = createHash('sha256').update(bytes).digest('hex');
  const file: FileMeta = { hash, name: 'bild.png', mime: 'image/png', inline: true, size: bytes.length, createdAt: '2026-11-19T00:00:00.000Z' };
  const notes = Array.from({ length: 20 }, (_, i) => note(`N${i}.md`, `![](bsa:${hash})\n![[bild.png]]`));
  const ctx: PackContext = { set: { vaultId: 'v', vaultName: 'T', folder: '', notes, files: [file] }, view: () => null, now: new Date('2026-11-19T00:00:00Z'), version: 'test' };
  let loads = 0;
  let out = '';
  await writeEnex(ctx, async (s) => {
    out += s;
  }, async () => {
    loads++;
    return bytes;
  });
  assert.equal(loads, 1, `loaded ${loads} times`);
  // Every note still carries the resource (Evernote needs it in each note that shows it), with the same data and hash.
  const md5 = createHash('md5').update(bytes).digest('hex');
  assert.equal(out.split('<resource>').length - 1, 20);
  assert.equal(out.split(`hash="${md5}"`).length - 1 >= 20, true);
  const datas = [...out.matchAll(/<data encoding="base64">([\s\S]*?)<\/data>/g)].map((m) => m[1]);
  assert.equal(new Set(datas).size, 1);
  assert.equal(Buffer.from((datas[0] ?? '').replace(/\n/g, ''), 'base64').equals(Buffer.from(bytes)), true);
});
