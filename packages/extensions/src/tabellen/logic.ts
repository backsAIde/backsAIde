/**
 * Editing Markdown tables (own code in the style of Advanced Tables, from the GitHub Flavored Markdown table spec and
 * the plugin's public description only). A table is a run of lines starting with `|` whose second line is the
 * delimiter row (`| --- | :-: |`). Cells are split at `|` that is not escaped (`\|`) and not inside inline code.
 */

export type Align = 'left' | 'center' | 'right' | 'none';

export interface Table {
  /** Character offsets of the whole table in the text. */
  from: number;
  to: number;
  header: string[];
  align: Align[];
  rows: string[][];
  /** Cursor position: row (-1 header, -2 delimiter, else body row) and column. */
  row: number;
  col: number;
}

export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] ?? '';
    if (c === '\\' && s[i + 1] === '|') {
      cur += '\\|';
      i++;
      continue;
    }
    if (c === '`') code = !code;
    if (c === '|' && !code) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function alignOf(cell: string): Align {
  const l = cell.startsWith(':');
  const r = cell.endsWith(':');
  return l && r ? 'center' : r ? 'right' : l ? 'left' : 'none';
}

/** The table around a position, or null. */
export function tableAt(text: string, pos: number): Table | null {
  const lines = text.split('\n');
  let offset = 0;
  let at = -1;
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    starts.push(offset);
    if (pos >= offset && pos <= offset + (lines[i] ?? '').length) at = at < 0 ? i : at;
    offset += (lines[i] ?? '').length + 1;
  }
  const isRow = (i: number): boolean => i >= 0 && i < lines.length && /^\s*\|/.test(lines[i] ?? '');
  if (!isRow(at)) return null;
  let first = at;
  while (isRow(first - 1)) first--;
  let last = at;
  while (isRow(last + 1)) last++;
  if (last - first < 1 || !DELIM.test(lines[first + 1] ?? '')) return null;
  const header = splitRow(lines[first] ?? '');
  const align = splitRow(lines[first + 1] ?? '').map(alignOf);
  const rows = lines.slice(first + 2, last + 1).map(splitRow);
  const width = Math.max(header.length, align.length, ...rows.map((r) => r.length));
  const pad = (r: string[]): string[] => [...r, ...Array<string>(width - r.length).fill('')];
  const lineText = lines[at] ?? '';
  const inLine = pos - (starts[at] ?? 0);
  const col = Math.max(0, (lineText.slice(0, inLine).match(/(?<!\\)\|/g)?.length ?? 1) - (lineText.trim().startsWith('|') ? 1 : 0));
  return {
    from: starts[first] ?? 0,
    to: (starts[last] ?? 0) + (lines[last] ?? '').length,
    header: pad(header),
    align: [...align, ...Array<Align>(width - align.length).fill('none')],
    rows: rows.map(pad),
    row: at === first ? -1 : at === first + 1 ? -2 : at - first - 2,
    col: Math.min(col, width - 1),
  };
}

/** Width in characters as shown (East Asian wide characters count two). */
function width(s: string): number {
  let w = 0;
  for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1;
  return w;
}

function padCell(s: string, w: number, a: Align): string {
  const gap = Math.max(0, w - width(s));
  if (a === 'right') return ' '.repeat(gap) + s;
  if (a === 'center') return ' '.repeat(Math.floor(gap / 2)) + s + ' '.repeat(Math.ceil(gap / 2));
  return s + ' '.repeat(gap);
}

/** The table as aligned Markdown. */
export function formatTable(t: Pick<Table, 'header' | 'align' | 'rows'>): string {
  const n = t.header.length;
  const widths = Array.from({ length: n }, (_, i) => Math.max(3, width(t.header[i] ?? ''), ...t.rows.map((r) => width(r[i] ?? ''))));
  const line = (cells: string[]): string => `| ${cells.map((c, i) => padCell(c, widths[i] ?? 3, t.align[i] ?? 'none')).join(' | ')} |`;
  const delim = `| ${widths
    .map((w, i) => {
      const a = t.align[i] ?? 'none';
      const dashes = '-'.repeat(Math.max(1, w - (a === 'center' ? 2 : a === 'none' ? 0 : 1)));
      return a === 'center' ? `:${dashes}:` : a === 'left' ? `:${dashes}` : a === 'right' ? `${dashes}:` : dashes;
    })
    .join(' | ')} |`;
  return [line(t.header), delim, ...t.rows.map(line)].join('\n');
}

export type TableOp = 'formatieren' | 'zeile-unten' | 'spalte-rechts' | 'zeile-loeschen' | 'spalte-loeschen' | 'sortieren-auf' | 'sortieren-ab';

/** Applies an operation to the table at `pos`: the change to make, or null when there is no table. */
export function tableOp(text: string, pos: number, op: TableOp): { from: number; to: number; insert: string } | null {
  const t = tableAt(text, pos);
  if (!t) return null;
  const n = t.header.length;
  const next = { header: [...t.header], align: [...t.align], rows: t.rows.map((r) => [...r]) };
  const bodyRow = t.row >= 0 ? t.row : -1;
  switch (op) {
    case 'zeile-unten':
      next.rows.splice(bodyRow + 1, 0, Array<string>(n).fill(''));
      break;
    case 'spalte-rechts':
      next.header.splice(t.col + 1, 0, '');
      next.align.splice(t.col + 1, 0, 'none');
      for (const r of next.rows) r.splice(t.col + 1, 0, '');
      break;
    case 'zeile-loeschen':
      if (bodyRow < 0) return null;
      next.rows.splice(bodyRow, 1);
      break;
    case 'spalte-loeschen':
      if (n <= 1) return null;
      next.header.splice(t.col, 1);
      next.align.splice(t.col, 1);
      for (const r of next.rows) r.splice(t.col, 1);
      break;
    case 'sortieren-auf':
    case 'sortieren-ab': {
      const dir = op === 'sortieren-auf' ? 1 : -1;
      const num = (s: string): number | null => (/^-?\d+([.,]\d+)?$/.test(s.trim()) ? Number(s.trim().replace(',', '.')) : null);
      next.rows.sort((a, b) => {
        const x = a[t.col] ?? '';
        const y = b[t.col] ?? '';
        const nx = num(x);
        const ny = num(y);
        return dir * (nx !== null && ny !== null ? nx - ny : x.localeCompare(y, 'de', { sensitivity: 'base' }));
      });
      break;
    }
    case 'formatieren':
      break;
  }
  return { from: t.from, to: t.to, insert: formatTable(next) };
}
