import { esc } from '../_types/frame.js';

/** "Kompakte Tabelle" for Ansichten as HTML for the frame runtime (review 6.9c: drawn by the runtime, not by the worker). */
export function compactTableHtml(d: { columns: { label: string }[]; rows: { path: string; cells: string[] }[] }): string {
  const head = d.columns.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const body = d.rows.map((r) => `<tr>${r.cells.map((c, i) => `<td${i === 0 ? ` title="${esc(r.path)}"` : ''}>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
