import type { BaseResult, Cell } from '../query/bases/engine.js';
import { toXlsx, type XlsxCell } from './xlsx.js';

/**
 * Exports of an Ansicht (a view's result, 6.8): JSON rows, an HTML table, an Excel workbook. All are made from the
 * result the server computed with the person's rights (row ACL in BaseService), in the order shown (group by group).
 * CSV and Markdown table stay in `query/bases/engine.ts` (toCsv, toMarkdown).
 */

/** Row indices in the order shown. */
function shownOrder(r: BaseResult): number[] {
  if (!r.groups) return r.rows.map((_, i) => i);
  return r.groups.flatMap((g) => g.rows);
}

/** A cell as a plain JSON value: numbers and yes/no as such, lists as lists, the rest as its shown text. */
export function cellValue(c: Cell): string | number | boolean | null | (string | number | boolean | null)[] {
  switch (c.t) {
    case 'null':
      return null;
    case 'num':
    case 'bool':
      return c.v;
    case 'list':
      return c.items.map((x) => {
        const v = cellValue(x);
        return Array.isArray(v) ? x.text : v;
      });
    default:
      return c.text;
  }
}

/** The result as JSON: `{ view, columns, rows: [{ <column label>: value }] }` (labels made unique). */
export function toJsonRows(r: BaseResult): string {
  const labels: string[] = [];
  const seen = new Map<string, number>();
  for (const c of r.columns) {
    const n = (seen.get(c.label) ?? 0) + 1;
    seen.set(c.label, n);
    labels.push(n === 1 ? c.label : `${c.label} (${n})`);
  }
  const rows = shownOrder(r).map((i) => {
    const row = r.rows[i];
    const o: Record<string, unknown> = {};
    if (row) row.cells.forEach((c, ci) => Object.defineProperty(o, labels[ci] ?? `${ci}`, { value: cellValue(c), enumerable: true, writable: true, configurable: true }));
    return o;
  });
  return `${JSON.stringify({ view: r.view.name, columns: labels, total: r.total, rows }, null, 2)}\n`;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The table body as escaped HTML (no links to the server, no pictures: every cell is its text). */
export function htmlTable(r: BaseResult): string {
  const head = `<thead><tr>${r.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>`;
  const row = (i: number): string => `<tr>${(r.rows[i]?.cells ?? []).map((c) => `<td${c.t === 'num' ? ' class="num"' : ''}>${esc(c.text)}</td>`).join('')}</tr>`;
  let body: string;
  if (r.groups) {
    body = r.groups.map((g) => `<tr class="group"><th colspan="${Math.max(1, r.columns.length)}">${esc(g.key.text || '—')}</th></tr>${g.rows.map(row).join('')}`).join('');
  } else body = r.rows.map((_, i) => row(i)).join('');
  const sums = r.summaries ? `<tfoot><tr>${r.summaries.map((s) => `<td>${s ? esc(s.text) : ''}</td>`).join('')}</tr></tfoot>` : '';
  return `<table class="bsa-table">${head}<tbody>${body}</tbody>${sums}</table>`;
}

/** A standalone HTML file of the result (own styles inline, a policy that loads nothing). */
export function toHtmlDocument(r: BaseResult, title: string): string {
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>body{font:15px/1.45 system-ui,sans-serif;margin:24px;color:#222;background:#fff}table{border-collapse:collapse}th,td{border:1px solid #bbb;padding:4px 8px;text-align:left;vertical-align:top}thead th{background:#f0f0f0}tr.group th{background:#fafafa;font-weight:600}td.num{text-align:right}tfoot td{font-weight:600}</style>
</head><body><h1>${esc(title)}</h1>
<p>${esc(`${r.total} ${r.total === 1 ? 'Eintrag' : 'Einträge'}${r.rows.length < r.total ? `, davon ${r.rows.length} exportiert` : ''}`)}</p>
${htmlTable(r)}
</body></html>
`;
}

/** The result as rows for a spreadsheet (header row first). */
export function tableRows(r: BaseResult): XlsxCell[][] {
  const out: XlsxCell[][] = [r.columns.map((c) => c.label)];
  const group = r.groups ? new Map(r.groups.flatMap((g) => g.rows.map((i) => [i, g.key.text] as const))) : null;
  if (group) (out[0] as XlsxCell[]).unshift('Gruppe');
  for (const i of shownOrder(r)) {
    const row = r.rows[i];
    if (!row) continue;
    const cells: XlsxCell[] = row.cells.map((c) => (c.t === 'num' || c.t === 'bool' ? c.v : c.t === 'null' ? null : c.text));
    if (group) cells.unshift(group.get(i) ?? '');
    out.push(cells);
  }
  return out;
}

/** The result as an Excel workbook. */
export function toXlsxTable(r: BaseResult, title: string, deflate?: (d: Uint8Array) => Uint8Array): Uint8Array {
  return toXlsx([{ name: r.view.name || title, rows: tableRows(r) }], { title, ...(deflate ? { deflate } : {}) });
}
