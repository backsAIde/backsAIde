import { esc, type ActiveNote } from '../_types/frame.js';
import { footnotes } from './logic.js';

/** The footnote list as HTML for the frame runtime (review 6.9c: the page part runs in a Worker and only describes it). */
export function footnotesHtml(a: ActiveNote): string {
  if (!a.path || typeof a.text !== 'string') return '<p class="empty">Keine Notiz offen.</p>';
  const list = footnotes(a.text);
  if (list.length === 0) return '<p class="empty">Diese Notiz hat keine Fußnoten.</p>';
  const items = list.map((f) => {
    const id = f.inline ? '^' : `[^${f.id}]`;
    const warn = !f.defined ? ' (ohne Text)' : f.refs.length === 0 ? ' (kein Verweis im Text)' : '';
    const line = f.refs[0] ?? f.line;
    return `<li data-action="reveal" data-id="l${line}" title="Zeile ${f.line + 1}"><span class="id">${esc(id)}</span>${esc(f.text || '')}${warn ? `<span class="warn">${esc(warn)}</span>` : ''}</li>`;
  });
  return `<ol>${items.join('')}</ol>`;
}

/** The line a click on a list entry jumps to (from its `data-id`), or null. */
export function revealLine(id: string): number | null {
  const m = /^l(\d{1,7})$/.exec(id);
  return m ? Number(m[1]) : null;
}
