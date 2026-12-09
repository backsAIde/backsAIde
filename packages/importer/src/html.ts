/**
 * Small, safe HTML / ENML to Markdown converter. No DOM, nothing is executed or loaded: scripts, styles and
 * DOCTYPE/entity declarations are dropped, `javascript:` links are removed, depth and size are limited.
 */

const MAX_DEPTH = 100;
const MAX_NODES = 2_000_000;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'en-media', 'en-todo']);
const RAW = new Set(['script', 'style']);
const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'html', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const AUTO_CLOSE: Record<string, string[]> = { li: ['li'], p: ['p'], td: ['td', 'th'], th: ['td', 'th'], tr: ['tr', 'td', 'th'], dt: ['dt', 'dd'], dd: ['dt', 'dd'] };

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', copy: '©', reg: '®', trade: '™', deg: '°', sect: '§', times: '×', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', ccedil: 'ç', ntilde: 'ñ', iexcl: '¡', iquest: '¿', shy: '',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,8});/g, (m, e: string) => {
    if (e.startsWith('#')) {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e] ?? m;
  });
}

export interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: (Node | string)[];
}

/** Tolerant tree builder. Returns the root (tag "#root"). */
export function parseHtml(src: string): Node {
  const root: Node = { tag: '#root', attrs: {}, children: [] };
  const stack: Node[] = [root];
  let i = 0;
  let count = 0;
  const top = (): Node => stack[stack.length - 1] ?? root;
  const text = (t: string): void => {
    if (t !== '') top().children.push(t);
  };
  while (i < src.length) {
    if (++count > MAX_NODES) break;
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      text(decodeEntities(src.slice(i)));
      break;
    }
    if (lt > i) text(decodeEntities(src.slice(i, lt)));
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      text(src.slice(lt + 9, e < 0 ? src.length : e));
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') {
      // DOCTYPE, processing instruction: dropped, entity declarations are never evaluated.
      const e = src.indexOf('>', lt + 2);
      i = e < 0 ? src.length : e + 1;
      continue;
    }
    // 9.1.1: the lookahead ends the name before the attribute part, which could otherwise re-split it (ReDoS).
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(?![a-zA-Z0-9:-])((?:"[^"]*"|'[^']*'|[^>"'])*)>/.exec(src.slice(lt, lt + 8192));
    if (!m) {
      text('<');
      i = lt + 1;
      continue;
    }
    i = lt + m[0].length;
    const closing = m[1] === '/';
    const tag = (m[2] ?? '').toLowerCase();
    if (closing) {
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]?.tag === tag) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    const attrs: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const a of (m[3] ?? '').matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const key = (a[1] ?? '').toLowerCase();
      if (key !== '__proto__' && key !== 'constructor') attrs[key] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    if (RAW.has(tag)) {
      const e = src.toLowerCase().indexOf(`</${tag}`, i);
      const end = e < 0 ? src.length : src.indexOf('>', e);
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    const closes = AUTO_CLOSE[tag];
    if (closes) {
      for (let k = stack.length - 1; k > 0; k--) {
        const t = stack[k]?.tag ?? '';
        if (closes.includes(t)) {
          stack.length = k;
          break;
        }
        if (['ul', 'ol', 'table', 'div', 'blockquote'].includes(t)) break;
      }
    }
    const node: Node = { tag, attrs, children: [] };
    top().children.push(node);
    const selfClosed = (m[3] ?? '').trimEnd().endsWith('/');
    if (!VOID.has(tag) && !selfClosed && stack.length < MAX_DEPTH) stack.push(node);
  }
  return root;
}

export interface Resolver {
  /** Markdown for an image or attachment reference, or null if it cannot be resolved (then the original is kept). */
  media?(ref: { src?: string | undefined; hash?: string | undefined; mime?: string | undefined; alt?: string | undefined }): string | null;
  /** Rewrite a link target (e.g. a link to another note); return the target to use. */
  link?(href: string): string;
  warn?(message: string): void;
}

const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/([*`[\]<])/g, '\\$1').replace(/(^|\s)_|_(?=\s|$)/g, (m) => m.replace('_', '\\_'));
const safeHref = (h: string): string | null => (/^\s*(javascript|data|vbscript):/i.test(h) ? null : h.trim().replace(/ /g, '%20').replace(/\)/g, '%29').replace(/\(/g, '%28'));

interface Ctx {
  r: Resolver;
  list: string[];
}

function textOf(n: Node | string): string {
  return typeof n === 'string' ? n : n.children.map(textOf).join('');
}

function inline(nodes: (Node | string)[], c: Ctx): string {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') {
      out += esc(n.replace(/[ \t\r\n]+/g, ' '));
      continue;
    }
    if (BLOCK.has(n.tag)) {
      out += ` ${inline(n.children, c).trim()} `;
      continue;
    }
    out += inlineNode(n, c);
  }
  return out;
}

function inlineNode(n: Node, c: Ctx): string {
  const inner = (): string => inline(n.children, c);
  const wrap = (m: string): string => {
    const t = inner();
    const lead = /^\s*/.exec(t)?.[0] ?? '';
    const trail = t.slice(t.trimEnd().length); // 9.1.1: same as /\s*$/ without its quadratic scan of inner blank runs
    const core = t.trim();
    return core === '' ? t : `${lead}${m}${core}${m}${trail}`;
  };
  switch (n.tag) {
    case 'br':
      return '  \n';
    case 'b':
    case 'strong':
      return wrap('**');
    case 'i':
    case 'em':
      return wrap('*');
    case 's':
    case 'strike':
    case 'del':
      return wrap('~~');
    case 'code':
    case 'tt':
    case 'kbd': {
      const t = textOf(n);
      return t === '' ? '' : t.includes('`') ? `\`\` ${t} \`\`` : `\`${t}\``;
    }
    case 'a': {
      const href = n.attrs.href;
      const t = inner();
      if (href === undefined || href === '') return t;
      const safe = safeHref(href);
      if (safe === null) return t;
      const target = c.r.link ? c.r.link(safe) : safe;
      return t.trim() === '' ? target : `[${t.trim()}](${target})`;
    }
    case 'img': {
      const src = n.attrs.src ?? '';
      const alt = n.attrs.alt ?? '';
      const m = c.r.media?.({ src, alt });
      if (m) return m;
      if (/^data:/i.test(src)) {
        c.r.warn?.('Eingebettetes Bild (data:) konnte nicht übernommen werden');
        return alt === '' ? '' : esc(alt);
      }
      const safe = safeHref(src);
      return safe === null || safe === '' ? '' : `![${esc(alt)}](${safe})`;
    }
    case 'en-media': {
      const m = c.r.media?.({ hash: n.attrs.hash, mime: n.attrs.type });
      if (m) return m;
      c.r.warn?.(`Anhang ${n.attrs.hash ?? ''} fehlt in der Quelle`);
      return '';
    }
    case 'en-todo':
      return n.attrs.checked === 'true' ? '[x] ' : '[ ] ';
    case 'input':
      return n.attrs.type === 'checkbox' ? ('checked' in n.attrs ? '[x] ' : '[ ] ') : '';
    case 'en-crypt':
      c.r.warn?.('Verschlüsselter Evernote-Text wurde nicht übernommen');
      return '*(verschlüsselter Text, nicht übernommen)*';
    default:
      return inner();
  }
}

function blocks(nodes: (Node | string)[], c: Ctx, out: string[]): void {
  let run: (Node | string)[] = [];
  const flush = (): void => {
    // Only text runs are escaped at line start; the structural markers (#, -, >) are added later and stay real.
    // 9.1.1: the lookbehind starts each match only at the beginning of a blank run (ReDoS on long runs).
    const t = lineStartEscape(inline(run, c).replace(/(?<! ) +\n/g, '\n').replace(/ {2,}(?!\n)/g, ' ').trim());
    if (t !== '') out.push(t);
    run = [];
  };
  for (const n of nodes) {
    if (typeof n === 'string' || !BLOCK.has(n.tag)) run.push(n);
    else {
      flush();
      block(n, c, out);
    }
  }
  flush();
}

function lineStartEscape(s: string): string {
  // 9.1.1: the indent may not cross line ends; with \s* it re-scanned every following empty line (ReDoS).
  return s.replace(/^([^\S\n\r\u2028\u2029]*)([#>+-]|\d+[.)])(?=\s)/gm, '$1\\$2');
}

function block(n: Node, c: Ctx, out: string[]): void {
  switch (n.tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const t = inline(n.children, c).replace(/\s+/g, ' ').trim();
      if (t !== '') out.push(`${'#'.repeat(Number(n.tag[1]))} ${t}`);
      return;
    }
    case 'hr':
      out.push('---');
      return;
    case 'pre': {
      const t = textOf(n).replace(/^\n/, '').trimEnd(); // 9.1.1: trimEnd instead of /\s+$/ (ReDoS)
      const fence = '`'.repeat(Math.max(3, ...Array.from(t.matchAll(/`+/g), (m) => m[0].length + 1)));
      out.push(`${fence}\n${t}\n${fence}`);
      return;
    }
    case 'blockquote': {
      const inner: string[] = [];
      blocks(n.children, c, inner);
      if (inner.length > 0) out.push(inner.join('\n\n').split('\n').map((l) => `> ${l}`.trimEnd()).join('\n'));
      return;
    }
    case 'ul':
    case 'ol':
      out.push(list(n, c, 0));
      return;
    case 'table':
      out.push(table(n, c));
      return;
    case 'li': {
      out.push(list({ tag: 'ul', attrs: {}, children: [n] }, c, 0));
      return;
    }
    default: {
      const before = out.length;
      blocks(n.children, c, out);
      if (out.length === before && n.tag === 'p') return;
    }
  }
}

function list(n: Node, c: Ctx, depth: number): string {
  const lines: string[] = [];
  let k = Number(n.attrs.start ?? '1');
  if (!Number.isFinite(k)) k = 1;
  for (const li of n.children) {
    if (typeof li === 'string' || li.tag !== 'li') continue;
    const bullet = n.tag === 'ol' ? `${k++}. ` : '- ';
    const pad = ' '.repeat(bullet.length);
    const head: (Node | string)[] = [];
    const nested: Node[] = [];
    for (const ch of li.children) {
      if (typeof ch !== 'string' && (ch.tag === 'ul' || ch.tag === 'ol')) nested.push(ch);
      else head.push(ch);
    }
    const sub: string[] = [];
    blocks(head, c, sub);
    const text = sub.join('\n\n').split('\n').map((l, i) => (i === 0 ? l : `${pad}${l}`)).join('\n');
    lines.push(`${' '.repeat(depth * 0)}${bullet}${text === '' ? '' : text}`.trimEnd());
    for (const nl of nested) lines.push(list(nl, c, depth + 1).split('\n').map((l) => `${pad}${l}`).join('\n'));
  }
  return lines.join('\n');
}

function cells(row: Node, c: Ctx): string[] {
  const out: string[] = [];
  for (const cell of row.children) {
    if (typeof cell === 'string' || (cell.tag !== 'td' && cell.tag !== 'th')) continue;
    const inner: string[] = [];
    blocks(cell.children, c, inner);
    // 9.1.1: the lookbehind starts each match only at the beginning of a blank run (ReDoS on long runs).
    out.push(inner.join(' ').replace(/(?<!\s)\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim());
  }
  return out;
}

function collectRows(n: Node, rows: Node[]): void {
  for (const ch of n.children) {
    if (typeof ch === 'string') continue;
    if (ch.tag === 'tr') rows.push(ch);
    else if (['thead', 'tbody', 'tfoot'].includes(ch.tag)) collectRows(ch, rows);
  }
}

function table(n: Node, c: Ctx): string {
  const rows: Node[] = [];
  collectRows(n, rows);
  const grid = rows.map((r) => cells(r, c)).filter((r) => r.length > 0);
  if (grid.length === 0) return '';
  const width = Math.max(...grid.map((r) => r.length));
  const pad = (r: string[]): string => `| ${Array.from({ length: width }, (_v, i) => r[i] ?? '').join(' | ')} |`;
  const [head, ...rest] = grid;
  return [pad(head ?? []), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...rest.map(pad)].join('\n');
}

/** Converts HTML (or ENML) to Markdown. */
export function htmlToMarkdown(src: string, resolver: Resolver = {}): string {
  const root = parseHtml(src);
  const body = findBody(root) ?? root;
  const out: string[] = [];
  blocks(body.children, { r: resolver, list: [] }, out);
  return `${out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function findBody(n: Node): Node | null {
  for (const ch of n.children) {
    if (typeof ch === 'string') continue;
    if (ch.tag === 'body' || ch.tag === 'en-note') return ch;
    const f = findBody(ch);
    if (f) return f;
  }
  return null;
}

/** Plain text of an HTML document (used for titles). */
export const htmlText = (src: string): string => textOf(parseHtml(src)).replace(/\s+/g, ' ').trim();
export { parseHtml as _parse };
