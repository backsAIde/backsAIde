import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, type RenderContext } from '../src/engine/render.js';
import { blockResults } from '../src/workspace/search.js';
import { Workspace } from '../src/workspace/state.js';
import type { VaultSource } from '../src/workspace/source.js';

/**
 * Independent review of 6.4 (page side). Each test is an attack proof that FAILS on the reviewed code (c74577f).
 * Scenario: an editor of a shared vault writes a note with `query` blocks; every reader who opens it runs them.
 */

function workspace(notes: Record<string, string>): Workspace {
  const source = { vault: { id: '0123456789abcdef', name: 'T', kind: 'shared', role: 'reader', access: 'read' } } as unknown as VaultSource;
  const ws = new Workspace(source);
  let rev = 0;
  for (const [path, content] of Object.entries(notes)) ws.put({ id: null, path, content, rev: ++rev, updatedAt: new Date(Date.UTC(2026, 0, rev)).toISOString(), write: false });
  return ws;
}

const ctxOf = (ws: Workspace): RenderContext => ({ resolve: () => null, fileUrl: (h) => h, fileByName: () => null, noteText: () => null, query: (q) => blockResults(ws, q) });

test('R64-4c: a regex-free `query` block cannot freeze the reader\'s page (no time limit in the browser)', () => {
  // 2,000 tagged lines in one note of the vault, and a shared note with one query block `line:(tag:zzz)`.
  const tags = Array.from({ length: 2000 }, (_, i) => `#t${i}`).join('\n');
  const ws = workspace({ 'Tags.md': tags, 'Falle.md': '```query\nline:(tag:zzz)\n```\n' });
  const t0 = performance.now();
  renderMarkdown('```query\nline:(tag:zzz)\n```\n', ctxOf(ws));
  const took = performance.now() - t0;
  assert.ok(took < 500, `rendering one query block blocked the page for ${Math.round(took)} ms`);
});

test('R64-7: a note with many regex `query` blocks does not fire one server search per block (each one spends the reader\'s budget)', async () => {
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ error: 'query_timeout', reason: 'timeout' }), { status: 422, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const ws = workspace({ 'A.md': 'aaaa' });
    // 30 different catastrophic patterns; each costs the reader up to the 1.5 s hard limit on the server, so 6 of
    // them already use up the reader's 8 s budget per minute and lock the reader out of ALL searches.
    const blocks = Array.from({ length: 30 }, (_, i) => `\`\`\`query\n/(a+)+${'x'.repeat(i + 1)}$/\n\`\`\``).join('\n\n');
    renderMarkdown(blocks, ctxOf(ws));
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(calls.length <= 8, `opening one note fired ${calls.length} server searches`);
  } finally {
    globalThis.fetch = realFetch;
  }
});
