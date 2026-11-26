import { bsa, esc, type CommandContext } from '../_types/frame.js';
import { addDays, today } from './dates.js';
import { toggle } from './logic.js';

/** Page part of "Aufgaben" (background frame): command, code block, decorations, completions. */

const b = bsa();

interface Hit {
  path: string;
  line: number;
  text: string;
  done: boolean;
  due: string | null;
  recurrence: string | null;
}

b.register.command('erledigen', (ctx: CommandContext) => {
  if (typeof ctx.text !== 'string' || !ctx.selection) return null;
  const text = ctx.text;
  const at = ctx.selection.from;
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const endRaw = text.indexOf('\n', at);
  const end = endRaw < 0 ? text.length : endRaw;
  const next = toggle(text.slice(start, end), today());
  if (next === null) return { notice: 'In dieser Zeile steht keine Aufgabe.' };
  return { changes: [{ from: start, to: end, insert: next }] };
});

b.register.codeBlock('aufgaben', async ({ source, path }) => {
  const r = (await b.server('query', { source, now: today() })) as { tasks: Hit[]; errors: string[] };
  const now = today();
  const items = r.tasks.map((t) => {
    const cls = t.done ? 'bsa-x-done' : t.due && t.due < now ? 'bsa-x-overdue' : t.due === now ? 'bsa-x-due' : '';
    const due = t.due ? ` <small class="bsa-x-muted">📅 ${esc(t.due)}</small>` : '';
    const rec = t.recurrence ? ` <small class="bsa-x-muted">🔁 ${esc(t.recurrence)}</small>` : '';
    const where = t.path === path ? '' : ` <small class="bsa-x-muted">(<span data-link="${esc(t.path.replace(/\.md$/, ''))}">${esc(t.path.replace(/\.md$/, ''))}</span>)</small>`;
    return `<li class="${cls}"><input type="checkbox"${t.done ? ' checked' : ''}> ${esc(t.text)}${due}${rec}${where}</li>`;
  });
  const errors = r.errors.length ? `<p class="bsa-x-overdue">Nicht verstanden: ${r.errors.map(esc).join('; ')}</p>` : '';
  return `${errors}<ul class="bsa-x-list">${items.join('') || '<li class="bsa-x-muted">Keine Aufgaben.</li>'}</ul>`;
});

b.register.decorate(({ text }) => {
  const now = today();
  const out: { from: number; to: number; style: string; title?: string }[] = [];
  for (const m of text.matchAll(/📅️?\s?(\d{4}-\d{2}-\d{2})/gu)) {
    const day = m[1] ?? '';
    const from = m.index ?? 0;
    const lineStart = text.lastIndexOf('\n', from) + 1;
    if (/^\s*[-*+]\s+\[[^ ]\]/.test(text.slice(lineStart, from))) continue;
    if (day < now) out.push({ from, to: from + m[0].length, style: 'overdue', title: 'überfällig' });
    else if (day === now) out.push({ from, to: from + m[0].length, style: 'due', title: 'heute fällig' });
  }
  return out;
});

b.register.complete(({ trigger }) => {
  const now = today();
  if (trigger === '🔁') return ['every day', 'every week', 'every month', 'every year', 'every weekday', 'jede Woche', 'alle 2 Wochen', 'every week when done'].map((r) => ({ label: r, insert: ` ${r}` }));
  return [
    { label: `heute (${now})`, insert: ` ${now}` },
    { label: `morgen (${addDays(now, 1)})`, insert: ` ${addDays(now, 1)}` },
    { label: `in einer Woche (${addDays(now, 7)})`, insert: ` ${addDays(now, 7)}` },
  ];
});
