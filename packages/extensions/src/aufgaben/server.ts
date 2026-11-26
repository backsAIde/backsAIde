import { guest } from '../_types/server.js';
import { parseQuery, parseTask, runQuery, type FoundTask } from './logic.js';

/**
 * Server part of "Aufgaben" (runs in the QuickJS sandbox): collects the tasks of the vault from the index (only notes
 * the person and the extension may read) and answers the `aufgaben` code blocks, Claude (MCP) and the command line.
 */

const b = guest();

async function allTasks(): Promise<FoundTask[]> {
  const raw = await b.index.tasks();
  const out: FoundTask[] = [];
  for (const t of raw) {
    const p = parseTask(`- [${t.status}] ${t.text}`);
    if (p) out.push({ ...p, path: t.path, line: t.line });
  }
  return out;
}

const small = (t: FoundTask) => ({ path: t.path, line: t.line, text: t.text, done: t.done, due: t.due ?? null, recurrence: t.recurrence ?? null });

b.handle('query', async (args) => {
  const a = (args ?? {}) as { source?: unknown; now?: unknown };
  const now = typeof a.now === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.now) ? a.now : new Date().toISOString().slice(0, 10);
  const q = parseQuery(typeof a.source === 'string' ? a.source.slice(0, 4000) : '', now);
  return { tasks: runQuery(await allTasks(), q).map(small), errors: q.errors };
});

const due = async (args: unknown) => {
  const a = (args ?? {}) as { now?: unknown };
  const now = typeof a.now === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.now) ? a.now : new Date().toISOString().slice(0, 10);
  return runQuery(await allTasks(), parseQuery('offen\nfällig bis heute', now)).map(small);
};
b.handle('mcp.faellig', due);
b.handle('cli.faellig', due);
