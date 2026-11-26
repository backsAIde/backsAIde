import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, destroyPeers, type Booted, type Client } from './support/collab-boot.js';

/**
 * 7.5 "Aufgaben zuweisen": "Meine Aufgaben" over every vault the caller sees and the per-person overview of one vault,
 * both computed only from notes the caller may read. A note closed to somebody (per-note exception, folder rule) adds
 * nothing for them: no path, no text, no count. Outsiders get 404, Claude keys 403 (member names are not for the model);
 * the MCP `tasks` tool filters by a written name without looking up members.
 */

after(() => destroyPeers());

interface Assigned { vaultName: string; path: string; line: number; done: boolean; description: string; due: string | null; assignees: string[] }
interface Person { userId: string | null; name: string; open: number; done: number; tasks: Assigned[] }

async function team(b: Booted) {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const paula = await b.member('Paula Muster');
  const rudi = await b.member('Rudi');
  const otto = await b.member('Otto');
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${paula.userId}`, { role: 'editor' })).status, 200);
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${rudi.userId}`, { role: 'reader' })).status, 200);
  await b.service.notes.write(null, v, 'Plan.md', [
    '# Plan',
    '- [ ] @Paula_Muster Kapitel 3 prüfen 📅 2026-12-01',
    '- [ ] Korrektur lesen @[paula muster] @Rudi',
    '- [x] @Rudi Bilder sammeln',
    '- [ ] @Niemand unbekannte Person',
    '- [ ] Mail an rudi@example.com (keine Zuweisung)',
    '```',
    '- [ ] @Rudi im Codeblock',
    '```',
  ].join('\n'), null);
  const geheim = await b.service.notes.write(null, v, 'Geheim/Gehalt.md', '- [ ] @Rudi GEHEIMTEXT verhandeln\n- [ ] @[Paula Muster] GEHEIMTEXT zwei\n', null);
  assert.ok(geheim.ok);
  return { v, paula, rudi, otto, secretId: geheim.note.id };
}

const mine = async (b: Booted, c: Client, all = false) => {
  const r = await b.call(c, 'GET', `/v3/tasks/mine${all ? '?status=all' : ''}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { tasks: r.body.tasks as Assigned[], total: r.body.total as number };
};

const overview = async (b: Booted, c: Client, v: string) => {
  const r = await b.call(c, 'GET', `/v3/vaults/${v}/tasks/overview`);
  return { status: r.status, people: (r.body.people ?? []) as Person[], raw: JSON.stringify(r.body) };
};

test('7.5 tasks: "Meine Aufgaben" finds the caller by display name (any case, _ or brackets), open first, due first', async () => {
  const b = await boot();
  try {
    const { v, paula, rudi } = await team(b);
    // Paula reads everything: two open tasks in Plan.md plus one in Geheim (due date first, then by path and line).
    const p = await mine(b, paula);
    assert.deepEqual(p.tasks.map((t) => t.description), ['@Paula_Muster Kapitel 3 prüfen', '@[Paula Muster] GEHEIMTEXT zwei', 'Korrektur lesen @[paula muster] @Rudi']);
    assert.equal(p.tasks[0]?.due, '2026-12-01');
    assert.equal(p.tasks[0]?.vaultName, 'Team');
    // Rudi: open ones only by default; done ones with status=all, after the open ones. Code blocks never count.
    const r = await mine(b, rudi);
    assert.deepEqual(r.tasks.map((t) => t.path).sort(), ['Geheim/Gehalt.md', 'Plan.md']);
    const rAll = await mine(b, rudi, true);
    assert.equal(rAll.tasks.length, 3);
    assert.equal(rAll.tasks.at(-1)?.done, true);
    assert.ok(!JSON.stringify(rAll).includes('Codeblock'));
    // The owner has no assignment.
    assert.equal((await mine(b, b.owner)).total, 0);
    void v;
  } finally {
    await b.close();
  }
});

test('7.5 tasks: a note closed to a member leaks nothing (no path, no text, no count) in either view', async () => {
  const b = await boot();
  try {
    const { v, rudi, secretId } = await team(b);
    const before = await overview(b, rudi, v);
    assert.equal(before.status, 200);
    assert.ok(before.raw.includes('GEHEIMTEXT'), 'readable before the exception');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: rudi.userId, noteId: secretId, role: 'none' })).status, 200);
    const r = await mine(b, rudi, true);
    assert.ok(!JSON.stringify(r).includes('Gehalt') && !JSON.stringify(r).includes('GEHEIMTEXT'));
    assert.equal(r.total, 2);
    const o = await overview(b, rudi, v);
    assert.equal(o.status, 200);
    assert.ok(!o.raw.includes('Gehalt') && !o.raw.includes('GEHEIMTEXT'), o.raw);
    const rudiRow = o.people.find((x) => x.name === 'Rudi');
    const paulaRow = o.people.find((x) => x.name === 'Paula Muster');
    // Counts come only from Plan.md for Rudi: open 1, done 1; Paula's hidden task is not counted for Rudi either.
    assert.deepEqual([rudiRow?.open, rudiRow?.done], [1, 1]);
    assert.equal(paulaRow?.open, 2);
    // The owner still sees all of it: Paula 3 open, Rudi 2 open.
    const full = await overview(b, b.owner, v);
    assert.equal(full.people.find((x) => x.name === 'Paula Muster')?.open, 3);
    assert.equal(full.people.find((x) => x.name === 'Rudi')?.open, 2);
    // Folder rule the same way.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: rudi.userId, noteId: secretId, role: null })).status, 200);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: rudi.userId, folder: 'Geheim', role: 'none' })).status, 200);
    assert.ok(!(await overview(b, rudi, v)).raw.includes('GEHEIMTEXT'));
    assert.equal((await mine(b, rudi)).total, 1);
  } finally {
    await b.close();
  }
});

test('7.5 tasks: overview lists every member (also with 0), unknown names last, members only resolve in their vault', async () => {
  const b = await boot();
  try {
    const { v, paula, otto } = await team(b);
    const o = await overview(b, paula, v);
    assert.equal(o.status, 200);
    const names = o.people.map((x) => x.name);
    // Members first (most open first), then names that match no member, as written.
    assert.equal(o.people.at(-1)?.name, 'Niemand');
    assert.equal(o.people.at(-1)?.userId, null);
    assert.ok(names.includes(b.service.users.owner().name));
    assert.equal(o.people.find((x) => x.name === b.service.users.owner().name)?.open, 0);
    // Otto is no member: his name is not resolved and not listed (he is not named in any task).
    assert.ok(!names.includes('Otto'));
    // Outsider: the vault does not exist for him.
    assert.equal((await overview(b, otto, v)).status, 404);
    assert.equal((await mine(b, otto)).total, 0);
  } finally {
    await b.close();
  }
});

test('7.5 tasks: Claude keys get neither REST view; the MCP tasks tool filters by a written name within its rules', async () => {
  const b = await boot();
  try {
    const { v } = await team(b);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, v, '', 'read');
    const C: Client = { token: claude.token, device: '', userId: b.owner.userId };
    assert.equal((await b.call(C, 'GET', '/v3/tasks/mine')).status, 403);
    assert.equal((await b.call(C, 'GET', `/v3/vaults/${v}/tasks/overview`)).status, 403);
    const tool = async (args: Record<string, unknown>) => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tasks', arguments: args } });
      const res = r.body.result as { isError?: boolean; content: { text: string }[] };
      return res.content.map((x) => x.text).join('\n');
    };
    const paula = await tool({ vault: 'Team', assignee: 'Paula Muster' });
    assert.match(paula, /Kapitel 3/);
    assert.match(paula, /Korrektur lesen/);
    assert.ok(!paula.includes('Niemand'));
    assert.match(await tool({ vault: 'Team', assignee: '@[paula_muster]' }), /Kapitel 3/);
    await b.service.vaults.setClaudeRule(claude.id, v, 'Geheim', 'none');
    assert.ok(!(await tool({ vault: 'Team', assignee: 'Rudi', status: 'all' })).includes('GEHEIMTEXT'));
    assert.match(await tool({ vault: 'Team', assignee: 'Rudi', status: 'all' }), /Bilder sammeln/);
  } finally {
    await b.close();
  }
});
