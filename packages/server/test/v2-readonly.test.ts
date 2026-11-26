import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { boot, type Booted, type Client } from './support/collab-boot.js';

/**
 * 6.4: REST v2 is read-only for apps from before 6.3. An old app keeps reading its personal vault (notes, change feed,
 * one note, attachments); its write paths answer 410 `app_update_required` with a German text and change nothing;
 * versions, restore, trash and the event stream of v2 are gone.
 */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('altes Bild')]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** A person with an old app: a paired member key, writing its own data over v3 first (as the new app or the page would). */
async function oldApp(b: Booted): Promise<{ app: Client; vault: string; note: { id: string; rev: number } }> {
  const app = await b.member('Mia');
  const vault = ((await b.call(app, 'GET', '/v3/vaults')).body.vaults as { id: string; kind: string }[]).find((v) => v.kind === 'personal')!.id;
  assert.equal(vault, b.service.personalVault(app.userId));
  const w = await b.call(app, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Alt/Notiz.md', content: `Einkauf ![Bild](bsa:${sha(PNG)})`, baseRev: null });
  assert.equal(w.status, 200);
  const up = await fetch(`${b.base}/v3/vaults/${vault}/files/${sha(PNG)}?folder=Alt`, { method: 'PUT', headers: { ...b.headers(app), 'x-file-name': 'Bild.png' }, body: new Uint8Array(PNG) });
  assert.equal(up.status, 200);
  return { app, vault, note: w.body.note as { id: string; rev: number } };
}

test('an old app still reads its notes, the change feed, one note, the attachment list and an attachment over v2', async () => {
  const b = await boot({});
  try {
    const { app } = await oldApp(b);
    const list = await b.call(app, 'GET', '/v2/notes');
    assert.equal(list.status, 200);
    assert.deepEqual((list.body.notes as { path: string; deleted: boolean }[]).map((n) => [n.path, n.deleted]), [['Alt/Notiz.md', false]]);
    const ch = await b.call(app, 'GET', '/v2/changes?since=0');
    assert.equal(ch.status, 200);
    assert.equal((ch.body.changes as { content: string }[])[0]?.content, `Einkauf ![Bild](bsa:${sha(PNG)})`);
    assert.equal(ch.body.rev, list.body.rev);
    const one = await b.call(app, 'GET', '/v2/notes/Alt/Notiz.md');
    assert.equal(one.status, 200);
    assert.equal(one.body.content, `Einkauf ![Bild](bsa:${sha(PNG)})`);
    assert.equal((await b.call(app, 'GET', '/v2/notes/Alt/Fehlt.md')).status, 404);
    const files = await b.call(app, 'GET', '/v2/files');
    assert.equal(files.status, 200);
    assert.deepEqual((files.body.files as { hash: string }[]).map((f) => f.hash), [sha(PNG)]);
    assert.ok((files.body.maxFileBytes as number) > 0);
    const file = await fetch(`${b.base}/v2/files/${sha(PNG)}`, { headers: b.headers(app) });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
  } finally {
    await b.close();
  }
});

test('the old write paths answer 410 app_update_required with a German message and change nothing', async () => {
  const b = await boot({});
  try {
    const { app, vault, note } = await oldApp(b);
    const store = b.service.vaults.store(vault);
    const rev = store.revision;
    const filesBefore = b.service.vaults.filesOf(vault).map((f) => f.hash);
    const other = Buffer.from('neue Datei vom alten Handy');
    const expectGone = (r: { status: number; body: Record<string, unknown> }, what: string): void => {
      assert.equal(r.status, 410, what);
      assert.equal(r.body.error, 'app_update_required', what);
      assert.equal(typeof r.body.message, 'string', what);
      assert.match(r.body.message as string, /Bitte die App aktualisieren/, what);
    };
    expectGone(await b.call(app, 'PUT', '/v2/notes/Alt/Notiz.md', { content: 'überschrieben', baseRev: note.rev }), 'PUT existing note');
    expectGone(await b.call(app, 'PUT', '/v2/notes/Neu.md', { content: 'neu', baseRev: null }), 'PUT new note');
    expectGone(await b.call(app, 'PUT', '/v2/notes/Alt/Notiz.md', { content: 'Kopie', baseRev: 0, onConflict: 'copy' }), 'PUT with conflict copy');
    expectGone(await b.call(app, 'DELETE', `/v2/notes/Alt/Notiz.md?baseRev=${note.rev}`), 'DELETE note');
    const put = await fetch(`${b.base}/v2/files/${sha(other)}`, { method: 'PUT', headers: { ...b.headers(app), 'x-file-name': 'neu.txt' }, body: new Uint8Array(other) });
    expectGone({ status: put.status, body: (await put.json()) as Record<string, unknown> }, 'PUT file');
    // Nothing changed in the store.
    assert.equal(store.revision, rev);
    assert.equal(store.get('Alt/Notiz.md')?.content, `Einkauf ![Bild](bsa:${sha(PNG)})`);
    assert.equal(store.get('Alt/Notiz.md')?.rev, note.rev);
    assert.equal(store.get('Alt/Notiz.md')?.deleted, false);
    assert.equal(store.get('Neu.md'), null);
    assert.ok(!store.list().some((n) => n.path.includes('Konflikt')));
    assert.deepEqual(b.service.vaults.filesOf(vault).map((f) => f.hash), filesBefore);
    assert.equal(await b.service.files.get(sha(other)), null);
    // Without a key the write paths still say nothing (sign-in comes first).
    assert.equal((await b.call(null, 'PUT', '/v2/notes/Neu.md', { content: 'x', baseRev: null })).status, 401);
  } finally {
    await b.close();
  }
});

test('versions, restore, trash and the event stream of v2 are gone', async () => {
  const b = await boot({});
  try {
    const { app, vault, note } = await oldApp(b);
    const tries: [string, string, unknown][] = [
      ['GET', '/v2/versions/Alt/Notiz.md', undefined],
      ['GET', `/v2/versions/Alt/Notiz.md?rev=${note.rev}`, undefined],
      ['POST', '/v2/restore', { path: 'Alt/Notiz.md', rev: note.rev }],
      ['GET', '/v2/trash', undefined],
      ['GET', '/v2/events', undefined],
    ];
    for (const [m, p, body] of tries) {
      const r = await b.call(app, m, p, body);
      assert.notEqual(r.status, 200, `${m} ${p}`);
      assert.ok(r.status === 404 || r.status === 405, `${m} ${p} gave ${r.status}`);
    }
    assert.equal(b.service.vaults.store(vault).get('Alt/Notiz.md')?.rev, note.rev);
    // Their v3 counterparts answer.
    assert.equal((await b.call(app, 'GET', `/v3/vaults/${vault}/notes/${note.id}/versions`)).status, 200);
    assert.equal((await b.call(app, 'GET', `/v3/vaults/${vault}/trash`)).status, 200);
  } finally {
    await b.close();
  }
});
