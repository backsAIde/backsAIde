import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createHttpServer } from '../src/http.js';
import { uiHandler } from '../src/ui.js';
import { muBoot, type MuBooted } from './support/mu-boot.js';

/**
 * Independent review 6.6 (server side: POST /notes/ensure, direct links). Attack tests assert the SECURE / correct
 * behaviour; FINDING tests fail on the reviewed code, CONTROL tests are attacks that held.
 */

async function team(b: MuBooted) {
  const X = await b.member('Ohne Geheim');
  const R = await b.member('Leserin');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${X.userId}`, { role: 'editor' })).status, 200);
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' })).status, 200);
  return { v, X, R };
}
const idOf = (b: MuBooted, v: string, path: string): string => b.service.vaults.store(v).get(path)?.id ?? '';

test('CONTROL: a daily note that was deleted (in the trash) can be created again through ensure', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const path = 'Journal/2026-11-19.md';
    const first = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path, content: '# heute\n' });
    assert.equal(first.status, 201);
    const n = first.body.note as { id: string; rev: number };
    assert.equal((await b.call(X, 'DELETE', `/v3/vaults/${v}/notes/${n.id}?baseRev=${n.rev}`)).status, 200);
    // Opening today's daily note again (command, calendar, /daily link) must give a note, not "cannot be created here".
    const again = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path, content: '# neu\n' });
    assert.ok(again.status === 201 || again.status === 200, `ensure after delete answered ${again.status} ${JSON.stringify(again.body)}`);
  } finally {
    await b.close();
  }
});

test('CONTROL: ensure leaks nothing about a hidden note in another letter case, and answers like a plain create', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Tage/Geheim-2026.md', content: 'GEHEIMTEXT', baseRev: null })).status, 200);
    await b.service.vaults.setRule(v, X.userId, { noteId: idOf(b, v, 'Tage/Geheim-2026.md') }, 'none');
    for (const path of ['Tage/Geheim-2026.md', 'tage/geheim-2026.md', 'TAGE/GEHEIM-2026.md']) {
      const e = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path, content: 'x' });
      assert.ok(!JSON.stringify(e.body).includes('GEHEIM'), path);
      assert.ok(!JSON.stringify(e.body).includes(idOf(b, v, 'Tage/Geheim-2026.md')), path);
      // The exact name answers like a taken name (as PUT does); another letter case is a new name for X, never the hidden note.
      if (e.status === 200 || e.status === 201) assert.notEqual((e.body.note as { id: string }).id, idOf(b, v, 'Tage/Geheim-2026.md'), path);
    }
    assert.equal(b.service.vaults.store(v).get('Tage/Geheim-2026.md')?.content, 'GEHEIMTEXT');
  } finally {
    await b.close();
  }
});

test('CONTROL: ensure refuses paths outside the vault and a reader cannot create; a hidden folder stays closed', async () => {
  const b = await muBoot();
  try {
    const { v, X, R } = await team(b);
    for (const path of ['../x.md', '/../../etc/x.md', 'a/../../x.md', 'C:\\x.md', '']) {
      const r = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path, content: 'x' });
      assert.ok(r.status >= 400 && r.status < 500, `${path} -> ${r.status}`);
    }
    assert.equal((await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Journal/2026-11-19.md', content: 'x' })).status, 403);
    await b.service.vaults.setRule(v, X.userId, { folder: 'Privat' }, 'none');
    const h = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Privat/2026-11-19.md', content: 'x' });
    assert.ok(h.status === 403 || h.status === 404 || h.status === 409, String(h.status));
    assert.equal(b.service.vaults.store(v).get('Privat/2026-11-19.md'), null);
    // Content of a wrong type is refused.
    assert.equal((await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'A.md', content: { __proto__: { x: 1 } } })).status, 400);
  } finally {
    await b.close();
  }
});

test('CONTROL: direct links never write on GET (the server only serves the app shell)', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const before = b.service.vaults.store(v).list().length;
    // The production server has the UI handler behind the API (cli.ts); the test boot has none, so one is added here.
    const srv = createHttpServer(b.service, uiHandler());
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      for (const u of [`/new?vault=Team&file=Pwned&content=x`, `/daily?vault=Team&content=x&append`, `/unique?vault=${v}&content=x`, `/new?file=Pwned&overwrite=true&content=x`]) {
        const r = await fetch(base + u, { headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device } });
        assert.equal(r.status, 200, u);
        assert.match(r.headers.get('content-type') ?? '', /text\/html/);
        assert.match(r.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
        await r.text();
      }
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
    assert.equal(b.service.vaults.store(v).list().length, before);
  } finally {
    await b.close();
  }
});

test('CONTROL: a cookie session cannot call ensure from a foreign origin (CSRF from a link page)', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const login = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: b.owner.token }) });
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (login.status !== 200 || !cookie) return; // no browser session for this key in this setup: nothing to forge
    const body = JSON.stringify({ path: 'CSRF.md', content: 'x' });
    for (const origin of ['https://evil.example', 'null']) {
      const r = await fetch(`${b.base}/v3/vaults/${v}/notes/ensure`, { method: 'POST', headers: { cookie, origin, 'content-type': 'text/plain' }, body });
      assert.ok(r.status === 403 || r.status === 401, `${origin} -> ${r.status}`);
    }
    const none = await fetch(`${b.base}/v3/vaults/${v}/notes/ensure`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body });
    assert.ok(none.status === 403 || none.status === 401, `no origin -> ${none.status}`);
    assert.equal(b.service.vaults.store(v).get('CSRF.md'), null);
  } finally {
    await b.close();
  }
});
