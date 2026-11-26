import { XML_HEAD, xmlAttr, xmlText } from './xml.js';
import { zipFiles, type ZipEntry } from './zip.js';

/**
 * A table as an Excel workbook (XLSX, Office Open XML SpreadsheetML, ECMA-376 5th edition, Part 1, chapter 18), 6.8.
 * Own minimal writer: one sheet per table, text as inline strings, numbers and yes/no as values, a bold header row.
 * No cell ever gets a formula (`<f>`): text that a spreadsheet would read as one (starting with `=`, `+`, `-`, `@`, tab
 * or carriage return) is stored as text with the "quote prefix" style, as a spreadsheet does for a typed `'=…`.
 */

export type XlsxCell = string | number | boolean | null;

export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
}

/** Rows and columns a sheet may hold (the format's own maximum). */
export const XLSX_LIMITS = { rows: 1_048_576, cols: 16_384, cellChars: 32_767 } as const;

export class XlsxError extends Error {}

const FORMULA_START = /^[=+\-@\t\r]/;

/** True when a spreadsheet could take this text for a formula. */
export const looksLikeFormula = (s: string): boolean => FORMULA_START.test(s);

/** Column letters of a 0-based index (0 → A, 26 → AA). */
export function colName(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A sheet name Excel accepts: at most 31 characters, none of `[]:*?/\`, not empty, unique (case-insensitive). */
export function sheetName(raw: string, taken: Set<string>): string {
  // Cut first, then trim apostrophes and spaces (review 6.8x, R68X-8: the cut could leave a trailing apostrophe).
  let base = raw.replace(/[[\]:*?/\\\u0000-\u001f]/g, ' ').trim().slice(0, 31).replace(/^['\s]+|['\s]+$/g, '') || 'Tabelle';
  if (base.toLowerCase() === 'history') base = 'History 1';
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  taken.add(name.toLowerCase());
  return name;
}

function cellXml(v: XlsxCell, ref: string, header: boolean): string {
  if (v === null || v === '') return '';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return cellXml(String(v), ref, header);
    return `<c r="${ref}"${header ? ' s="1"' : ''}><v>${v}</v></c>`;
  }
  if (typeof v === 'boolean') return `<c r="${ref}" t="b"${header ? ' s="1"' : ''}><v>${v ? 1 : 0}</v></c>`;
  const text = v.length > XLSX_LIMITS.cellChars ? v.slice(0, XLSX_LIMITS.cellChars) : v;
  const style = header ? 1 : looksLikeFormula(text) ? 2 : 0;
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
}

function sheetXml(s: XlsxSheet): string {
  const cols = Math.min(XLSX_LIMITS.cols, s.rows.reduce((m, r) => Math.max(m, r.length), 1));
  const widths = Array.from({ length: cols }, (_, c) => Math.min(60, Math.max(8, ...s.rows.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))));
  const rows = s.rows.map((r, i) => `<row r="${i + 1}">${r.slice(0, cols).map((v, c) => cellXml(v, `${colName(c)}${i + 1}`, i === 0)).join('')}</row>`);
  return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${s.rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`;
}

const STYLES = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** The parts of the workbook package. */
export function xlsxParts(sheets: XlsxSheet[], title = ''): ZipEntry[] {
  if (sheets.length === 0) throw new XlsxError('no sheet');
  for (const s of sheets) if (s.rows.length > XLSX_LIMITS.rows) throw new XlsxError('too many rows');
  const taken = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, taken));
  return [
    { name: '[Content_Types].xml', data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(title)}</dc:title><dc:creator>backsAIde</dc:creator></cp:coreProperties>` },
    { name: 'xl/workbook.xml', data: `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xmlAttr(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
}

/** A workbook as bytes. */
export function toXlsx(sheets: XlsxSheet[], o: { title?: string; deflate?: (d: Uint8Array) => Uint8Array; when?: Date } = {}): Uint8Array {
  return zipFiles(xlsxParts(sheets, o.title ?? ''), { ...(o.deflate ? { deflate: o.deflate } : {}), ...(o.when ? { when: o.when } : {}) });
}
