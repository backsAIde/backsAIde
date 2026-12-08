import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';
import { TOOLS } from '../src/api/mcp/tools.js';

/**
 * 8.6.0: every MCP tool carries the four annotations of the MCP spec (2025-11-25, ToolAnnotations): readOnlyHint,
 * destructiveHint, idempotentHint, openWorldHint. Without them a client assumes the spec's defaults (not read-only,
 * destructive, open world) for every tool.
 */

const KEYS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

const hintsOf = (name: string) => {
  const t = TOOLS.find((x) => x.name === name);
  assert.ok(t, name);
  return t.hints;
};

test('every tool has all four hints as booleans, and read tools change nothing', () => {
  assert.equal(TOOLS.length, 37);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  for (const t of TOOLS) {
    for (const k of KEYS) assert.equal(typeof t.hints[k], 'boolean', `${t.name}.${k}`);
    if (t.hints.readOnlyHint) assert.ok(!t.hints.destructiveHint && t.hints.idempotentHint, `${t.name}: read-only, so neither destructive nor repeated with an effect`);
  }
});

test('the hints of the tools that change something', () => {
  assert.deepEqual(hintsOf('write_note'), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
  assert.deepEqual(hintsOf('append_note'), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  assert.deepEqual(hintsOf('vorgang_melden'), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  for (const n of ['run_extension_command', 'mail_senden', 'mail_loeschen']) assert.deepEqual(hintsOf(n), { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }, n);
  for (const n of ['mail_als_notiz', 'mail_entwurf']) assert.deepEqual(hintsOf(n), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }, n);
  // the target folder may be the trash: moving counts as removing, a client must ask first
  assert.deepEqual(hintsOf('mail_verschieben'), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true });
  // mail_lesen marks the mail as read at the provider: not read-only, but nothing is lost and a second call adds nothing.
  for (const n of ['mail_lesen', 'mail_markieren']) assert.deepEqual(hintsOf(n), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }, n);
  for (const n of ['mail_konten', 'mail_liste', 'mail_anhang']) assert.deepEqual(hintsOf(n), { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }, n);
  const changing = new Set(['write_note', 'append_note', 'vorgang_melden', 'run_extension_command', 'mail_senden', 'mail_loeschen', 'mail_verschieben', 'mail_als_notiz', 'mail_entwurf', 'mail_lesen', 'mail_markieren']);
  for (const t of TOOLS) assert.equal(t.hints.readOnlyHint, !changing.has(t.name), t.name);
});

test('tools/list sends the four annotations for every listed tool', async () => {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-hints-')) });
  const first = await service.initialize('Claude');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${first.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const tools = ((await res.json()) as { result: { tools: { name: string; annotations?: Record<string, unknown> }[] } }).result.tools;
  assert.ok(tools.length >= 27);
  for (const t of tools) {
    assert.deepEqual(Object.keys(t.annotations ?? {}).sort(), [...KEYS].sort(), t.name);
    assert.deepEqual(t.annotations, { ...hintsOf(t.name) }, t.name);
  }
});
