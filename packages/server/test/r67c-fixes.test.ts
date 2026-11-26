import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, DEFAULT_BUDGET, LimitError, parseTasksQuery, runTasksQuery, type TaskItem } from '@backsaide/core';
import { FAST, boot, destroyPeers } from './support/collab-boot.js';

after(() => destroyPeers());

/** Own tests for the fixes of the independent review 6.7c on the server side. */

test('R67C-3: an answer above 8 MB is refused with 413 and a German message, in every format and over MCP', async () => {
  const b = await boot(FAST);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    for (let i = 0; i < 2; i++) assert.ok((await b.service.notes.write(null, own, `N${i}.md`, 'x\n', null)).ok);
    const order = Array.from({ length: 50 }, () => 'formula.big').join(', ');
    const source = `formulas:\n  big: '"x".repeat(99000)'\nviews:\n  - type: table\n    order: [${order}]\n`;
    for (const format of ['json', 'csv', 'markdown']) {
      const r = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { source, format });
      assert.equal(r.status, 413, format);
      assert.match(String(r.body.message), /größer als 8 MB/);
    }
    const small = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { source: 'views:\n  - type: table\n' });
    assert.equal(small.status, 200);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C = { token: claude.token, device: '', userId: b.owner.userId };
    const m = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'base_query', arguments: { base: source } } });
    const res = m.body.result as { isError?: boolean; content: { text: string }[] };
    assert.equal(res.isError, true);
    assert.match(res.content[0]?.text ?? '', /larger than 8 MB/);
  } finally {
    await b.close();
  }
});

test('observation 6.7c: a tasks query counts its steps against the budget', () => {
  const items: TaskItem[] = Array.from({ length: 5000 }, (_, i) => ({ path: `n${i}.md`, line: 0, status: ' ', done: false, text: `task ${i}`, description: `task ${i}`, tags: [], due: null, scheduled: null, start: null, doneDate: null, created: null, cancelled: null, priority: 2, recurrence: null }));
  const q = parseTasksQuery('not done\ndescription includes task\npath includes n', Date.now());
  const budget = new Budget({ ...DEFAULT_BUDGET, steps: 1000 });
  assert.throws(() => runTasksQuery(q, items, budget), LimitError);
  const free = new Budget();
  runTasksQuery(q, items, free);
  assert.ok(free.used.steps >= 5000 * 4);
});
