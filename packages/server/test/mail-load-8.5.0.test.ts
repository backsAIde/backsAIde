import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAIL_PART_BYTES, loadAll, type LazyFile } from '../src/mail/service.js';

/** Second security review 8.5.0 (finding 6): more than one mail holds is refused before a single file is read. */
test('attachments above one mail are refused before any file is loaded', async () => {
  let loaded = 0;
  const file = (size: number): LazyFile => ({ filename: 'a.bin', contentType: 'application/octet-stream', size, load: async () => (loaded++, Buffer.alloc(1)) });
  await assert.rejects(loadAll([file(MAIL_PART_BYTES), file(1)]), /zu groß/);
  assert.equal(loaded, 0);
  assert.equal((await loadAll([file(10), file(20)])).length, 2);
});
