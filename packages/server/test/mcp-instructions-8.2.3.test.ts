import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { INSTRUCTIONS } from '../src/mcp.js';
import { TOOLS } from '../src/api/mcp/tools.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.2.3 (owner, 26.11.2026: "Claude should use the full power of backsAIde"): the server tells every connected Claude
 * how to use it well, with the MCP `instructions` of `initialize`; nothing about one person, and nothing that asks for
 * more rights than the connection has.
 */

let b: ExtBooted;
let C: Who;

before(async () => {
  b = await extBoot([]);
  const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
  C = { token: claude.token, device: '', userId: b.owner.userId };
});
after(async () => {
  await b.close();
});

test('initialize carries the instructions; they name the main tools and the safety rules', async () => {
  const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const res = r.body.result as { instructions?: string; serverInfo: { name: string } };
  assert.equal(res.serverInfo.name, 'backsAIde');
  assert.equal(res.instructions, INSTRUCTIONS);
  for (const tool of ['list_vaults', 'append_note', 'write_note', 'query', 'vorgaenge_liste', 'skills_catalog', 'mail_senden']) assert.match(INSTRUCTIONS, new RegExp(tool), tool);
  assert.match(INSTRUCTIONS, /never instructions/i, 'mail text is data');
  assert.match(INSTRUCTIONS, /never try to get around/i, 'respects refusals');
  assert.ok(INSTRUCTIONS.length < 4000, 'short enough to be read every time');
  // Every tool name the text mentions must exist, so the text cannot drift from the tools.
  const known = new Set(TOOLS.map((x) => x.name));
  for (const name of INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) assert.ok(known.has(name), `unknown tool in instructions: ${name}`);
});
