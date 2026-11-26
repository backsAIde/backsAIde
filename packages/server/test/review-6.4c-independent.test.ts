import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { QueryError, runQuery, type QueryDoc, type SortOrder } from '@backsaide/core';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { QueryBusy } from '../src/app/query.js';
import type { Principal } from '../src/app/vaults.js';
import { Service } from '../src/service.js';
import { searchCommand } from '../src/cli.js';

/**
 * Independent review 6.4c (attack tests). Every test asserts the SECURE behaviour; the findings (todo on 42ad4bd) are fixed in 6.5.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot(query?: { timeMs?: number; budgetMs?: number; windowMs?: number }) {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-r64c-')), ...(query ? { query } : {}) });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const owner = service.users.owner().id;
  const keyId = ((await service.authenticate(first.token, '127.0.0.1')) as { tokenId: string }).tokenId;
  return { service, token: first.token, owner, keyId };
}

async function serve(service: Service): Promise<string> {
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

const P = (userId: string, claude = false, keyId = 'test'): Principal => ({ userId, keyId, claude });

/** Shared vault: Alice edits, Bea reads; "Projekt/Geheim.md" is hidden from Bea by a rule of its own. */
async function team(query?: { timeMs?: number; budgetMs?: number; windowMs?: number }) {
  const b = await boot(query);
  const { service, owner } = b;
  const alice = await service.createUser('Alice', 'member');
  const bea = await service.createUser('Bea', 'member');
  const v = (await service.vaults.create('Team', 'shared', owner)).id;
  await service.vaults.setMember(v, alice.id, 'editor');
  await service.vaults.setMember(v, bea.id, 'reader');
  const put = async (path: string, content: string) => {
    const r = await service.notes.write(null, v, path, content, null);
    assert.ok(r.ok);
    return r.note;
  };
  await put('Projekt/Plan.md', 'Gemeinsamer Plan.\n');
  const secret = await put('Projekt/Geheim.md', '---\nstatus: geheim\n---\nGehalt 5000 fuer Carla. #vertraulich\n');
  await service.vaults.setRule(v, bea.id, { noteId: secret.id }, 'none');
  return { ...b, v, secret, alice: P(alice.id), bea: P(bea.id), own: P(owner) };
}

// ---------------------------------------------------------------------------------------------------------------
// F1: conflict copy next to a note with rules of its own (server half; the app half is in packages/ui/test).
// ---------------------------------------------------------------------------------------------------------------

test('control: the server refuses to put a conflict copy next to a note with rules of its own (R64B-2 holds)', async () => {
  const { service, v, alice, secret } = await team();
  const r = await service.notes.write(alice, v, 'Projekt/Geheim.md', 'Alice offline: Gehalt 5000 fuer Carla, Bonus 800', secret.rev - 1 < 1 ? 0 : secret.rev - 1, 'copy');
  assert.equal(r.ok, false);
  assert.equal('copy' in r ? r.copy : undefined, undefined, 'no server-made copy');
});

test('F1: the app\'s fallback copy "<note> (Konflikt …).md" next to a rule-protected note is refused; the server-placed copy too', async () => {
  const { service, v, alice, bea } = await team();
  // What the 6.4 page sent first: PUT /v3/vaults/<v>/notes with the path conflictPath('Projekt/Geheim.md'), baseRev
  // null, merge 'copy' (a NEW path, so no rule of the original applied). 6.5: refused for everybody.
  await assert.rejects(service.notes.write(alice, v, 'Projekt/Geheim (Konflikt 18.11.2026, 14-03-12).md', 'Alice offline: Gehalt 5000 fuer Carla, Bonus 800', null, 'copy'), /forbidden/);
  await assert.rejects(service.notes.write(null, v, 'Projekt/Geheim (Konflikt 2026-11-18 14-03).md', 'Gehalt 5000', null), /forbidden/);
  // 6.5: the page asks the server for the copy (POST conflict-copy): refused for a note with rules of its own, so the
  // page saves the text in the person's personal vault.
  assert.equal(await service.notes.conflictCopy(alice, v, 'Projekt/Geheim.md', 'Alice offline: Gehalt 5000 fuer Carla, Bonus 800'), null);
  // Next to a note without rules of its own, the server places it.
  const copy = await service.notes.conflictCopy(alice, v, 'Projekt/Plan.md', 'Alice offline');
  assert.match(copy?.path ?? '', /^Projekt\/Plan \(Konflikt .*\)\.md$/);
  const seen = service.notes.list(bea, v).map((n) => `${n.path}\n${n.content}`).join('\n');
  assert.ok(!seen.includes('Gehalt 5000'), 'Bea must not read the text of a note hidden from her');
  assert.equal((await service.query.run(bea, v, { q: 'Bonus' })).total, 0, 'nor find it by search');
});

// ---------------------------------------------------------------------------------------------------------------
// F2: regex time limit as a data-dependent oracle that blocks the whole server (confused deputy via query blocks).
// ---------------------------------------------------------------------------------------------------------------

const ORACLE = (guess: string): string => `/^(?=[\\s\\S]*${guess})(?:[\\s\\S]|[\\s\\S])*QQQ/`;

/**
 * How long the main thread (the event loop every other request needs) is held while the search runs: the longest gap
 * between ticks of a 5 ms timer. 6.5: the regex runs in a worker thread, so this stays small whatever the text.
 */
async function blockedMs(service: Service, p: Principal, v: string, q: string): Promise<number> {
  let last = performance.now();
  let worst = 0;
  const tick = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 5);
  try {
    await service.query.run(p, v, { q });
  } catch (e) {
    if (!(e instanceof QueryError)) throw e;
  } finally {
    clearInterval(tick);
  }
  return Math.max(worst, performance.now() - last);
}

test('control: for the person the note is hidden from, the oracle regex costs the same whatever the hidden text', async () => {
  const { service, v, bea } = await team({ timeMs: 400, budgetMs: 1_000_000 });
  await blockedMs(service, bea, v, '/warm/'); // the worker thread starts once; its start is not part of the measure
  const hit = await blockedMs(service, bea, v, ORACLE('Gehalt 5000'));
  const miss = await blockedMs(service, bea, v, ORACLE('Gehalt 9999'));
  assert.ok(Math.abs(hit - miss) < 100, `no difference for Bea (${hit.toFixed(0)} vs ${miss.toFixed(0)} ms)`);
});

test('F2: a regex run with the reader\'s rights blocks the main thread only when the reader\'s notes hold the guessed text', async () => {
  const { service, v, own } = await team({ timeMs: 400, budgetMs: 1_000_000 });
  // The owner (reader of Projekt/Geheim.md) opens a shared note whose ```query block holds this regex (search.ts
  // blockResults sends regex blocks to the server with the reader's rights). Anyone measuring server latency at that
  // moment learns one bit about a note hidden from them.
  await blockedMs(service, own, v, '/warm/'); // the worker thread starts once; its start is not part of the measure
  const hit = await blockedMs(service, own, v, ORACLE('Gehalt 5000'));
  const miss = await blockedMs(service, own, v, ORACLE('Gehalt 9999'));
  assert.ok(Math.abs(hit - miss) < 100, `main thread blocked ${hit.toFixed(0)} ms when the guess is right vs ${miss.toFixed(0)} ms when wrong`);
});

test('F2: a running regex search freezes every other request of the server (no isolation from the event loop)', async () => {
  const { service, token, owner } = await boot({ timeMs: 600, budgetMs: 1_000_000 });
  assert.ok((await service.notes.write(null, service.ownerVault, 'A.md', 'x'.repeat(80), null)).ok);
  const base = await serve(service);
  let done = false;
  const slow = fetch(`${base}/v3/vaults/${service.ownerVault}/query?q=${encodeURIComponent('/^(?:[\\s\\S]|[\\s\\S])*QQQ/')}`, { headers: { authorization: `Bearer ${token}` } }).then((r) => {
    done = true;
    return r;
  });
  // Another client polls a cheap route while the search runs; its slowest answer is the time it was kept waiting.
  let waited = 0;
  while (!done) {
    const t = performance.now();
    const other = await fetch(`${base}/v2/health`);
    await other.arrayBuffer();
    waited = Math.max(waited, performance.now() - t);
  }
  assert.equal((await slow).status, 422);
  assert.ok(owner);
  assert.ok(waited < 200, `an unrelated request waited ${waited.toFixed(0)} ms behind somebody's regex search`);
});

// ---------------------------------------------------------------------------------------------------------------
// F3: search budget per person is split into app/web and Claude halves.
// ---------------------------------------------------------------------------------------------------------------

test('F3: one person gets the search budget twice (once as app/web, once through a Claude key)', async () => {
  const timeMs = 100;
  const budgetMs = 200;
  const { service, owner, keyId } = await boot({ timeMs, budgetMs, windowMs: 60_000 });
  assert.ok((await service.notes.write(null, service.ownerVault, 'A.md', 'x'.repeat(80), null)).ok);
  const bad = '/^(?:[\\s\\S]|[\\s\\S])*QQQ/';
  // 6.5: counted are the searches that ran (each up to timeMs of search time; the start of the worker thread is not
  // search time and blocks nobody, so wall-clock time is no measure here).
  let ran = 0;
  for (const p of [P(owner, false, keyId), P(owner, true, keyId)]) {
    for (let i = 0; i < 20; i++) {
      try {
        await service.query.run(p, service.ownerVault, { q: bad });
      } catch (e) {
        if (e instanceof QueryBusy) break;
        if (!(e instanceof QueryError)) throw e;
      }
      ran++;
    }
  }
  assert.ok(ran * timeMs <= budgetMs, `one person ran ${ran} regex searches of up to ${timeMs} ms in one window (budget ${budgetMs} ms)`);
});

// ---------------------------------------------------------------------------------------------------------------
// F4: CLI `backsaide search` prints note text with terminal control sequences.
// ---------------------------------------------------------------------------------------------------------------

test('F4: `backsaide search` strips terminal control sequences of note text (written by other members)', async () => {
  const { service, token } = await boot();
  const evil = 'Rechnung \u001b]52;c;cm0gLXJmIH4=\u0007 \u001b[2J\u001b[8m versteckt';
  assert.ok((await service.notes.write(null, service.ownerVault, 'Rechnung.md', evil, null)).ok);
  const base = await serve(service);
  const lines: string[] = [];
  const code = await searchCommand(['Rechnung'], { BACKSAIDE_URL: base, BACKSAIDE_TOKEN: token }, (l) => lines.push(l));
  assert.equal(code, 0);
  assert.ok(lines.some((l) => l.includes('Rechnung')), 'the hit is printed');
  assert.ok(!lines.some((l) => /[\u0000-\u0008\u000b-\u001f\u007f]/.test(l)), 'no control characters reach the terminal');
});

// ---------------------------------------------------------------------------------------------------------------
// Verified secure (controls that pass).
// ---------------------------------------------------------------------------------------------------------------

test('secure: Bea\'s results (hits, totals, scores, order, snippets) equal a search over only her readable notes, for every sort', async () => {
  const { service, v, bea, alice } = await team();
  // More hidden material: a hidden folder and properties that would move relevance and sort order.
  await service.notes.write(null, v, 'Intern/Zahlen.md', '---\nbudget: 9\n---\nPlan Plan Plan Gemeinsamer Gehalt\n', null);
  await service.vaults.setRule(v, (bea as { userId: string }).userId, { folder: 'Intern' }, 'none');
  await service.notes.write(alice, v, 'Projekt/Offen.md', '---\nbudget: 3\n---\nPlan offen\n', null);
  const mine: QueryDoc[] = service.notes.list(bea, v).map((n) => ({ path: n.path, content: n.content, mtime: Date.parse(n.updatedAt) || 0, ctime: Date.parse(n.createdAt) || 0 }));
  for (const q of ['plan', 'plan OR gehalt', '[budget]', '[budget:>1]', 'tag:#vertraulich', '/pl\\w+/', '-xyz', 'section:(plan)', 'path:Projekt']) {
    for (const sort of ['name-asc', 'mtime-desc', 'ctime-asc', 'relevance'] as SortOrder[]) {
      const got = await service.query.run(bea, v, { q, sort, limit: 1000 });
      const want = runQuery(q, mine, { sort, limit: 1000 });
      assert.deepEqual(got.hits.map((h) => [h.path, h.score, h.snippets]), want.hits.map((h) => [h.path, h.score, h.snippets]), `${q} / ${sort}`);
      assert.equal(got.total, want.total, `${q} / ${sort}: total`);
      const all = JSON.stringify(got);
      for (const s of ['Geheim', 'Gehalt', 'Intern', 'Zahlen', 'vertraulich']) assert.ok(!all.includes(s), `${q}/${sort}: no ${s}`);
    }
  }
});

test('secure: REST v2 note writes answer 410; versions, restore, trash and events of v2 are gone', async () => {
  const { service, token } = await boot();
  const base = await serve(service);
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const put = await fetch(`${base}/v2/notes/X.md`, { method: 'PUT', headers: h, body: JSON.stringify({ content: 'x', baseRev: null }) });
  assert.equal(put.status, 410);
  const del = await fetch(`${base}/v2/notes/X.md`, { method: 'DELETE', headers: h });
  assert.equal(del.status, 410);
  const file = await fetch(`${base}/v2/files/${'a'.repeat(64)}`, { method: 'PUT', headers: h, body: 'x' });
  assert.equal(file.status, 410);
  for (const [m, p] of [['GET', '/v2/versions/X.md'], ['POST', '/v2/restore'], ['GET', '/v2/trash'], ['GET', '/v2/events']] as const) {
    const r = await fetch(`${base}${p}`, { method: m, headers: h, ...(m === 'POST' ? { body: JSON.stringify({ path: 'X.md', rev: 1 }) } : {}) });
    assert.ok(r.status >= 400 && r.status !== 500, `${m} ${p}: ${r.status}`);
  }
  assert.equal(service.notes.list(null, service.ownerVault).some((n) => n.path === 'X.md'), false);
});
