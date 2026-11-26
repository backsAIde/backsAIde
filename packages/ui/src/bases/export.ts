import { ansichtToBase, htmlTable, toCsv, toHtmlDocument, toJsonRows, toMarkdown } from '@backsaide/core';
import { api } from '../api.js';
import { saveFile } from '../download.js';
import { t } from '../i18n.js';
import { DEFAULT_PDF_EXPORT, exportPdf } from '../workspace/print.js';
import { runBase, type BaseBody } from './client.js';

/**
 * Exports of an Ansicht (6.8): CSV, Markdown table, JSON rows, HTML table, Excel (XLSX), PDF and Obsidian's `.base`.
 * The rows always come from the server, computed with the person's rights (row ACL in BaseService), up to the server's
 * row limit (5,000); the workbook is built on the server too (POST /base `format: 'xlsx'`). CSV and XLSX never carry a
 * formula (apostrophe or quote-prefix style). The `.base` file is the view's own definition: an `.ansicht` converted,
 * a `.base` file or code block as written.
 */

export type ViewFormat = 'csv' | 'markdown' | 'json' | 'html' | 'xlsx' | 'pdf' | 'base';

export const VIEW_ROWS = 5000;

export function viewFormats(): [ViewFormat, string][] {
  return [
    ['csv', t('CSV (.csv)')], ['xlsx', t('Excel (.xlsx)')], ['markdown', t('Markdown-Tabelle (.md)')], ['json', t('JSON (.json)')],
    ['html', t('HTML-Tabelle (.html)')], ['pdf', t('PDF')], ['base', t('Obsidian-Base (.base)')],
  ];
}

function bytesOf(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Runs one export. `definition` is the text of the view's file or block (for `.base`), `path` its vault path if any.
 * Resolves to a message for the person, or null when all went well.
 */
export async function exportView(vault: string, body: BaseBody, format: ViewFormat, name: string, definition: { path?: string; text: string | null }): Promise<string | null> {
  const query: BaseBody = { ...body, maxRows: VIEW_ROWS };
  if (format === 'base') {
    if (definition.text === null) return t('Die Ansicht ist nicht geladen.');
    const yaml = definition.path && /\.ansicht$/i.test(definition.path) ? ansichtToBase(definition.text) : definition.text;
    return (await saveFile(`${name}.base`, 'text/plain', yaml)) ? null : t('Die Datei wurde nicht gespeichert.');
  }
  if (format === 'xlsx') {
    const r = await api<{ data?: string }>('POST', `/v3/vaults/${vault}/base`, { ...query, format: 'xlsx', title: name });
    if (typeof r.data !== 'string') return t('Der Export ist fehlgeschlagen.');
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return (await saveFile(`${name}.xlsx`, type, new Blob([bytesOf(r.data).buffer as ArrayBuffer], { type }))) ? null : t('Die Datei wurde nicht gespeichert.');
  }
  const r = await runBase(vault, query);
  const more = r.rows.length < r.total ? t(' Exportiert wurden die ersten {n} von {m} Einträgen.', { n: r.rows.length, m: r.total }) : '';
  let ok: boolean;
  if (format === 'csv') ok = await saveFile(`${name}.csv`, 'text/csv', toCsv(r));
  else if (format === 'markdown') ok = await saveFile(`${name}.md`, 'text/markdown', `# ${name}\n\n${toMarkdown(r)}`);
  else if (format === 'json') ok = await saveFile(`${name}.json`, 'application/json', toJsonRows(r));
  else if (format === 'html') ok = await saveFile(`${name}.html`, 'text/html', toHtmlDocument(r, name));
  else {
    // The table goes through the print path (the HTML is escaped by core `htmlTable`).
    await exportPdf(htmlTable(r), name, { ...DEFAULT_PDF_EXPORT, landscape: r.columns.length > 5 }, () => undefined);
    ok = true;
  }
  if (!ok) return t('Die Datei wurde nicht gespeichert.');
  return more ? more.trim() : null;
}
