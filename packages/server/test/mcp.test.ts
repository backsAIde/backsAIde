import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-m-')) });
  const first = await service.initialize('Claude');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  let n = 0;
  const rpc = async (method: string, params?: unknown, token = first.token) => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await rpc('tools/call', { name, arguments: args });
    return { error: r.body.result.isError === true, text: r.body.result.content[0].text as string };
  };
  const keyId = ((await service.authenticate(first.token, '127.0.0.1')) as { tokenId: string }).tokenId;
  /** The owner allows this Claude connection to replace notes (6.0: off by default). */
  const grantWrite = () => service.vaults.setClaudeRule(keyId, service.ownerVault, '', 'write');
  return { service, base, rpc, tool, token: first.token, grantWrite, keyId };
}

test('needs a token', async () => {
  const { rpc } = await boot();
  assert.equal((await rpc('ping', undefined, 'falsch')).status, 401);
});

test('initialize and tool list', async () => {
  const { rpc } = await boot();
  const i = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(i.body.result.serverInfo.name, 'backsAIde');
  const l = await rpc('tools/list');
  const names = l.body.result.tools.map((t: { name: string }) => t.name);
  // The 5.x names stay (a connected Claude keeps working); 6.0 adds vaults and the index tools, 6.4 the query tool.
  assert.deepEqual(names, ['license_status', 'list_vaults', 'list_notes', 'recent_notes', 'read_note', 'read_pinnwand', 'search_notes', 'query', 'write_note', 'append_note', 'backlinks', 'outgoing_links', 'tags', 'properties', 'tasks', 'base_query', 'list_attachments', 'read_attachment', 'skills_catalog', 'skill_get', 'skill_file', 'extension_commands', 'run_extension_command', 'vorgaenge_liste', 'vorgang_lesen', 'vorgang_melden']);
  assert.equal(l.body.result.tools.find((t: { name: string }) => t.name === 'read_note').annotations.readOnlyHint, true);
});

test('Claude writes, every other client sees it at once', async () => {
  const { tool, service } = await boot();
  const w = await tool('write_note', { path: 'Claude/Handy.md', content: 'Eintrag vom Handy' });
  assert.equal(w.error, false);
  assert.equal(service.vault.get('Claude/Handy.md')?.content, 'Eintrag vom Handy');
  assert.equal(service.vault.changes(0).length, 1);
  assert.equal((await tool('read_note', { path: 'Claude/Handy.md' })).text, 'Eintrag vom Handy');
});

test('write_note refuses to replace a note unless told to, with the base revision, and only with the write right', async () => {
  const { tool, service, grantWrite } = await boot();
  await service.save('a.md', 'Original', null, false);
  const rev = service.vault.get('a.md')?.rev ?? 0;
  assert.equal((await tool('write_note', { path: 'a.md', content: 'neu' })).error, true);
  assert.match((await tool('write_note', { path: 'a.md', content: 'neu', overwrite: true })).text, /baseRev/, 'replacing needs the revision it was read at');
  const denied = await tool('write_note', { path: 'a.md', content: 'neu', overwrite: true, baseRev: rev });
  assert.equal(denied.error, true, 'by default Claude may read and append, not replace');
  assert.match(denied.text, /write/);
  assert.equal(service.vault.get('a.md')?.content, 'Original');
  await grantWrite();
  assert.equal((await tool('write_note', { path: 'a.md', content: 'neu', overwrite: true, baseRev: rev })).error, false);
  assert.equal(service.vault.get('a.md')?.content, 'neu');
  assert.equal((await service.vault.versions('a.md'))[0]?.content, 'Original');
});

test('a stale write_note is merged with the changes made since, or refused when they clash', async () => {
  const { tool, service, grantWrite, rpc } = await boot();
  await grantWrite();
  await service.save('b.md', 'Zeile 1\nZeile 2\nZeile 3', null, false);
  const read = await rpc('tools/call', { name: 'read_note', arguments: { path: 'b.md' } });
  const rev = Number(/revision (\d+)/.exec(read.body.result.content[1].text)?.[1]);
  // A person changes the first line after Claude read the note.
  await service.save('b.md', 'Zeile 1 von Erika\nZeile 2\nZeile 3', rev, false);
  // Claude, on its old read, changes the last line: both changes survive.
  const merged = await tool('write_note', { path: 'b.md', content: 'Zeile 1\nZeile 2\nZeile 3 von Claude', overwrite: true, baseRev: rev });
  assert.equal(merged.error, false);
  assert.match(merged.text, /merged/);
  assert.equal(service.vault.get('b.md')?.content, 'Zeile 1 von Erika\nZeile 2\nZeile 3 von Claude');
  // Claude, still on its old read, changes the line the person changed: refused, nothing is lost.
  const clash = await tool('write_note', { path: 'b.md', content: 'Zeile 1 von Claude\nZeile 2\nZeile 3', overwrite: true, baseRev: rev });
  assert.equal(clash.error, true);
  assert.match(clash.text, /Conflict/);
  assert.equal(service.vault.get('b.md')?.content, 'Zeile 1 von Erika\nZeile 2\nZeile 3 von Claude');
});

test('a Claude connection with only the read right cannot append; rules per folder win over the vault', async () => {
  const { tool, service, keyId } = await boot();
  await service.vaults.setClaudeRule(keyId, service.ownerVault, '', 'read');
  await service.vaults.setClaudeRule(keyId, service.ownerVault, 'Eingang', 'append');
  assert.equal((await tool('append_note', { path: 'Privat.md', text: 'x' })).error, true);
  assert.equal(service.vault.get('Privat.md'), null);
  assert.equal((await tool('append_note', { path: 'Eingang/Neu.md', text: 'x' })).error, false);
  await service.vaults.setClaudeRule(keyId, service.ownerVault, 'Geheim', 'none');
  await service.save('Geheim/Plan.md', 'geheim', null, false);
  assert.equal((await tool('read_note', { path: 'Geheim/Plan.md' })).error, true);
  assert.ok(!(await tool('search_notes', { query: 'geheim' })).text.includes('Plan'));
  assert.ok(!(await tool('list_notes', {})).text.includes('Geheim'));
});

test('append_note adds text and creates missing notes', async () => {
  const { tool, service } = await boot();
  await tool('append_note', { path: 'Tagebuch.md', text: 'Zeile 1' });
  await tool('append_note', { path: 'Tagebuch.md', text: 'Zeile 2' });
  assert.equal(service.vault.get('Tagebuch.md')?.content, 'Zeile 1\nZeile 2');
});

test('search, list, recent and backlinks', async () => {
  const { tool, service } = await boot();
  await service.save('Ideen/Kalender.md', 'Der Hundertjährige Kalender', null, false);
  await service.save('Notiz.md', 'Siehe [[Kalender]] und [[Ideen/Kalender|Link]]', null, false);
  await service.save('Andere.md', 'nichts', null, false);
  assert.match((await tool('search_notes', { query: 'hundertjährige' })).text, /Ideen\/Kalender\.md/);
  assert.match((await tool('list_notes', { folder: 'Ideen' })).text, /Kalender/);
  assert.ok(!(await tool('list_notes', { folder: 'Ideen' })).text.includes('Andere'));
  assert.match((await tool('recent_notes', { limit: 2 })).text, /\n/);
  assert.equal((await tool('backlinks', { path: 'Ideen/Kalender.md' })).text, 'Notiz.md  ([[Kalender]], [[Ideen/Kalender|Link]])');
  await service.save('Ideen/Liste.md', '---\ntags: [plan]\n---\n- [ ] eins #idee/neu', null, false);
  assert.equal((await tool('tags', {})).text, '#idee  1\n#idee/neu  1\n#plan  1');
  assert.equal((await tool('tasks', {})).text, 'Ideen/Liste.md:4 [ ] eins #idee/neu');
  assert.match((await tool('outgoing_links', { path: 'Notiz.md' })).text, /\[\[Kalender\]\] -> Ideen\/Kalender\.md/);
  assert.match((await tool('list_vaults', {})).text, /Notizen {2}\(personal/);
});

test('bad input gives a tool error, not a crash', async () => {
  const { tool, rpc } = await boot();
  assert.equal((await tool('read_note', { path: 'gibt-es-nicht.md' })).error, true);
  assert.equal((await tool('write_note', { path: '../boese.md', content: 'x' })).error, true);
  assert.equal((await tool('read_note', {})).error, true);
  assert.equal((await rpc('tools/call', { name: 'nope' })).body.error.code, -32602);
  assert.equal((await rpc('unknown/method')).body.error.code, -32601);
});
